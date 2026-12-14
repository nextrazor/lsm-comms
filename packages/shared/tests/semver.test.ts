import assert from "node:assert/strict";
import test from "node:test";
import { createLsmApi } from "../src/api-client.js";
import { compareSemver } from "../src/semver.js";

test("compareSemver compares major, minor, patch and pre-release tags accurately", () => {
  assert.equal(compareSemver("0.2.0", "0.1.0") > 0, true);
  assert.equal(compareSemver("0.1.0", "0.2.0") < 0, true);
  assert.equal(compareSemver("v1.2.3", "1.2.3"), 0);
  assert.equal(compareSemver("1.10.0", "1.2.9") > 0, true);
  assert.equal(compareSemver("1.0.0", "1.0.0-beta.1") > 0, true);
  assert.equal(compareSemver("1.0.0-beta.2", "1.0.0-beta.1") > 0, true);
  assert.equal(compareSemver("1.0.0-beta.1", "1.0.0-alpha.9") > 0, true);
});

test("api.checkClientUpdate builds expected query string and returns parsed response", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    return new Response(
      JSON.stringify({
        updateAvailable: true,
        mandatory: false,
        currentVersion: "0.1.0",
        currentBuild: 1,
        latest: null,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const api = createLsmApi(() => "https://comms.example.com");
    const res = await api.checkClientUpdate({
      platform: "desktop_mac_arm64",
      version: "0.1.0",
      build: 1,
      channel: "stable",
    });
    assert.equal(res.updateAvailable, true);
    assert.equal(res.mandatory, false);
    assert.equal(res.currentVersion, "0.1.0");
    assert.equal(
      calls[0],
      "https://comms.example.com/api/v1/updates/check?platform=desktop_mac_arm64&version=0.1.0&build=1&channel=stable",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
