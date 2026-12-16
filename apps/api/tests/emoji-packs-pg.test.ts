/**
 * Real PostgreSQL + Fastify integration tests for user-uploaded Custom Emoji Packs:
 * - No global public listing (user B sees empty list until opt-in install)
 * - Opt-in discovery by exact share slug (`/by-slug/:slug`) and custom emoji item ID (`/by-item/:itemId`)
 * - Owner-only mutation & delete permissions
 * - Install / uninstall lifecycle
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import multipart from "@fastify/multipart";
import type { EmojiPackDTO } from "@lsm/shared";
import { inArray } from "drizzle-orm";
import Fastify from "fastify";
import { db, pool } from "../src/db/index.js";
import { emojiPacks, users } from "../src/db/schema.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerEmojiPackRoutes } from "../src/routes/emoji-packs.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds = new Set<string>();
const createdPackIds = new Set<string>();

after(async () => {
  try {
    if (createdPackIds.size > 0) {
      await db.delete(emojiPacks).where(inArray(emojiPacks.id, [...createdPackIds]));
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
      email: `emoji-test-${suffix}@example.local`,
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
  return { id: row!.id, token, headers: { authorization: `Bearer ${token}` } };
}

function buildMultipartUpload(
  files: Array<{ filename: string; contentType: string; data: Buffer }>,
  meta?: Array<{ shortcode?: string; fallbackEmoji?: string }>,
): { body: Buffer; contentType: string } {
  const boundary = `----lsmEmojiTest${randomUUID().replace(/-/g, "")}`;
  const chunks: Buffer[] = [];
  if (meta) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`,
      ),
    );
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
      ),
    );
    chunks.push(f.data);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

if (!pgUnavailable) {
  test("emoji packs: private by default (no global list), opt-in install via slug/item, owner permissions", async () => {
    const app = Fastify();
    await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 30 } });
    registerApiErrorHandler(app);
    await registerEmojiPackRoutes(app);
    await app.ready();

    try {
      const owner = await makeUser("Автор Пака");
      const peer = await makeUser("Коллега");

      // 1. Owner creates a pack -> auto-installed for owner
      const createRes = await app.inject({
        method: "POST",
        url: "/api/v1/emoji-packs",
        headers: owner.headers,
        payload: { title: "Командные реакции", description: "Внутренние смайлы" },
      });
      assert.equal(createRes.statusCode, 201);
      const { pack } = createRes.json<{ pack: EmojiPackDTO }>();
      createdPackIds.add(pack.id);
      assert.equal(pack.title, "Командные реакции");
      assert.equal(pack.isInstalled, true);
      assert.equal(pack.isOwner, true);
      assert.ok(pack.slug.length >= 6);

      // 2. Peer calls GET /api/v1/emoji-packs -> MUST NOT see owner's pack (no global list!)
      const peerListBefore = await app.inject({
        method: "GET",
        url: "/api/v1/emoji-packs",
        headers: peer.headers,
      });
      assert.equal(peerListBefore.statusCode, 200);
      assert.deepEqual(peerListBefore.json<{ packs: EmojiPackDTO[] }>().packs, []);

      // 3. Peer looks up pack by exact share slug -> sees preview with isInstalled=false
      const bySlug = await app.inject({
        method: "GET",
        url: `/api/v1/emoji-packs/by-slug/${encodeURIComponent(pack.slug)}`,
        headers: peer.headers,
      });
      assert.equal(bySlug.statusCode, 200);
      const previewPack = bySlug.json<{ pack: EmojiPackDTO }>().pack;
      assert.equal(previewPack.id, pack.id);
      assert.equal(previewPack.isInstalled, false);
      assert.equal(previewPack.isOwner, false);

      // 4. Peer cannot edit or delete owner's pack
      const forbidPatch = await app.inject({
        method: "PATCH",
        url: `/api/v1/emoji-packs/${pack.id}`,
        headers: peer.headers,
        payload: { title: "Взлом" },
      });
      assert.equal(forbidPatch.statusCode, 403);

      const forbidDelete = await app.inject({
        method: "DELETE",
        url: `/api/v1/emoji-packs/${pack.id}`,
        headers: peer.headers,
      });
      assert.equal(forbidDelete.statusCode, 403);

      // 5. Peer opts in to install pack -> now appears in peer's personal list
      const installRes = await app.inject({
        method: "POST",
        url: `/api/v1/emoji-packs/${pack.id}/install`,
        headers: peer.headers,
      });
      assert.equal(installRes.statusCode, 200);
      assert.equal(installRes.json<{ pack: EmojiPackDTO }>().pack.isInstalled, true);

      const peerListAfter = await app.inject({
        method: "GET",
        url: "/api/v1/emoji-packs",
        headers: peer.headers,
      });
      assert.equal(peerListAfter.json<{ packs: EmojiPackDTO[] }>().packs.length, 1);
      assert.equal(peerListAfter.json<{ packs: EmojiPackDTO[] }>().packs[0]?.id, pack.id);

      // 6. Optional S3 upload & asset streaming verification when S3 is reachable locally
      const sampleWebpPath = path.resolve(
        import.meta.dirname,
        "../../web/public/emojis/fluent/animated/1f914.webp",
      );
      if (fs.existsSync(sampleWebpPath)) {
        const webpBytes = fs.readFileSync(sampleWebpPath);
        const mp = buildMultipartUpload(
          [{ filename: "thinking.webp", contentType: "image/webp", data: webpBytes }],
          [{ shortcode: "my_think", fallbackEmoji: "🤔" }],
        );
        const uploadRes = await app.inject({
          method: "POST",
          url: `/api/v1/emoji-packs/${pack.id}/items`,
          headers: { ...owner.headers, "content-type": mp.contentType },
          payload: mp.body,
        });
        if (uploadRes.statusCode === 201) {
          const uploaded = uploadRes.json<{
            items: Array<{ id: string; isAnimated: boolean; shortcode: string; url: string }>;
            pack: EmojiPackDTO;
          }>();
          assert.equal(uploaded.items.length, 1);
          assert.equal(uploaded.items[0]?.isAnimated, true);
          assert.equal(uploaded.items[0]?.shortcode, "my_think");

          // Peer can look up pack by clicking the custom emoji item in chat
          const byItem = await app.inject({
            method: "GET",
            url: `/api/v1/emoji-packs/by-item/${uploaded.items[0]!.id}`,
            headers: peer.headers,
          });
          assert.equal(byItem.statusCode, 200);
          assert.equal(byItem.json<{ pack: EmojiPackDTO }>().pack.id, pack.id);

          // Asset endpoint streams exact WebP bytes with immutable cache header
          const assetRes = await app.inject({
            method: "GET",
            url: `${uploaded.items[0]!.url}?token=${encodeURIComponent(peer.token)}`,
          });
          assert.equal(assetRes.statusCode, 200);
          assert.equal(assetRes.headers["content-type"], "image/webp");
          assert.ok(String(assetRes.headers["cache-control"]).includes("immutable"));
          assert.equal(assetRes.rawPayload.length, webpBytes.length);
        }
      }

      // 7. Peer uninstalls pack -> disappears from peer's personal list
      const uninstallRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/emoji-packs/${pack.id}/install`,
        headers: peer.headers,
      });
      assert.equal(uninstallRes.statusCode, 200);

      const peerListFinal = await app.inject({
        method: "GET",
        url: "/api/v1/emoji-packs",
        headers: peer.headers,
      });
      assert.deepEqual(peerListFinal.json<{ packs: EmojiPackDTO[] }>().packs, []);

      // 8. Owner deletes pack
      const delRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/emoji-packs/${pack.id}`,
        headers: owner.headers,
      });
      assert.equal(delRes.statusCode, 200);
      createdPackIds.delete(pack.id);
    } finally {
      await app.close();
    }
  });
}
