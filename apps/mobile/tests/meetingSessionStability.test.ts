import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";
import type { MobileSocket } from "../src/socket.ts";
import type { ActiveCallState } from "../src/types.ts";

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | undefined;
  effect: () => undefined | (() => void);
}

interface HookRunnerBridge {
  apiCounts: Record<string, number>;
  socketJoinCalls: number;
  audioPlayerCreated: number;
  resetRunner: () => void;
  beginRender: () => void;
  flushEffects: () => void;
  runHook: <T>(fn: () => T) => T;
}

const BRIDGE_KEY = Symbol.for("lsm.mobile.test.meetingSessionStability");

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function createHookRunner() {
  const slots: unknown[] = [];
  const pendingEffects: Array<{ index: number; effect: () => undefined | (() => void) }> = [];
  let cursor = 0;

  const reactMock = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = cursor++;
      if (!(idx in slots)) {
        const value = typeof initial === "function" ? (initial as () => T)() : initial;
        const setter = (next: T | ((prev: T) => T)) => {
          const entry = slots[idx] as { value: T; setter: typeof setter };
          entry.value = typeof next === "function" ? (next as (prev: T) => T)(entry.value) : next;
        };
        slots[idx] = { value, setter };
      }
      const entry = slots[idx] as { value: T; setter: (next: T | ((prev: T) => T)) => void };
      return [entry.value, entry.setter];
    },
    useRef<T>(initial: T): { current: T } {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: initial };
      return slots[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
      const idx = cursor++;
      const prev = slots[idx] as { fn: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { fn, deps };
      }
      return (slots[idx] as { fn: T }).fn;
    },
    useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
      const idx = cursor++;
      const prev = slots[idx] as { value: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { value: factory(), deps };
      }
      return (slots[idx] as { value: T }).value;
    },
    useEffect(effect: () => undefined | (() => void), deps?: readonly unknown[]): void {
      const idx = cursor++;
      const prev = slots[idx] as EffectSlot | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { deps, cleanup: prev?.cleanup, effect };
        pendingEffects.push({ index: idx, effect });
      }
    },
  };

  return {
    reactMock,
    reset() {
      for (const s of slots) {
        const maybe = s as Partial<EffectSlot> | undefined;
        if (typeof maybe?.cleanup === "function") maybe.cleanup();
      }
      slots.length = 0;
      pendingEffects.length = 0;
      cursor = 0;
    },
    beginRender() {
      cursor = 0;
    },
    flushEffects() {
      const queue = pendingEffects.splice(0, pendingEffects.length);
      for (const item of queue) {
        const slot = slots[item.index] as EffectSlot;
        if (typeof slot.cleanup === "function") slot.cleanup();
        const cleanup = item.effect();
        slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    },
  };
}

const runner = createHookRunner();
const bridge: HookRunnerBridge & { reactMock: ReturnType<typeof createHookRunner>["reactMock"] } = {
  apiCounts: {},
  socketJoinCalls: 0,
  audioPlayerCreated: 0,
  reactMock: runner.reactMock,
  resetRunner: () => runner.reset(),
  beginRender: () => runner.beginRender(),
  flushEffects: () => runner.flushEffects(),
  runHook<T>(fn: () => T): T {
    runner.beginRender();
    const res = fn();
    runner.flushEffects();
    return res;
  },
};

let hooks: ModuleHooks | null = null;
let sessionMod!: typeof import("../src/hooks/useMeetingSession.ts");

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_KEY] = bridge;
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "react") return { url: "mock:ms-react", shortCircuit: true };
      if (specifier === "react-native") return { url: "mock:ms-rn", shortCircuit: true };
      if (specifier === "livekit-client") return { url: "mock:ms-lk", shortCircuit: true };
      if (specifier === "../api" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-api", shortCircuit: true };
      }
      if (specifier === "../storage" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-storage", shortCircuit: true };
      }
      if (specifier === "../socket" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-socket", shortCircuit: true };
      }
      if (specifier === "../agentAudio" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-agent-audio", shortCircuit: true };
      }
      if (specifier === "../soundEffects" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-sound", shortCircuit: true };
      }
      if (specifier === "../callResilience" && context.parentURL?.includes("/src/hooks/")) {
        return { url: "mock:ms-resilience", shortCircuit: true };
      }
      if (
        specifier === "../components/MeetingSubModals" &&
        context.parentURL?.includes("/src/hooks/")
      ) {
        return { url: "mock:ms-submodals", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:ms-react") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = globalThis[Symbol.for("lsm.mobile.test.meetingSessionStability")].reactMock;`,
        };
      }
      if (url === "mock:ms-rn") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { Platform: { OS: "android" }, Alert: { alert() {} } };`,
        };
      }
      if (url === "mock:ms-lk") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { DisconnectReason: { CLIENT_INITIATED: 1, ROOM_DELETED: 2 } };`,
        };
      }
      if (url === "mock:ms-api") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.meetingSessionStability")];
            const bump = (name) => { b.apiCounts[name] = (b.apiCounts[name] || 0) + 1; };
            module.exports = {
              resolveLivekitUrlForDevice: (_s, u) => u,
              mobileApi: {
                getAiClientSettings: () => { bump("getAiClientSettings"); return Promise.resolve({ serverSttAvailable: false }); },
                listAgents: () => { bump("listAgents"); return Promise.resolve({ agents: [] }); },
                getMeetingTranscript: () => { bump("getMeetingTranscript"); return Promise.resolve({ segments: [] }); },
                getMeetingInsights: () => { bump("getMeetingInsights"); return Promise.resolve({ insights: null }); },
                getBreakouts: () => { bump("getBreakouts"); return Promise.resolve({ breakoutRoomsEnabled: true, myIdentity: "user:u1", session: null }); },
                listCallInvites: () => { bump("listCallInvites"); return Promise.resolve({ invites: [] }); },
                listLobbyRequests: () => { bump("listLobbyRequests"); return Promise.resolve({ requests: [] }); },
              },
            };
          `,
        };
      }
      if (url === "mock:ms-storage") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { getMicHotkeysConfig: () => Promise.resolve({ pttKey: "Space", muteKey: "m" }) };`,
        };
      }
      if (url === "mock:ms-socket") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.meetingSessionStability")];
            module.exports = {
              bindMobileSocketEvents: () => () => {},
              joinMobileConversationRoom: () => () => {},
              retainMobileRoom: () => { b.socketJoinCalls += 1; return () => {}; },
            };
          `,
        };
      }
      if (url === "mock:ms-agent-audio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.meetingSessionStability")];
            class MobileAgentAudioPlayer {
              constructor() { b.audioPlayerCreated += 1; }
              setMuted() {}
              stop() {}
              enqueue() {}
            }
            class MobileFloorBargeInTracker { reset() {} update() { return false; } }
            module.exports = { MobileAgentAudioPlayer, MobileFloorBargeInTracker };
          `,
        };
      }
      if (url === "mock:ms-sound") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { playToneProfile: () => {} };`,
        };
      }
      if (url === "mock:ms-resilience") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { classifyMobileDisconnectReason: () => ({ kind: "transient" }) };`,
        };
      }
      if (url === "mock:ms-submodals") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { addBoundedSetEntry: () => true, CLOWN_EMOJI: "🤡", CLOWN_MASK_DURATION_MS: 5000, evaluateClownEasterEgg: () => ({ triggered: false, targetIdentity: "" }) };`,
        };
      }
      return nextLoad(url, context);
    },
  });
  sessionMod = await import("../src/hooks/useMeetingSession.ts");
});

after(() => {
  runner.reset();
  hooks?.deregister();
});

beforeEach(() => {
  runner.reset();
  bridge.apiCounts = {};
  bridge.socketJoinCalls = 0;
  bridge.audioPlayerCreated = 0;
});

function makeCallState(): ActiveCallState {
  return {
    directCallId: null,
    directCallRinging: false,
    initialVideo: false,
    initialAudio: true,
    session: {
      meeting: {
        id: "call-1",
        conversationId: "conv-1",
        title: "Test Call",
        description: null,
        inviteSlug: "slug-1",
        livekitRoomName: "lsm-call-slug-1",
        status: "active",
        scheduledAt: null,
        durationMinutes: 60,
        timezone: "UTC",
        recurrence: null,
        allowExternalGuests: false,
        lobbyEnabled: false,
        breakoutRoomsEnabled: true,
        recordingMode: "audio_video",
        recordingAccess: "participants",
        recordingAccessUserIds: [],
        recordingAccessUsers: [],
        transcriptAccess: "participants",
        transcriptAccessUserIds: [],
        transcriptAccessUsers: [],
        participants: [],
        externalAttendeeEmails: [],
        organizerName: "Test User",
        createdById: "u1",
        createdAt: "2026-12-16T11:47:27.000Z",
        isOrganizer: true,
        canModerate: true,
        isParticipant: true,
        myRsvpStatus: null,
        canAccessRecordings: true,
        canAccessTranscript: true,
        activeRecordingId: null,
        activeAgentSession: null,
      },
      livekit: {
        url: "wss://rtc.example.com",
        token: "lk-token",
        roomName: "lsm-call-slug-1",
      },
      participant: {
        identity: "user:u1",
        displayName: "Test User",
        isExternal: false,
      },
      chatToken: "chat-token",
    },
  };
}

test("useMeetingSession keeps callbacks stable across re-renders without request/socket storm", async () => {
  const callState = makeCallState();
  const fakeSocket = {} as MobileSocket;
  const noop = () => {};

  const renderOnce = () =>
    bridge.runHook(() =>
      sessionMod.useMeetingSession({
        serverUrl: "https://comms.example.com",
        token: "jwt-1",
        currentUserId: "u1",
        currentUserRole: "employee",
        callState,
        socket: fakeSocket,
        onLeave: noop,
      }),
    );

  const first = renderOnce();
  await Promise.resolve();
  await Promise.resolve();

  const second = renderOnce();
  await Promise.resolve();
  await Promise.resolve();

  const third = renderOnce();
  await Promise.resolve();

  assert.equal(second.refreshBreakouts, first.refreshBreakouts);
  assert.equal(third.refreshBreakouts, first.refreshBreakouts);
  assert.equal(second.switchLiveKitRoom, first.switchLiveKitRoom);
  assert.equal(second.cleanupTimers, first.cleanupTimers);
  assert.equal(third.cleanupTimers, first.cleanupTimers);

  assert.deepEqual(bridge.apiCounts, {
    getAiClientSettings: 1,
    listAgents: 1,
    getMeetingTranscript: 1,
    getMeetingInsights: 1,
    getBreakouts: 1,
    listCallInvites: 1,
    listLobbyRequests: 1,
  });
  assert.equal(bridge.socketJoinCalls, 2); // meeting:join_host + call:join once each
  assert.equal(bridge.audioPlayerCreated, 1);
});
