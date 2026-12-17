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
  { createDesktopUpdateStore },
  { MessageNotificationToastCard },
  { WorkspaceToastStack },
] = await Promise.all([
  import("../src/components/BreakoutOverlays.js"),
  import("../src/components/DesktopUpdateBanner.js"),
  import("../src/hooks/useDesktopUpdateNotice.js"),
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

test("DesktopUpdateBanner: stage 1 renders draggable pill with Обновление label and download button", () => {
  const html = renderToStaticMarkup(
    createElement(DesktopUpdateBanner, {
      state: makeUpdaterState({ status: "available", percent: 0, mandatory: true }),
      mandatory: true,
      dismissed: false,
      onOpenUpdater: () => {},
      onDownloadUpdate: () => {},
      onDismiss: () => {},
    }),
  );

  assert.match(html, /data-testid="desktop-update-banner"/);
  assert.match(html, /data-update-mode="pill"/);
  assert.match(html, /data-draggable="true"/);
  assert.match(html, /data-testid="desktop-update-changelog-btn"/);
  assert.match(html, /Обновление/);
  assert.match(html, /data-testid="desktop-update-download-btn"/);
});

test("DesktopUpdateBanner: stages 2-3 render circular progress % orb, restart button when ready, and hide when dismissed", () => {
  const downloadingHtml = renderToStaticMarkup(
    createElement(DesktopUpdateBanner, {
      state: makeUpdaterState({ status: "downloading", percent: 64 }),
      mandatory: false,
      dismissed: false,
      onOpenUpdater: () => {},
      onDismiss: () => {},
    }),
  );
  assert.match(downloadingHtml, /data-update-mode="orb"/);
  assert.match(downloadingHtml, /data-percent="64"/);
  assert.match(downloadingHtml, /data-testid="desktop-update-percent"/);
  assert.match(downloadingHtml, />64</);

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

test("DesktopUpdateStore: isolates download progress ticks from nav and modal subscribers", () => {
  const store = createDesktopUpdateStore();
  let fullCalls = 0;
  let navCalls = 0;
  let modalCalls = 0;
  const unsubFull = store.subscribeFull(() => {
    fullCalls += 1;
  });
  const unsubNav = store.subscribeNav(() => {
    navCalls += 1;
  });
  const unsubModal = store.subscribeModal(() => {
    modalCalls += 1;
  });

  store.setState(makeUpdaterState({ status: "available", percent: 0, mandatory: false }));
  assert.equal(fullCalls, 1);
  assert.equal(navCalls, 1);
  assert.equal(modalCalls, 1);
  assert.equal(store.getNavSnapshot().desktopUpdateVersion, "0.2.7");
  assert.equal(store.getNavSnapshot().desktopUpdateMandatory, false);

  const navSnapshotBeforeDownload = store.getNavSnapshot();
  store.setState(
    makeUpdaterState({ status: "downloading", percent: 0, downloadedBytes: 0, totalBytes: 50_000 }),
  );
  assert.equal(fullCalls, 2);
  assert.equal(navCalls, 1);
  assert.equal(modalCalls, 2);
  assert.strictEqual(store.getNavSnapshot(), navSnapshotBeforeDownload);

  const modalSnapshotDuringDownload = store.getModalSnapshot();
  for (let pct = 10; pct <= 90; pct += 10) {
    store.setState(
      makeUpdaterState({
        status: "downloading",
        percent: pct,
        downloadedBytes: pct * 500,
        totalBytes: 50_000,
      }),
    );
  }
  assert.equal(fullCalls, 11);
  assert.equal(navCalls, 1);
  assert.equal(modalCalls, 2);
  assert.strictEqual(store.getNavSnapshot(), navSnapshotBeforeDownload);
  assert.strictEqual(store.getModalSnapshot(), modalSnapshotDuringDownload);
  assert.equal(store.getFullSnapshot().state?.percent, 90);

  store.dismiss();
  assert.equal(store.getFullSnapshot().dismissed, true);
  assert.equal(navCalls, 1);
  assert.equal(modalCalls, 2);

  store.setState(
    makeUpdaterState({
      status: "available",
      mandatory: true,
      release: {
        ...makeUpdaterState().release!,
        id: "rel-2",
        version: "1.5.0",
        mandatory: true,
      },
    }),
  );
  assert.equal(store.getFullSnapshot().dismissed, false);
  assert.equal(navCalls, 2);
  assert.equal(modalCalls, 3);
  assert.equal(store.getNavSnapshot().desktopUpdateVersion, "1.5.0");
  assert.equal(store.getNavSnapshot().desktopUpdateMandatory, true);

  unsubFull();
  unsubNav();
  unsubModal();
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
