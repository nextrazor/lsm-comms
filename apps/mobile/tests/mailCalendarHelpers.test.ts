import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before } from "node:test";
import * as realReact from "react";
import type { CalendarEventDTO, MeetingSummary } from "../src/types.ts";

interface MockBridge {
  realReact: typeof realReact;
  secureStore: Map<string, string>;
  virtualFiles: Map<string, string>;
}

const BRIDGE_SYMBOL = Symbol.for("lsm.mobile.test.helpersBridge");

const bridge: MockBridge = {
  realReact,
  secureStore: new Map(),
  virtualFiles: new Map(),
};

let hooks: ModuleHooks | null = null;
let scheduleUi!: typeof import("../src/screens/meetingScheduleUi.ts");
let soundEffects!: typeof import("../src/soundEffects.ts");
let networkMonitor!: typeof import("../src/networkMonitor.ts");
let socketHandlers!: typeof import("../src/hooks/appSocketHandlers.ts");

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL] = bridge;
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-audio") return { url: "mock:mc-expo-audio", shortCircuit: true };
      if (specifier === "expo-network") return { url: "mock:mc-expo-network", shortCircuit: true };
      if (specifier === "expo-secure-store")
        return { url: "mock:mc-secure-store", shortCircuit: true };
      if (specifier === "expo-file-system")
        return { url: "mock:mc-file-system", shortCircuit: true };
      if (specifier === "react-native") return { url: "mock:mc-react-native", shortCircuit: true };
      if (
        specifier === "react" &&
        (context.parentURL?.includes("realtimeStores") ||
          context.parentURL?.includes("chatUtils") ||
          context.parentURL?.includes("networkMonitor"))
      ) {
        return { url: "mock:mc-react", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:mc-expo-audio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { createAudioPlayer: () => ({ play() {}, pause() {}, seekTo() {}, remove() {}, volume: 1 }) };`,
        };
      }
      if (url === "mock:mc-expo-network") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = {
            NetworkStateType: { UNKNOWN: "UNKNOWN", NONE: "NONE", WIFI: "WIFI", CELLULAR: "CELLULAR" },
            getNetworkStateAsync: async () => ({ type: "WIFI", isConnected: true }),
            addNetworkStateListener: () => ({ remove() {} }),
          };`,
        };
      }
      if (url === "mock:mc-secure-store") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.helpersBridge")];
            module.exports = {
              getItemAsync: async (k) => b.secureStore.get(k) ?? null,
              setItemAsync: async (k, v) => b.secureStore.set(k, String(v)),
              deleteItemAsync: async (k) => b.secureStore.delete(k),
            };
          `,
        };
      }
      if (url === "mock:mc-file-system") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.helpersBridge")];
            class VirtualFile {
              constructor(dir, name) { this.path = dir + "/" + name; this.uri = "file://" + this.path; }
              get exists() { return b.virtualFiles.has(this.path); }
              textSync() { return b.virtualFiles.get(this.path) ?? ""; }
              create() { if (!b.virtualFiles.has(this.path)) b.virtualFiles.set(this.path, ""); }
              write(content) { b.virtualFiles.set(this.path, String(content)); }
              delete() { b.virtualFiles.delete(this.path); }
            }
            module.exports = { Paths: { cache: "/v-cache", document: "/v-doc" }, File: VirtualFile };
          `,
        };
      }
      if (url === "mock:mc-react-native") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { AppState: { currentState: "active" }, Platform: { OS: "android" } };`,
        };
      }
      if (url === "mock:mc-react") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.helpersBridge")];
            module.exports = {
              ...b.realReact,
              useCallback: (fn) => fn,
              useSyncExternalStore: (_sub, get) => get(),
            };
          `,
        };
      }
      return nextLoad(url, context);
    },
  });

  scheduleUi = await import("../src/screens/meetingScheduleUi.ts");
  soundEffects = await import("../src/soundEffects.ts");
  networkMonitor = await import("../src/networkMonitor.ts");
  socketHandlers = await import("../src/hooks/appSocketHandlers.ts");
});

after(() => {
  hooks?.deregister();
  delete (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL];
});

test("mobile/meetingScheduleUi: schedule helpers, prejoin prefs, slug parsing, and recurrence rules", () => {
  scheduleUi.setPendingPreJoinMediaPrefs("meet-1", {
    initialAudio: false,
    initialVideo: true,
    cameraFacing: "environment",
  });
  assert.deepEqual(scheduleUi.consumePendingPreJoinMediaPrefs("meet-1"), {
    initialAudio: false,
    initialVideo: true,
    cameraFacing: "environment",
  });
  assert.equal(scheduleUi.consumePendingPreJoinMediaPrefs("meet-1"), null);

  assert.equal(
    scheduleUi.parseMeetingSlugOrCode("https://comms.test/m/daily-sync?foo=1"),
    "daily-sync",
  );
  assert.equal(
    scheduleUi.parseMeetingSlugOrCode("https://comms.test/m/stand%20up#top"),
    "stand up",
  );
  assert.equal(scheduleUi.parseMeetingSlugOrCode("m/stand-up#top"), "stand-up");
  assert.equal(
    scheduleUi.buildMeetingShareUrl("https://comms.test///", "room alpha"),
    "https://comms.test/m/room%20alpha",
  );

  assert.equal(scheduleUi.formatRecordingDuration(null), "0:00");
  assert.equal(scheduleUi.formatRecordingDuration(65), "1:05");
  assert.equal(scheduleUi.formatRecordingDuration(3661), "1:01:01");

  const mockMeeting = {
    id: "m1",
    participants: [{ id: "u1" }, { id: "u2" }],
    externalAttendeeEmails: ["ext@example.com"],
    scheduledStartAt: null,
    durationMinutes: 30,
    status: "active",
  } as unknown as MeetingSummary;
  assert.equal(scheduleUi.getMeetingParticipantCountLabel(mockMeeting), "3 участника");
  assert.equal(scheduleUi.resolveMeetingCardSchedule(mockMeeting).statusText, "Активна");

  const ev = {
    eventId: "ev-1",
    meetingId: "m-9",
    title: "Архитектура",
    startAt: "2026-06-01T10:00:00.000Z",
    endAt: "2026-06-01T10:45:00.000Z",
    status: "active",
  } as unknown as CalendarEventDTO;
  const view = scheduleUi.getUpcomingEventView(ev, 0);
  assert.equal(view.durationMin, 45);
  assert.equal(view.canJoin, true);

  const tzOptions = scheduleUi.resolveTimezoneOptions("Pacific/Auckland");
  assert.equal(tzOptions[0], "Pacific/Auckland");

  const biweekly = scheduleUi.buildRecurrenceRule({
    preset: "biweekly",
    interval: 1,
    byWeekday: [5, 1],
    endType: "count",
    until: "",
    count: 6,
  });
  assert.deepEqual(biweekly, {
    frequency: "weekly",
    interval: 2,
    byWeekday: [1, 5],
    endType: "count",
    count: 6,
  });
  assert.equal(scheduleUi.parseRecurrenceState(biweekly).preset, "biweekly");
});

test("mobile/soundEffects: encodePcm16WavBuffer and encodeToneProfileWavBase64 produce valid RIFF WAVE", () => {
  const buf = soundEffects.encodePcm16WavBuffer(22050, 4, (idx) =>
    idx === 0 ? 2 : idx === 1 ? -2 : 0.5,
  );
  assert.equal(buf.byteLength, 44 + 8);
  const view = new DataView(buf);
  const tag = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11),
  );
  assert.equal(tag, "RIFFWAVE");
  assert.equal(view.getUint32(24, true), 22050);
  assert.equal(view.getInt16(44, true), 0x7fff);
  assert.equal(view.getInt16(46, true), -0x8000);

  const b64 = soundEffects.encodeToneProfileWavBase64("invite");
  const bytes = Buffer.from(b64, "base64");
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString("ascii"), "WAVE");
});

test("mobile/networkMonitor: normalizeNetworkState preserves LAN connectivity on self-hosted VPNs", () => {
  const lanOnly = networkMonitor.normalizeNetworkState({
    type: "WIFI",
    isConnected: true,
    isInternetReachable: false,
  } as Parameters<typeof networkMonitor.normalizeNetworkState>[0]);
  assert.deepEqual(lanOnly, { isConnected: true, isInternetReachable: false, type: "WIFI" });

  const disconnected = networkMonitor.normalizeNetworkState({
    type: "NONE",
    isConnected: true,
    isInternetReachable: false,
  } as Parameters<typeof networkMonitor.normalizeNetworkState>[0]);
  assert.equal(disconnected.isConnected, false);
});

test("mobile/appSocketHandlers: canShowMissedToast deduplicates within 3.5s and prunes old entries", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
  try {
    const cache = new Map<string, number>();
    assert.equal(socketHandlers.canShowMissedToast(cache, "call-1"), true);
    assert.equal(socketHandlers.canShowMissedToast(cache, "call-1"), false);
    assert.equal(socketHandlers.canShowMissedToast(cache, "call-2"), true);

    t.mock.timers.tick(61_000);
    assert.equal(socketHandlers.canShowMissedToast(cache, "call-1"), true);
    assert.equal(cache.has("call-2"), false);
  } finally {
    t.mock.timers.reset();
  }
});

test("mobile/appSocketHandlers: handleMessageNotifyEvent suppresses sound, toast, unread bump, and local notif when viewedElsewhere is true", () => {
  type ConvSummary = import("../src/types.ts").ConversationSummaryDTO;
  let conversations: ConvSummary[] = [
    {
      id: "conv-open-on-pc",
      type: "dm",
      title: "Алиса",
      unreadCount: 0,
      markedUnread: false,
      topicsEnabled: false,
      lastMessage: null,
    } as unknown as ConvSummary,
  ];
  let toastCalls = 0;
  let localNotifCalls = 0;

  socketHandlers.handleMessageNotifyEvent(
    {
      serverUrl: "https://comms.test",
      token: "tok",
      currentUserId: "me",
      conversations,
      users: [],
      activeCallRef: { current: null },
      isCallMinimizedRef: { current: false },
      userRef: { current: null },
      selectedConversationIdRef: { current: null },
      notificationsRef: { current: [] },
      recentMissedCallToastsRef: { current: new Map() },
      countedNotifyMsgIdsRef: { current: new Set() },
      directCallConvMapRef: { current: new Map() },
      refreshWorkspace: async () => null,
      saveStoredUser: async () => {},
      showToastRef: {
        current: () => {
          toastCalls += 1;
        },
      },
      scheduleLocalNotifRef: {
        current: async () => {
          localNotifCalls += 1;
        },
      },
      setConversations: (updater) => {
        conversations = typeof updater === "function" ? updater(conversations) : updater;
      },
      setFolders: () => {},
      setUsers: () => {},
      setUser: () => {},
      setMeetings: () => {},
      setCalendarEvents: () => {},
      setNotifications: () => {},
      setUnreadNotificationsCount: () => {},
      setNotificationsModalOpen: () => {},
      setActiveCall: () => {},
      setIsCallMinimized: () => {},
      setIncomingCall: () => {},
      openConversation: () => {},
      openMeetingFromNotification: () => {},
    },
    {
      conversationId: "conv-open-on-pc",
      conversationTitle: "Алиса",
      conversationType: "dm",
      messageId: "msg-pc-1",
      senderId: "alice",
      senderName: "Алиса",
      preview: "Уже читаешь с ПК",
      createdAt: "2026-12-17T10:00:00.000Z",
      viewedElsewhere: true,
    },
  );

  assert.equal(toastCalls, 0);
  assert.equal(localNotifCalls, 0);
  assert.equal(conversations[0]?.unreadCount, 0);
  assert.equal(conversations[0]?.lastMessage?.id, "msg-pc-1");
});
