/**
 * Real PostgreSQL + Fastify integration tests for personal GIF & Sticker visibility:
 * - No global public listing of user-uploaded GIFs or stickers
 * - Only original uploader and users who explicitly saved an item from chat see it in GET /api/v1/media-library
 * - Opt-in preview (/meta), save (POST /:id/save), unsave (DELETE /:id/save) for both peers and uploader
 * - Legacy rows with creatorSaved=true remain visible only to their creator
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import multipart from "@fastify/multipart";
import type { MediaLibraryItemDTO } from "@lsm/shared";
import { inArray } from "drizzle-orm";
import Fastify from "fastify";
import { db, pool } from "../src/db/index.js";
import { mediaLibraryItems, userMediaLibraryItems, users } from "../src/db/schema.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerMediaLibraryRoutes } from "../src/routes/media-library.js";
import { signGuestToken, signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds = new Set<string>();
const createdItemIds = new Set<string>();

after(async () => {
  try {
    if (createdItemIds.size > 0) {
      await db.delete(mediaLibraryItems).where(inArray(mediaLibraryItems.id, [...createdItemIds]));
    }
    if (createdUserIds.size > 0) {
      await db.delete(users).where(inArray(users.id, [...createdUserIds]));
    }
  } finally {
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

async function makeUser(label: string) {
  const suffix = randomUUID().slice(0, 8);
  const [row] = await db
    .insert(users)
    .values({
      email: `media-lib-test-${suffix}@example.local`,
      passwordHash: "test-hash",
      displayName: label,
      role: "employee",
    })
    .returning();
  createdUserIds.add(row!.id);
  const token = await signUserToken({
    id: row!.id,
    displayName: row!.displayName,
    role: "employee",
  });
  return {
    id: row!.id,
    displayName: row!.displayName,
    token,
    headers: { authorization: `Bearer ${token}` },
  };
}

async function seedUploadedItem(params: {
  kind: "gif" | "sticker";
  title: string;
  createdById: string;
  withUserSaveRow?: boolean;
}) {
  const [row] = await db
    .insert(mediaLibraryItems)
    .values({
      kind: params.kind,
      packName: params.kind === "gif" ? "Анимации" : "Корпоративный",
      title: params.title,
      s3Key: `media-library/${params.kind}/test-${randomUUID()}.gif`,
      mimeType: params.kind === "gif" ? "image/gif" : "image/png",
      createdById: params.createdById,
      creatorSaved: true,
    })
    .returning();
  createdItemIds.add(row!.id);
  if (params.withUserSaveRow !== false) {
    await db
      .insert(userMediaLibraryItems)
      .values({ userId: params.createdById, itemId: row!.id })
      .onConflictDoNothing();
  }
  return row!;
}

if (!pgUnavailable) {
  test("media library: GIFs & stickers are private by default and visible only to uploader and peers who save them", async () => {
    const app = Fastify();
    await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
    registerApiErrorHandler(app);
    await registerMediaLibraryRoutes(app);
    await app.ready();

    try {
      const uploader = await makeUser("Автор Гифок");
      const peer = await makeUser("Собеседник");
      const bystander = await makeUser("Сторонний Коллега");
      const guestToken = await signGuestToken({
        meetingId: randomUUID(),
        conversationId: randomUUID(),
        identity: `guest-${randomUUID().slice(0, 6)}`,
        displayName: "Гость ВКС",
      });

      const gifRow = await seedUploadedItem({
        kind: "gif",
        title: "Секретный котик",
        createdById: uploader.id,
      });
      // Legacy-style sticker (no user_media_library_items row, only creatorSaved=true)
      const legacyStickerRow = await seedUploadedItem({
        kind: "sticker",
        title: "Личный стикер",
        createdById: uploader.id,
        withUserSaveRow: false,
      });

      // 1. Uploader sees both their uploaded GIF and legacy sticker + built-ins
      const uploaderListRes = await app.inject({
        method: "GET",
        url: "/api/v1/media-library",
        headers: uploader.headers,
      });
      assert.equal(uploaderListRes.statusCode, 200);
      assert.equal(uploaderListRes.headers.vary, "Authorization");
      const uploaderList = uploaderListRes.json<{
        stickers: MediaLibraryItemDTO[];
        gifs: MediaLibraryItemDTO[];
      }>();
      const uploaderGif = uploaderList.gifs.find((i) => i.id === gifRow.id);
      const uploaderSticker = uploaderList.stickers.find((i) => i.id === legacyStickerRow.id);
      assert.ok(uploaderGif, "uploader must see their uploaded GIF");
      assert.equal(uploaderGif.isOwner, true);
      assert.equal(uploaderGif.isSaved, true);
      assert.ok(uploaderSticker, "uploader must see their legacy sticker");
      assert.equal(uploaderSticker.isOwner, true);

      // 2. Peer, bystander, and anonymous guest MUST NOT see uploader's GIF or sticker
      for (const viewerHeaders of [
        peer.headers,
        bystander.headers,
        { authorization: `Bearer ${guestToken}` },
      ]) {
        const res = await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: viewerHeaders,
        });
        assert.equal(res.statusCode, 200);
        const body = res.json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
        assert.equal(
          body.gifs.some((i) => i.id === gifRow.id),
          false,
          "non-uploader must not see un-saved GIF in global list",
        );
        assert.equal(
          body.stickers.some((i) => i.id === legacyStickerRow.id),
          false,
          "non-uploader must not see un-saved sticker in global list",
        );
        assert.ok(
          body.gifs.some((i) => i.isBuiltIn),
          "built-in GIFs remain available",
        );
        assert.ok(
          body.stickers.some((i) => i.isBuiltIn),
          "built-in stickers remain available",
        );
      }

      // 3. Peer inspects GIF metadata after seeing it in chat -> isSaved=false, isOwner=false
      const metaBefore = await app.inject({
        method: "GET",
        url: `/api/v1/media-library/${gifRow.id}/meta`,
        headers: peer.headers,
      });
      assert.equal(metaBefore.statusCode, 200);
      const metaItem = metaBefore.json<{ item: MediaLibraryItemDTO }>().item;
      assert.equal(metaItem.id, gifRow.id);
      assert.equal(metaItem.isSaved, false);
      assert.equal(metaItem.isOwner, false);
      assert.equal(metaItem.createdByName, uploader.displayName);

      // 4. Anonymous guest cannot save to personal collection (401)
      const guestSave = await app.inject({
        method: "POST",
        url: `/api/v1/media-library/${gifRow.id}/save`,
        headers: { authorization: `Bearer ${guestToken}` },
      });
      assert.equal(guestSave.statusCode, 401);

      // 5. Peer saves GIF and sticker -> peer now sees both, bystander STILL does not
      const peerSaveGif = await app.inject({
        method: "POST",
        url: `/api/v1/media-library/${gifRow.id}/save`,
        headers: peer.headers,
      });
      assert.equal(peerSaveGif.statusCode, 200);
      assert.equal(peerSaveGif.json<{ item: MediaLibraryItemDTO }>().item.isSaved, true);

      const peerSaveSticker = await app.inject({
        method: "POST",
        url: `/api/v1/media-library/${legacyStickerRow.id}/save`,
        headers: peer.headers,
      });
      assert.equal(peerSaveSticker.statusCode, 200);

      const peerListAfter = (
        await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: peer.headers,
        })
      ).json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
      assert.equal(
        peerListAfter.gifs.some(
          (i) => i.id === gifRow.id && i.isSaved === true && i.isOwner === false,
        ),
        true,
      );
      assert.equal(
        peerListAfter.stickers.some((i) => i.id === legacyStickerRow.id && i.isSaved === true),
        true,
      );

      const bystanderListAfter = (
        await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: bystander.headers,
        })
      ).json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
      assert.equal(
        bystanderListAfter.gifs.some((i) => i.id === gifRow.id),
        false,
      );
      assert.equal(
        bystanderListAfter.stickers.some((i) => i.id === legacyStickerRow.id),
        false,
      );

      // 6. Uploader removes GIF from their own picker -> disappears for uploader, STAYS saved for peer!
      const uploaderUnsave = await app.inject({
        method: "DELETE",
        url: `/api/v1/media-library/${gifRow.id}/save`,
        headers: uploader.headers,
      });
      assert.equal(uploaderUnsave.statusCode, 200);

      const uploaderAfterUnsave = (
        await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: uploader.headers,
        })
      ).json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
      assert.equal(
        uploaderAfterUnsave.gifs.some((i) => i.id === gifRow.id),
        false,
      );

      const peerStillHasGif = (
        await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: peer.headers,
        })
      ).json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
      assert.equal(
        peerStillHasGif.gifs.some((i) => i.id === gifRow.id),
        true,
      );

      // 7. Uploader can re-save their own GIF later, and peer can unsave it
      const uploaderResave = await app.inject({
        method: "POST",
        url: `/api/v1/media-library/${gifRow.id}/save`,
        headers: uploader.headers,
      });
      assert.equal(uploaderResave.statusCode, 200);
      assert.equal(uploaderResave.json<{ item: MediaLibraryItemDTO }>().item.isSaved, true);

      const peerUnsave = await app.inject({
        method: "DELETE",
        url: `/api/v1/media-library/${gifRow.id}/save`,
        headers: peer.headers,
      });
      assert.equal(peerUnsave.statusCode, 200);

      const peerFinal = (
        await app.inject({
          method: "GET",
          url: "/api/v1/media-library",
          headers: peer.headers,
        })
      ).json<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>();
      assert.equal(
        peerFinal.gifs.some((i) => i.id === gifRow.id),
        false,
      );
    } finally {
      await app.close();
    }
  });
}
