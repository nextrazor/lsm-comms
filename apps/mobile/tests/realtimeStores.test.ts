import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";
import * as realReact from "react";
import type { ConversationAiProgressEventDTO, UserPresenceDTO } from "../src/types.ts";

interface HookCapture<T> {
  subscribe: (cb: () => void) => () => void;
  getSnapshot: () => T;
}

interface MockBridge {
  realReact: typeof realReact;
  virtualFiles: Map<string, string>;
  onSyncExternalStore: ((capture: HookCapture<unknown>) => void) | null;
}

const BRIDGE_SYMBOL = Symbol.for("lsm.mobile.test.realtimeBridge");

const bridge: MockBridge = {
  realReact,
  virtualFiles: new Map(),
  onSyncExternalStore: null,
};

let hooks: ModuleHooks | null = null;
let realtimeStores!: typeof import("../src/realtimeStores.ts");
let chatUtils!: typeof import("../src/chatUtils.ts");

function captureHook<T>(invoke: () => T): HookCapture<T> & { initial: T } {
  let captured: HookCapture<unknown> | null = null;
  bridge.onSyncExternalStore = (entry) => {
    captured = entry;
  };
  try {
    const initial = invoke();
    assert.ok(captured !== null, "Expected hook to subscribe via useSyncExternalStore");
    const typed = captured as HookCapture<T>;
    return { initial, subscribe: typed.subscribe, getSnapshot: typed.getSnapshot };
  } finally {
    bridge.onSyncExternalStore = null;
  }
}

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL] = bridge;
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-file-system") {
        return { url: "mock:rt-expo-file-system", shortCircuit: true };
      }
      if (
        specifier === "react" &&
        (context.parentURL?.includes("realtimeStores") || context.parentURL?.includes("chatUtils"))
      ) {
        return { url: "mock:rt-react-sync-store", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:rt-expo-file-system") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.realtimeBridge")];
            class VirtualFile {
              constructor(dir, name) { this.path = dir + "/" + name; }
              get exists() { return b.virtualFiles.has(this.path); }
              textSync() { return b.virtualFiles.get(this.path) ?? ""; }
              create() { if (!b.virtualFiles.has(this.path)) b.virtualFiles.set(this.path, ""); }
              write(content) { b.virtualFiles.set(this.path, String(content)); }
              delete() { b.virtualFiles.delete(this.path); }
            }
            module.exports = { Paths: { document: "/virtual-doc" }, File: VirtualFile };
          `,
        };
      }
      if (url === "mock:rt-react-sync-store") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.realtimeBridge")];
            module.exports = {
              ...b.realReact,
              useCallback: (fn) => fn,
              useSyncExternalStore: (subscribe, getSnapshot) => {
                if (b.onSyncExternalStore) b.onSyncExternalStore({ subscribe, getSnapshot });
                return getSnapshot();
              },
            };
          `,
        };
      }
      return nextLoad(url, context);
    },
  });

  bridge.virtualFiles.set(
    "/virtual-doc/lsm_comms_chat_drafts_v1.json",
    JSON.stringify({
      "conv-legacy": "Legacy string draft",
      "conv-structured": {
        text: "Reply draft",
        replyTo: {
          id: "msg-7",
          senderName: "Ольга",
          preview: "Созвон в 15:00",
          quoteText: "в 15:00",
        },
      },
      "conv-invalid-reply": { text: "Fallback", replyTo: { id: "", senderName: 123 } },
      "conv-whitespace": "   \n ",
    }),
  );

  realtimeStores = await import("../src/realtimeStores.ts");
  chatUtils = await import("../src/chatUtils.ts");
});

beforeEach(() => {
  realtimeStores.presenceStore.clear();
  realtimeStores.typingStore.clear();
  realtimeStores.aiProgressStore.clear();
});

after(() => {
  chatUtils?.flushChatDrafts();
  hooks?.deregister();
  delete (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL];
});

test("mobile/chatUtils: hydrates legacy string + structured reply drafts and skips bare slash in Plushkin", () => {
  const legacy = chatUtils.getChatDraftData("conv-legacy");
  assert.deepEqual(legacy, { text: "Legacy string draft", replyTo: null });

  const structured = chatUtils.getChatDraftData("conv-structured");
  assert.deepEqual(structured, {
    text: "Reply draft",
    replyTo: { id: "msg-7", senderName: "Ольга", preview: "Созвон в 15:00", quoteText: "в 15:00" },
  });

  assert.deepEqual(chatUtils.getChatDraftData("conv-invalid-reply"), {
    text: "Fallback",
    replyTo: null,
  });
  assert.deepEqual(chatUtils.getChatDraftData("conv-whitespace"), {
    text: "",
    replyTo: null,
  });

  // Whitespace-only drafts never persist or pollute snapshots
  chatUtils.setChatDraft("conv-ws-test", "   \n\t ");
  assert.deepEqual(chatUtils.getChatDraftData("conv-ws-test"), { text: "", replyTo: null });
  assert.equal(chatUtils.getChatDraftsSnapshot()["conv-ws-test"], undefined);

  // Whitespace-only text alongside a reply keeps replyTo while normalizing text to empty
  chatUtils.setChatDraftData("conv-ws-reply", {
    text: "   ",
    replyTo: { id: "m-ws", senderName: "Ольга", preview: "Текст" },
  });
  assert.deepEqual(chatUtils.getChatDraftData("conv-ws-reply"), {
    text: "",
    replyTo: { id: "m-ws", senderName: "Ольга", preview: "Текст" },
  });
  chatUtils.setChatDraftData("conv-ws-reply", { text: "", replyTo: null });

  chatUtils.setChatDraftData("conv-work", {
    text: "Черновик",
    replyTo: { id: "m9", senderName: "Иван", preview: "Детали по релизу", quoteText: "по релизу" },
  });
  const hook = captureHook(() => chatUtils.useConversationDraft("conv-work"));
  assert.equal(hook.initial.text, "Черновик");
  assert.equal(hook.initial.replyTo?.id, "m9");
  assert.equal(hook.initial.replyTo?.quoteText, "по релизу");

  // Updating only quoteText for the same replyTo.id triggers draft update and persists
  chatUtils.setChatDraftData("conv-work", {
    text: "Черновик",
    replyTo: { id: "m9", senderName: "Иван", preview: "Детали по релизу", quoteText: "Детали" },
  });
  assert.equal(chatUtils.getChatDraftData("conv-work").replyTo?.quoteText, "Детали");

  // getChatDraftsSnapshot must return a referentially stable object for useSyncExternalStore
  const snapStable1 = chatUtils.getChatDraftsSnapshot();
  const snapStable2 = chatUtils.getChatDraftsSnapshot();
  assert.equal(snapStable1, snapStable2);
  chatUtils.setChatDraft("conv-ref-check", "Новый текст");
  const snapAfterEdit = chatUtils.getChatDraftsSnapshot();
  assert.notEqual(snapAfterEdit, snapStable1);
  assert.equal(snapAfterEdit["conv-ref-check"], "Новый текст");
  chatUtils.setChatDraftData("conv-ref-check", { text: "", replyTo: null });

  chatUtils.flushChatDrafts();
  const savedJson = bridge.virtualFiles.get("/virtual-doc/lsm_comms_chat_drafts_v1.json");
  assert.ok(savedJson);
  const parsed = JSON.parse(savedJson) as Record<string, unknown>;
  assert.equal(parsed["conv-legacy"], "Legacy string draft");
  assert.deepEqual(parsed["conv-work"], {
    text: "Черновик",
    replyTo: { id: "m9", senderName: "Иван", preview: "Детали по релизу", quoteText: "Детали" },
  });

  // Bare slash inside Plushkin DM does not pollute persistent drafts
  chatUtils.setChatDraft("conv-plushkin", " / ", { isPlushkinBot: true });
  assert.equal(chatUtils.getChatDraft("conv-plushkin"), "");
  chatUtils.setChatDraft("conv-plushkin", "/summary", { isPlushkinBot: true });
  assert.equal(chatUtils.getChatDraft("conv-plushkin"), "/summary");

  // Cleanup drafts created during test
  for (const id of [
    "conv-legacy",
    "conv-structured",
    "conv-invalid-reply",
    "conv-work",
    "conv-plushkin",
  ]) {
    chatUtils.setChatDraftData(id, { text: "", replyTo: null });
  }
  chatUtils.flushChatDrafts();
});

test("mobile/realtimeStores: aiProgressStore enforces monotonic seq and expires after 45s TTL", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"] });
  try {
    const baseEvent: ConversationAiProgressEventDTO = {
      conversationId: "conv-ai-1",
      requestId: "req-1",
      mode: "fast",
      stage: "thinking",
      label: "Анализирую контекст",
      seq: 2,
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:01.000Z",
    };

    const hook = captureHook(() => realtimeStores.useConversationAiProgress("conv-ai-1"));
    assert.equal(hook.initial, null);

    let notifications = 0;
    const unsub = hook.subscribe(() => {
      notifications += 1;
    });

    realtimeStores.aiProgressStore.upsert(baseEvent);
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1")?.seq, 2);
    assert.equal(hook.getSnapshot()?.label, "Анализирую контекст");
    assert.equal(notifications, 1);

    // Lower seq for the same requestId is ignored
    realtimeStores.aiProgressStore.upsert({
      ...baseEvent,
      seq: 1,
      label: "Устаревший шаг",
    });
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1")?.seq, 2);
    assert.equal(notifications, 1);

    // Higher seq updates state and resets TTL
    realtimeStores.aiProgressStore.upsert({
      ...baseEvent,
      stage: "writing",
      seq: 3,
      label: "Формулирую ответ",
    });
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1")?.seq, 3);
    assert.equal(notifications, 2);

    // Still active at 44s, expires after 45s TTL
    t.mock.timers.tick(44_000);
    assert.ok(realtimeStores.aiProgressStore.get("conv-ai-1") !== null);
    t.mock.timers.tick(2_000);
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1"), null);
    assert.equal(notifications, 3);

    // New requestId and immediate done/error clear
    realtimeStores.aiProgressStore.upsert({
      ...baseEvent,
      requestId: "req-2",
      seq: 1,
      label: "Новый запрос",
    });
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1")?.requestId, "req-2");
    realtimeStores.aiProgressStore.upsert({
      ...baseEvent,
      requestId: "req-2",
      stage: "done",
      seq: 2,
      label: "Готово",
    });
    assert.equal(realtimeStores.aiProgressStore.get("conv-ai-1"), null);
    unsub();
  } finally {
    realtimeStores.aiProgressStore.clear();
    t.mock.timers.reset();
  }
});

test("mobile/realtimeStores: presenceStore & typingStore notify hooks and self-expire", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"] });
  try {
    const alice: UserPresenceDTO = {
      userId: "u-alice",
      status: "online",
      lastSeenAt: "2026-01-01T00:00:00Z",
    };
    const bob: UserPresenceDTO = {
      userId: "u-bob",
      status: "in_call",
      lastSeenAt: "2026-01-01T00:05:00Z",
    };

    const allHook = captureHook(() => realtimeStores.useAllPresences());
    let allChanges = 0;
    const unsubAll = allHook.subscribe(() => {
      allChanges += 1;
    });

    realtimeStores.presenceStore.set(alice);
    realtimeStores.presenceStore.setMany([alice, bob]);
    assert.equal(realtimeStores.getPresenceSnapshot("u-alice")?.status, "online");
    assert.equal(realtimeStores.getPresenceSnapshot("u-bob")?.status, "in_call");
    assert.equal(allHook.getSnapshot()["u-bob"]?.status, "in_call");
    assert.equal(allChanges, 2);

    // Duplicate setMany with identical fields does not notify
    const snapBefore = allHook.getSnapshot();
    realtimeStores.presenceStore.setMany([alice, bob]);
    assert.equal(allHook.getSnapshot(), snapBefore);
    assert.equal(allChanges, 2);
    unsubAll();

    // Typing indicator self-expires after custom ttlMs
    const typingHook = captureHook(() => realtimeStores.useTypingUsers("conv-room"));
    realtimeStores.typingStore.setEntry("conv-room", "u-alice", "Алиса", 2_000);
    assert.deepEqual(typingHook.getSnapshot(), { "u-alice": "Алиса" });
    t.mock.timers.tick(2_500);
    assert.deepEqual(typingHook.getSnapshot(), {});
  } finally {
    realtimeStores.typingStore.clear();
    t.mock.timers.reset();
  }
});
