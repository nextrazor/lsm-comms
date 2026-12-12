import assert from "node:assert/strict";
import test from "node:test";
import {
  bindMobileSocketEvents,
  connectMobileSocket,
  joinMobileConversationRoom,
  type MobileSocket,
} from "../src/socket.ts";

interface EmittedEvent {
  event: string;
  args: unknown[];
}

interface FakeSocketHandle {
  socket: MobileSocket;
  emitted: EmittedEvent[];
  setConnected: (connected: boolean) => void;
}

function createFakeSocket(initiallyConnected = true): FakeSocketHandle {
  let connected = initiallyConnected;
  const emitted: EmittedEvent[] = [];
  const fake = {
    get connected() {
      return connected;
    },
    emit(event: string, ...args: unknown[]) {
      emitted.push({ event, args });
      return fake;
    },
  };
  return {
    socket: fake as unknown as MobileSocket,
    emitted,
    setConnected: (next: boolean) => {
      connected = next;
    },
  };
}

interface InternalSocketReserved {
  emitReserved: (event: string, ...args: unknown[]) => void;
}

interface InternalManager {
  uri: string;
}

function getManagerUri(socket: MobileSocket): string {
  return (socket.io as unknown as InternalManager).uri;
}

function emitSocketLifecycle(socket: MobileSocket, event: string, ...args: unknown[]): void {
  (socket as unknown as InternalSocketReserved).emitReserved(event, ...args);
}

test("socket: joinMobileConversationRoom ref-counts concurrent joins/leaves and supports re-joining", () => {
  const { socket, emitted } = createFakeSocket(true);

  const leave1 = joinMobileConversationRoom(socket, "conv-1");
  const leave2 = joinMobileConversationRoom(socket, "conv-1");
  const leave3 = joinMobileConversationRoom(socket, "conv-1");

  // Only the 0 -> 1 transition emits conversation:join
  assert.deepEqual(emitted, [{ event: "conversation:join", args: ["conv-1"] }]);

  // Partial leaves (3 -> 2 -> 1) must NOT leave the room prematurely
  leave1();
  leave2();
  assert.equal(emitted.length, 1);

  // Final leave (1 -> 0) emits conversation:leave
  leave3();
  assert.deepEqual(emitted, [
    { event: "conversation:join", args: ["conv-1"] },
    { event: "conversation:leave", args: ["conv-1"] },
  ]);

  // Re-joining after full release starts a fresh 0 -> 1 lifecycle
  const leaveAgain = joinMobileConversationRoom(socket, "conv-1");
  assert.equal(emitted.length, 3);
  assert.deepEqual(emitted[2], { event: "conversation:join", args: ["conv-1"] });
  leaveAgain();
  assert.deepEqual(emitted[3], { event: "conversation:leave", args: ["conv-1"] });
});

test("socket: joinMobileConversationRoom isolates rooms and sockets and stays silent while disconnected", () => {
  const sockA = createFakeSocket(false);
  const sockB = createFakeSocket(true);

  // Joining while disconnected tracks refcount without emitting
  const leaveA1 = joinMobileConversationRoom(sockA.socket, "conv-shared");
  const leaveA2 = joinMobileConversationRoom(sockA.socket, "conv-shared");
  const leaveAOt = joinMobileConversationRoom(sockA.socket, "conv-other");
  assert.equal(sockA.emitted.length, 0);

  // Separate socket maintains its own independent WeakMap entry
  const leaveB = joinMobileConversationRoom(sockB.socket, "conv-shared");
  assert.deepEqual(sockB.emitted, [{ event: "conversation:join", args: ["conv-shared"] }]);

  // Leaving on sockA while still disconnected does not emit and does not affect sockB
  leaveA1();
  assert.equal(sockA.emitted.length, 0);

  // Once sockA becomes connected, releasing the remaining reference emits leave only for that room
  sockA.setConnected(true);
  leaveA2();
  assert.deepEqual(sockA.emitted, [{ event: "conversation:leave", args: ["conv-shared"] }]);

  // conv-other is still held independently on sockA
  leaveAOt();
  assert.deepEqual(sockA.emitted, [
    { event: "conversation:leave", args: ["conv-shared"] },
    { event: "conversation:leave", args: ["conv-other"] },
  ]);

  // sockB still emits its own leave when released
  leaveB();
  assert.deepEqual(sockB.emitted, [
    { event: "conversation:join", args: ["conv-shared"] },
    { event: "conversation:leave", args: ["conv-shared"] },
  ]);
});

test("socket: connectMobileSocket normalizes serverUrl, sets resilient reconnect options, and re-joins active rooms on connect", () => {
  const socket = connectMobileSocket("http://127.0.0.1:9///", "jwt-token-123");
  try {
    assert.equal(getManagerUri(socket), "http://127.0.0.1:9");
    assert.deepEqual(socket.auth, { token: "jwt-token-123" });
    assert.deepEqual(socket.io.opts.transports, ["websocket", "polling"]);
    assert.equal(socket.io.opts.reconnection, true);
    assert.equal(socket.io.opts.reconnectionDelay, 1500);
    assert.equal(socket.io.opts.reconnectionDelayMax, 10000);
    assert.equal(socket.io.opts.timeout, 15000);

    // Join rooms while disconnected: keep conv-a (refcount 2), join+leave conv-b (refcount 0)
    const leaveA1 = joinMobileConversationRoom(socket, "conv-a");
    const leaveA2 = joinMobileConversationRoom(socket, "conv-a");
    const leaveB = joinMobileConversationRoom(socket, "conv-b");
    leaveB();
    const leaveC = joinMobileConversationRoom(socket, "conv-c");

    const rejoined: Array<{ event: string; room: unknown }> = [];
    const origEmit = socket.emit.bind(socket);
    socket.emit = ((event: string, ...args: unknown[]) => {
      rejoined.push({ event, room: args[0] });
      return socket;
    }) as MobileSocket["emit"];

    // Simulate initial connect and subsequent reconnect
    emitSocketLifecycle(socket, "connect");
    assert.deepEqual(rejoined, [
      { event: "conversation:join", room: "conv-a" },
      { event: "conversation:join", room: "conv-c" },
    ]);

    // Release one of conv-a's two refs and all of conv-c, then simulate another reconnect
    rejoined.length = 0;
    leaveA1();
    leaveC();
    emitSocketLifecycle(socket, "connect");
    assert.deepEqual(rejoined, [{ event: "conversation:join", room: "conv-a" }]);

    leaveA2();
    socket.emit = origEmit;
  } finally {
    socket.io.opts.reconnection = false;
    socket.close();
  }
});

test("socket: connectMobileSocket halts reconnect and notifies onAuthError once for auth failures, but preserves reconnect on transient errors", () => {
  for (const authMsg of ["Invalid token", "Unauthorized", "Invalid lobby token"] as const) {
    const authErrors: Error[] = [];
    const socket = connectMobileSocket("http://127.0.0.1:9", "expired-token", {
      onAuthError: (err) => authErrors.push(err),
    });
    try {
      assert.equal(socket.io.opts.reconnection, true);
      // Verify both Error instances and plain string errors trigger the auth cutoff
      emitSocketLifecycle(
        socket,
        "connect_error",
        authMsg === "Unauthorized" ? authMsg : new Error(authMsg),
      );

      assert.equal(socket.io.opts.reconnection, false);
      assert.equal(socket.listeners("connect").length, 0);
      assert.equal(socket.listeners("connect_error").length, 0);
      assert.equal(authErrors.length, 1);
      assert.ok(authErrors[0] instanceof Error);
      assert.equal(authErrors[0].message, authMsg);

      // Re-emitting connect_error after teardown does not double-fire onAuthError
      emitSocketLifecycle(socket, "connect_error", new Error(authMsg));
      assert.equal(authErrors.length, 1);
    } finally {
      socket.io.opts.reconnection = false;
      socket.close();
    }
  }

  // Non-auth network error must NOT disable reconnection or fire onAuthError
  const transientAuthErrors: Error[] = [];
  const transientSocket = connectMobileSocket("http://127.0.0.1:9", "valid-token", {
    onAuthError: (err) => transientAuthErrors.push(err),
  });
  try {
    emitSocketLifecycle(transientSocket, "connect_error", new Error("xhr poll error"));
    assert.equal(transientSocket.io.opts.reconnection, true);
    assert.equal(transientAuthErrors.length, 0);
    assert.ok(transientSocket.listeners("connect").length > 0);
    assert.ok(transientSocket.listeners("connect_error").length > 0);
  } finally {
    transientSocket.io.opts.reconnection = false;
    transientSocket.close();
  }
});

test("socket: bindMobileSocketEvents registers typed listeners, ignores undefined entries, and unbinds cleanly", () => {
  const socket = connectMobileSocket("http://127.0.0.1:9", "jwt-token-456");
  try {
    let connectCount = 0;
    const deletedMeetings: string[] = [];
    const readEvents: Array<{ conversationId: string; userId: string }> = [];

    const unbind = bindMobileSocketEvents(socket, {
      connect: () => {
        connectCount += 1;
      },
      disconnect: undefined,
      "meeting:deleted": (payload) => {
        deletedMeetings.push(payload.meetingId);
      },
      "conversation:read": (payload) => {
        readEvents.push({ conversationId: payload.conversationId, userId: payload.userId });
      },
    });

    assert.equal(socket.listeners("disconnect").length, 0);
    assert.equal(socket.listeners("meeting:deleted").length, 1);
    assert.equal(socket.listeners("conversation:read").length, 1);

    emitSocketLifecycle(socket, "connect");
    emitSocketLifecycle(socket, "meeting:deleted", { meetingId: "meet-42" });
    emitSocketLifecycle(socket, "conversation:read", {
      conversationId: "conv-7",
      userId: "user-9",
      lastReadAt: "2026-01-01T00:00:00.000Z",
    });

    assert.equal(connectCount, 1);
    assert.deepEqual(deletedMeetings, ["meet-42"]);
    assert.deepEqual(readEvents, [{ conversationId: "conv-7", userId: "user-9" }]);

    unbind();
    assert.equal(socket.listeners("meeting:deleted").length, 0);
    assert.equal(socket.listeners("conversation:read").length, 0);

    // Events emitted after unbind must not invoke detached handlers (connectMobileSocket's own connect handler remains)
    emitSocketLifecycle(socket, "connect");
    emitSocketLifecycle(socket, "meeting:deleted", { meetingId: "meet-99" });
    assert.equal(connectCount, 1);
    assert.deepEqual(deletedMeetings, ["meet-42"]);
  } finally {
    socket.io.opts.reconnection = false;
    socket.close();
  }
});
