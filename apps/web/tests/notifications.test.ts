import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopUpdaterStateSnapshot } from "../src/lib/desktopBridge.js";

// tsx uses classic JSX runtime in Node unit tests when tsconfig jsx=react-jsx is outside Vite.
Object.assign(globalThis, { React });

const [
  { BreakoutHelpToastStack },
  { DesktopUpdateBanner },
  { MessageNotificationToastCard },
  { WorkspaceToastStack },
] = await Promise.all([
  import("../src/components/BreakoutOverlays.js"),
  import("../src/components/DesktopUpdateBanner.js"),
  import("../src/components/MessageNotificationToastCard.js"),
  import("../src/components/WorkspaceToastStack.js"),
]);

function makeUpdaterState(
  overrides: Partial<DesktopUpdaterStateSnapshot> = {},
): DesktopUpdaterStateSnapshot {
  return {
    status: "available",
    platform: "desktop_mac_arm64",
    currentVersion: "0.2.6",
    currentBuild: 26,
    release: {
      id: "rel-027",
      platform: "desktop_mac_arm64",
      channel: "stable",
      version: "0.2.7",
      versionCode: 27,
      minSupportedVersion: null,
      mandatory: false,
      releaseNotes: "Улучшения стабильности",
      fileName: "LSM.Comms-0.2.7.dmg",
      sizeBytes: 1024,
      sha256: "abc",
      downloadUrl: "/downloads/0.2.7.dmg",
      createdAt: "2026-12-16T00:00:00.000Z",
    },
    mandatory: false,
    percent: 0,
    errorMessage: null,
    lastCheckedAt: "2026-12-16T00:00:00.000Z",
    ...overrides,
  };
}

test("DesktopUpdateBanner: renders floating draggable circular bubble with download % progress", () => {
  const html = renderToStaticMarkup(
    createElement(DesktopUpdateBanner, {
      state: makeUpdaterState({ status: "downloading", percent: 64, mandatory: true }),
      mandatory: true,
      dismissed: false,
      onOpenUpdater: () => {},
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="desktop-update-banner"/);
  assert.match(html, /data-draggable="true"/);
  assert.match(html, /data-update-status="downloading"/);
  assert.match(html, /data-percent="64"/);
  assert.match(html, /rounded-full/);
  assert.match(html, /data-testid="desktop-update-percent"[^>]*>64%</);
});

test("DesktopUpdateBanner: shows restart icon when downloaded and hides when dismissed", () => {
  const readyHtml = renderToStaticMarkup(
    createElement(DesktopUpdateBanner, {
      state: makeUpdaterState({ status: "downloaded", percent: 100 }),
      mandatory: false,
      dismissed: false,
      onOpenUpdater: () => {},
      onInstallUpdate: () => {},
      onDismiss: () => {},
    }),
  );
  assert.match(readyHtml, /data-update-status="downloaded"/);
  assert.match(readyHtml, /data-testid="desktop-update-restart-icon"/);
  assert.doesNotMatch(readyHtml, /data-testid="desktop-update-percent"/);

  const dismissedMandatoryHtml = renderToStaticMarkup(
    createElement(DesktopUpdateBanner, {
      state: makeUpdaterState({ mandatory: true }),
      mandatory: true,
      dismissed: true,
      onOpenUpdater: () => {},
      onDismiss: () => {},
    }),
  );
  assert.equal(dismissedMandatoryHtml, "");
});

test("WorkspaceToastStack: each toast card has collapse and close controls", () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceToastStack, {
      toasts: [
        {
          id: "t-1",
          title: "Напоминание",
          message: "Встреча начнётся через 5 минут",
          tone: "info",
        },
      ],
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="workspace-toast"/);
  assert.match(html, /data-collapsed="false"/);
  assert.match(html, /data-testid="workspace-toast-collapse"/);
  assert.match(html, /data-testid="workspace-toast-dismiss"/);
});

test("MessageNotificationToastCard: renders collapse and close buttons", () => {
  const html = renderToStaticMarkup(
    createElement(MessageNotificationToastCard, {
      toast: {
        id: "m-1",
        conversationId: "c-1",
        conversationTitle: "Команда продукта",
        senderName: "Анна",
        preview: "Привет, проверь макет",
        createdAt: "2026-12-16T10:00:00.000Z",
      },
      onOpen: () => {},
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="message-notification-toast"/);
  assert.match(html, /data-collapsed="false"/);
  assert.match(html, /data-testid="message-toast-collapse"/);
  assert.match(html, /data-testid="message-toast-dismiss"/);
});

test("MessageNotificationToastCard: renders sticker preview with auth token and quick reply / mark-read controls", () => {
  const html = renderToStaticMarkup(
    createElement(MessageNotificationToastCard, {
      toast: {
        id: "m-sticker-1",
        conversationId: "c-2",
        conversationTitle: "Красавица Жена",
        senderName: "Красавица Жена",
        messageType: "sticker",
        mediaUrl: "/api/v1/media-library/st-42",
        mediaMimeType: "image/png",
        preview: "Стикер",
        createdAt: "2026-12-16T19:31:00.000Z",
      },
      token: "jwt-tok-123",
      onOpen: () => {},
      onReply: () => {},
      onMarkRead: () => {},
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="message-toast-media-preview"/);
  assert.match(html, /\/api\/v1\/media-library\/st-42\?token=jwt-tok-123/);
  assert.match(html, /data-testid="message-toast-reply-btn"/);
  assert.match(html, /data-testid="message-toast-mark-read-btn"/);
});

test("BreakoutHelpToastStack: renders collapse and close controls alongside join action", () => {
  const html = renderToStaticMarkup(
    createElement(BreakoutHelpToastStack, {
      requests: [
        {
          id: "req-1",
          roomId: "room-1",
          roomName: "Зал 1",
          requesterIdentity: "u-1",
          requesterName: "Иван",
          status: "open",
          createdAt: "2026-12-16T10:00:00.000Z",
        },
      ],
      onJoinRoom: () => {},
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="breakout-help-toast"/);
  assert.match(html, /data-collapsed="false"/);
  assert.match(html, /data-testid="breakout-help-toast-collapse-req-1"/);
  assert.match(html, /data-testid="breakout-help-toast-close-req-1"/);
  assert.match(html, /data-testid="breakout-help-toast-join-req-1"/);
});
