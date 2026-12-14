import assert from "node:assert/strict";
import test from "node:test";
import {
  createOidcExchangeCoordinator,
  type OidcExchangeCoordinator,
  type OidcExchangeDeps,
  type OidcExchangePayload,
} from "../src/oidcExchange.ts";
import type { PublicUser } from "../src/types.ts";

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeUser(): PublicUser {
  return {
    id: "user-oidc-1",
    email: "alice@lanplm.ru",
    displayName: "Алиса Смирнова",
    fullName: "Алиса Смирнова",
    avatarUrl: null,
    role: "employee",
    authProvider: "oidc",
    tags: [],
    jobTitle: "Инженер",
    phone: null,
    address: null,
    bio: null,
    statusText: null,
    statusEmoji: null,
  };
}

function createHarness(overrides?: Partial<OidcExchangeDeps>) {
  const exchangingStates: boolean[] = [];
  const authenticated: OidcExchangePayload[] = [];
  const errors: string[] = [];
  let mounted = true;
  let exchangeCalls = 0;

  const coordinator: OidcExchangeCoordinator = createOidcExchangeCoordinator({
    getServerUrl: async () => "https://comms.lanplm.ru",
    exchangeTicket: async () => {
      exchangeCalls += 1;
      return { token: "jwt-token-1", user: makeUser() };
    },
    onAuthenticated: async (payload) => {
      authenticated.push(payload);
    },
    onExchangingChange: (exchanging) => {
      exchangingStates.push(exchanging);
    },
    onError: (message) => {
      errors.push(message);
    },
    isMounted: () => mounted,
    ...overrides,
  });

  return {
    coordinator,
    exchangingStates,
    authenticated,
    errors,
    getExchangeCalls: () => exchangeCalls,
    setMounted: (next: boolean) => {
      mounted = next;
    },
  };
}

test("completes OIDC exchange after caller clears pending ticket state", async () => {
  const deferred = makeDeferred<{ token: string; user: PublicUser }>();
  const harness = createHarness({
    exchangeTicket: async () => deferred.promise,
  });

  let pendingTicket: string | null = "oidc-ticket-123";
  const ticketToExchange = pendingTicket;
  pendingTicket = null;

  const exchangePromise = harness.coordinator.exchange(ticketToExchange);
  assert.equal(pendingTicket, null);
  assert.deepEqual(harness.exchangingStates, [true]);

  const user = makeUser();
  deferred.resolve({ token: "jwt-oidc-ok", user });
  const ok = await exchangePromise;

  assert.equal(ok, true);
  assert.deepEqual(harness.exchangingStates, [true, false]);
  assert.deepEqual(harness.errors, []);
  assert.deepEqual(harness.authenticated, [
    {
      serverUrl: "https://comms.lanplm.ru",
      token: "jwt-oidc-ok",
      user,
    },
  ]);
});

test("clears exchanging state and reports error when ticket exchange fails", async () => {
  const deferred = makeDeferred<{ token: string; user: PublicUser }>();
  const harness = createHarness({
    exchangeTicket: async () => deferred.promise,
  });

  const exchangePromise = harness.coordinator.exchange("expired-ticket");
  assert.deepEqual(harness.exchangingStates, [true]);

  deferred.reject(new Error("Тикет SSO истёк"));
  const ok = await exchangePromise;

  assert.equal(ok, false);
  assert.deepEqual(harness.exchangingStates, [true, false]);
  assert.deepEqual(harness.authenticated, []);
  assert.deepEqual(harness.errors, ["Тикет SSO истёк"]);
});

test("deduplicates concurrent and repeated exchanges of the same ticket", async () => {
  const deferred = makeDeferred<{ token: string; user: PublicUser }>();
  let calls = 0;
  const harness = createHarness({
    exchangeTicket: async (_serverUrl, ticket) => {
      calls += 1;
      if (ticket === "same-ticket") return deferred.promise;
      return { token: "jwt-second", user: makeUser() };
    },
  });

  const first = harness.coordinator.exchange("same-ticket");
  const duplicateWhileInFlight = await harness.coordinator.exchange("same-ticket");
  assert.equal(duplicateWhileInFlight, false);
  assert.equal(calls, 1);

  deferred.resolve({ token: "jwt-first", user: makeUser() });
  assert.equal(await first, true);

  const duplicateAfterCompletion = await harness.coordinator.exchange("same-ticket");
  assert.equal(duplicateAfterCompletion, false);
  assert.equal(calls, 1);

  const secondOk = await harness.coordinator.exchange("second-ticket");
  assert.equal(secondOk, true);
  assert.equal(calls, 2);
});

test("skips callbacks when component unmounts while exchange is in flight", async () => {
  const deferred = makeDeferred<{ token: string; user: PublicUser }>();
  const harness = createHarness({
    exchangeTicket: async () => deferred.promise,
  });

  const exchangePromise = harness.coordinator.exchange("unmount-ticket");
  assert.deepEqual(harness.exchangingStates, [true]);

  harness.setMounted(false);
  deferred.resolve({ token: "jwt-late", user: makeUser() });
  const ok = await exchangePromise;

  assert.equal(ok, false);
  assert.deepEqual(harness.exchangingStates, [true]);
  assert.deepEqual(harness.authenticated, []);
  assert.deepEqual(harness.errors, []);
});

test("ignores blank or whitespace-only tickets without network calls", async () => {
  let getServerUrlCalls = 0;
  let exchangeCalls = 0;
  const harness = createHarness({
    getServerUrl: async () => {
      getServerUrlCalls += 1;
      return "https://comms.lanplm.ru";
    },
    exchangeTicket: async () => {
      exchangeCalls += 1;
      return { token: "never", user: makeUser() };
    },
  });

  const ok = await harness.coordinator.exchange("   ");
  assert.equal(ok, false);
  assert.equal(getServerUrlCalls, 0);
  assert.equal(exchangeCalls, 0);
  assert.deepEqual(harness.exchangingStates, []);
  assert.deepEqual(harness.errors, []);
});
