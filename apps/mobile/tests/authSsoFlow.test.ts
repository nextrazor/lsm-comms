import assert from "node:assert/strict";
import test from "node:test";
import type { AuthProvidersDTO } from "@lsm/shared/client";
import {
  createAuthProvidersProber,
  OIDC_MOBILE_REDIRECT_URL,
  openMobileSsoSession,
} from "../src/authSsoFlow.ts";

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("openMobileSsoSession saves server URL and returns callback URL on auth session success", async () => {
  const events: string[] = [];
  const outcome = await openMobileSsoSession({
    normalizedServerUrl: "https://sso.example.com",
    authUrl: "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
    platformOs: "android",
    saveServerUrl: async (url) => {
      events.push(`save:${url}`);
    },
    openAuthSession: async (authUrl, redirectUrl) => {
      events.push(`session:${authUrl}|${redirectUrl}`);
      return { type: "success", url: `${OIDC_MOBILE_REDIRECT_URL}?ticket=abc123` };
    },
    openExternalUrl: async (url) => {
      events.push(`external:${url}`);
    },
  });

  assert.deepEqual(outcome, {
    kind: "callback",
    url: `${OIDC_MOBILE_REDIRECT_URL}?ticket=abc123`,
  });
  assert.deepEqual(events, [
    "save:https://sso.example.com",
    `session:https://sso.example.com/api/v1/auth/oidc/login?client=mobile|${OIDC_MOBILE_REDIRECT_URL}`,
  ]);
});

test("openMobileSsoSession falls back to external browser on Android cancel when Custom Tabs fails to open", async () => {
  const openedExternal: string[] = [];
  const outcome = await openMobileSsoSession({
    normalizedServerUrl: "https://sso.example.com",
    authUrl: "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
    platformOs: "android",
    saveServerUrl: async () => {},
    openAuthSession: async () => ({ type: "cancel" }),
    openExternalUrl: async (url) => {
      openedExternal.push(url);
    },
  });

  assert.deepEqual(outcome, { kind: "opened_external" });
  assert.deepEqual(openedExternal, [
    "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
  ]);
});

test("openMobileSsoSession treats Android dismiss and iOS cancel as intentional user dismissal", async () => {
  const openedExternal: string[] = [];
  const androidDismiss = await openMobileSsoSession({
    normalizedServerUrl: "https://sso.example.com",
    authUrl: "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
    platformOs: "android",
    saveServerUrl: async () => {},
    openAuthSession: async () => ({ type: "dismiss" }),
    openExternalUrl: async (url) => {
      openedExternal.push(url);
    },
  });
  assert.deepEqual(androidDismiss, { kind: "dismissed" });

  const iosCancel = await openMobileSsoSession({
    normalizedServerUrl: "https://sso.example.com",
    authUrl: "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
    platformOs: "ios",
    saveServerUrl: async () => {},
    openAuthSession: async () => ({ type: "cancel" }),
    openExternalUrl: async (url) => {
      openedExternal.push(url);
    },
  });
  assert.deepEqual(iosCancel, { kind: "dismissed" });
  assert.deepEqual(openedExternal, []);
});

test("openMobileSsoSession falls back to external browser when openAuthSession throws", async () => {
  const openedExternal: string[] = [];
  const outcome = await openMobileSsoSession({
    normalizedServerUrl: "https://sso.example.com",
    authUrl: "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
    platformOs: "android",
    saveServerUrl: async () => {},
    openAuthSession: async () => {
      throw new Error("No Custom Tabs browser available");
    },
    openExternalUrl: async (url) => {
      openedExternal.push(url);
    },
  });

  assert.deepEqual(outcome, { kind: "opened_external" });
  assert.deepEqual(openedExternal, [
    "https://sso.example.com/api/v1/auth/oidc/login?client=mobile",
  ]);
});

test("createAuthProvidersProber aborts stale probes so slow responses never overwrite a newer server URL", async () => {
  const slowOld = makeDeferred<AuthProvidersDTO>();
  const fastNew = makeDeferred<AuthProvidersDTO>();
  const signals = new Map<string, AbortSignal>();

  const prober = createAuthProvidersProber({
    fetchProviders: (url, opts) => {
      signals.set(url, opts.signal);
      if (url === "https://old.example.com") return slowOld.promise;
      return fastNew.promise;
    },
  });

  const oldPromise = prober.probe("https://old.example.com");
  const newPromise = prober.probe("https://new.example.com");

  assert.equal(signals.get("https://old.example.com")?.aborted, true);
  assert.equal(signals.get("https://new.example.com")?.aborted, false);

  fastNew.resolve({ local: false, oidc: true, oidcLabel: "Корпоративный SSO" });
  slowOld.resolve({ local: true, oidc: false });

  assert.deepEqual(await newPromise, {
    kind: "ok",
    serverUrl: "https://new.example.com",
    providers: { local: false, oidc: true, oidcLabel: "Корпоративный SSO" },
  });
  assert.deepEqual(await oldPromise, { kind: "stale" });
});

test("createAuthProvidersProber reports network errors and ignores results after unmount or abort", async () => {
  let mounted = true;
  const deferred = makeDeferred<AuthProvidersDTO>();

  const prober = createAuthProvidersProber({
    fetchProviders: async (url) => {
      if (url === "https://offline.example.com") {
        throw new Error("Network request failed");
      }
      return deferred.promise;
    },
    isMounted: () => mounted,
  });

  const errRes = await prober.probe("https://offline.example.com");
  assert.equal(errRes.kind, "error");
  if (errRes.kind === "error") {
    assert.equal(errRes.serverUrl, "https://offline.example.com");
    assert.equal((errRes.error as Error).message, "Network request failed");
  }

  const pendingRes = prober.probe("https://unmount.example.com");
  mounted = false;
  prober.abort();
  deferred.resolve({ local: false, oidc: true });
  assert.deepEqual(await pendingRes, { kind: "stale" });
});
