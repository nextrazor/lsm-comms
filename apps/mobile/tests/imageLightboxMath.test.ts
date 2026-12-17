import assert from "node:assert/strict";
import test from "node:test";
import type { AttachmentDTO, ChatMessageDTO } from "@lsm/shared/client";
import {
  clampPanOffset,
  collectFeedImageItems,
  computeChromeSafeHeight,
  computeDoubleTapZoomTarget,
  computeFittedImageSize,
  computePanBounds,
  computePinchTransform,
  computeSteppedZoomScale,
  computeTouchDistance,
  LIGHTBOX_MAX_SCALE,
  resolveLightboxOpenTarget,
} from "../src/lib/imageLightboxMath.ts";

test("computeFittedImageSize preserves natural aspect ratio inside viewport", () => {
  assert.deepEqual(computeFittedImageSize(800, 2000, 400, 840), { width: 336, height: 840 });
  assert.deepEqual(computeFittedImageSize(1600, 800, 400, 840), { width: 400, height: 200 });
  assert.deepEqual(computeFittedImageSize(0, 0, 400, 840), { width: 400, height: 840 });
});

test("computePanBounds allows inspecting bottom of tall 800x2000 portrait image when zoomed", () => {
  const fitted = computeFittedImageSize(800, 2000, 400, 840);
  const at1x = computePanBounds(fitted.width, fitted.height, 400, 840, 1);
  assert.equal(at1x.maxX, 0);
  assert.equal(at1x.maxY, 0);

  const at25x = computePanBounds(fitted.width, fitted.height, 400, 840, 2.5);
  assert.equal(at25x.maxX, 220);
  assert.equal(at25x.maxY, 630);
  assert.deepEqual(clampPanOffset(999, -999, at25x), { tx: 220, ty: -630 });
});

test("computeDoubleTapZoomTarget zooms around tap point and resets when already zoomed", () => {
  const zoomIn = computeDoubleTapZoomTarget(200, 700, 336, 840, 400, 840, 1, 2.5);
  assert.equal(zoomIn.scale, 2.5);
  assert.equal(zoomIn.tx, 0);
  assert.equal(zoomIn.ty, -420);

  const zoomOut = computeDoubleTapZoomTarget(200, 700, 336, 840, 400, 840, 2.5);
  assert.deepEqual(zoomOut, { scale: 1, tx: 0, ty: 0 });
});

test("computePinchTransform scales proportionally and clamps pan within bounds", () => {
  const pinch = computePinchTransform(1, 0, 0, 100, 250, 336, 840, 400, 840);
  assert.deepEqual(pinch, { scale: 2.5, tx: 0, ty: 0 });

  const maxed = computePinchTransform(2, -300, 500, 100, 300, 336, 840, 400, 840);
  assert.equal(maxed.scale, LIGHTBOX_MAX_SCALE);
  assert.equal(maxed.tx, -472);
  assert.equal(maxed.ty, 1000);

  assert.deepEqual(computePinchTransform(2, 10, 10, 200, 80, 336, 840, 400, 840), {
    scale: 1,
    tx: 0,
    ty: 0,
  });
});

test("collectFeedImageItems and resolveLightboxOpenTarget build gallery navigation order", () => {
  const att = (id: string, kind: AttachmentDTO["kind"], url: string): AttachmentDTO => ({
    id,
    messageId: "m1",
    fileName: `${id}.png`,
    mimeType: "image/png",
    sizeBytes: 1024,
    kind,
    url,
  });
  const baseMsg = (over: Partial<ChatMessageDTO> & { id: string }): ChatMessageDTO => ({
    conversationId: "c1",
    senderId: "u1",
    senderName: "Мария",
    senderRole: "employee",
    type: "text",
    content: "",
    replyToId: null,
    pinnedAt: null,
    createdAt: "2026-12-16T10:00:00.000Z",
    ...over,
  });

  const gallery = collectFeedImageItems(
    [
      baseMsg({
        id: "m1",
        content: "Фото",
        attachments: [att("a1", "image", "/uploads/1.png"), att("f1", "file", "/uploads/doc.pdf")],
      }),
      baseMsg({
        id: "m2",
        deletedAt: "2026-12-16T10:01:00.000Z",
        attachments: [att("a2", "image", "/uploads/deleted.png")],
      }),
      baseMsg({
        id: "m3",
        type: "file",
        content: "a3.png",
        attachments: [att("a3", "image", "/uploads/3.png")],
      }),
    ],
    "https://chat.example.com",
    "tok-1",
  );
  assert.equal(gallery.length, 2);
  assert.equal(gallery[0]?.title, "a1.png");
  assert.equal(gallery[0]?.caption, "Фото");
  assert.equal(gallery[1]?.title, "a3.png");
  assert.equal(gallery[1]?.caption, null);

  const openedSecond = resolveLightboxOpenTarget(gallery[1]?.url ?? "", "fallback.png", gallery);
  assert.equal(openedSecond.initialIndex, 1);
  assert.equal(openedSecond.items.length, 2);

  const fallbackSingle = resolveLightboxOpenTarget(
    "https://chat.example.com/other.png",
    "other",
    gallery,
  );
  assert.equal(fallbackSingle.initialIndex, 0);
  assert.equal(fallbackSingle.items[0]?.title, "other");
});

test("computeChromeSafeHeight reserves header/footer space and computeSteppedZoomScale steps cleanly", () => {
  assert.equal(computeChromeSafeHeight(720), 568);
  assert.equal(computeChromeSafeHeight(180), 120);

  const fitH = computeChromeSafeHeight(840);
  const fitted = computeFittedImageSize(800, 2000, 400, fitH);
  assert.equal(fitted.height, fitH);
  const zoomedBounds = computePanBounds(fitted.width, fitted.height, 400, fitH, 2.5);
  assert.ok(zoomedBounds.maxY > 0);
  assert.ok(zoomedBounds.maxX > 0);

  assert.equal(computeSteppedZoomScale(1, 1), 2);
  assert.equal(computeSteppedZoomScale(2.5, 1), 3);
  assert.equal(computeSteppedZoomScale(4, 1), 4);
  assert.equal(computeSteppedZoomScale(2.5, -1), 2);
  assert.equal(computeSteppedZoomScale(1, -1), 1);

  assert.equal(
    computeTouchDistance([
      { pageX: 0, pageY: 0 },
      { pageX: 30, pageY: 40 },
    ]),
    50,
  );
  assert.equal(computeTouchDistance([{ pageX: 0, pageY: 0 }]), 0);
});
