import assert from "node:assert/strict";
import test from "node:test";
import { createLsmApi } from "../src/api-client.js";
import { DEVICE_PLATFORMS } from "../src/constants.js";
import {
  clientPresenceStateSchema,
  deleteDeviceTokenSchema,
  registerDeviceTokenSchema,
  updateDeviceTokenSchema,
} from "../src/notification-schemas.js";

test("DEVICE_PLATFORMS and notification schemas validate realtime/desktop/presence payloads", () => {
  assert.ok(DEVICE_PLATFORMS.includes("android_realtime"));
  assert.ok(DEVICE_PLATFORMS.includes("ios_realtime"));
  assert.ok(DEVICE_PLATFORMS.includes("desktop_electron"));

  const reg = registerDeviceTokenSchema.parse({
    platform: "android_realtime",
    token: "android-device-12345",
    deviceLabel: "Pixel 8 Pro",
    appVersion: "0.2.2",
    notifyCalls: true,
    notifyMessages: false,
    notifyMail: true,
    privacyHideContent: true,
  });
  assert.equal(reg.platform, "android_realtime");
  assert.equal(reg.privacyHideContent, true);

  assert.throws(() =>
    registerDeviceTokenSchema.parse({
      platform: "android_realtime",
      token: "short",
    }),
  );

  const patch = updateDeviceTokenSchema.parse({ notifyMail: false, privacyHideContent: true });
  assert.equal(patch.notifyMail, false);

  const del = deleteDeviceTokenSchema.parse({ token: "desktop-darwin-abc12345" });
  assert.equal(del.token, "desktop-darwin-abc12345");

  const presence = clientPresenceStateSchema.parse({
    focused: false,
    deviceToken: "android-device-12345",
    clientType: "mobile",
  });
  assert.equal(presence.focused, false);
  assert.equal(presence.clientType, "mobile");
  assert.equal(presence.activeConversationId, undefined);

  const pcViewing = clientPresenceStateSchema.parse({
    focused: true,
    deviceToken: "desktop-darwin-abc12345",
    clientType: "desktop",
    activeConversationId: " 11111111-1111-4111-8111-111111111111 ",
  });
  assert.equal(pcViewing.activeConversationId, "11111111-1111-4111-8111-111111111111");
});

test("createLsmApi device notification endpoints map to /api/v1/devices routes", async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url, method, body });
    if (url.endsWith("/api/v1/devices") && method === "GET") {
      return new Response(JSON.stringify({ devices: [] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        device: {
          id: "11111111-1111-4111-8111-111111111111",
          platform: "android_realtime",
          token: "android-device-12345",
          deviceLabel: "Pixel 8 Pro",
          appVersion: "0.2.2",
          notifyMessages: true,
          notifyCalls: true,
          notifyMail: false,
          privacyHideContent: false,
          createdAt: "2026-06-15T10:00:00.000Z",
          updatedAt: "2026-06-15T10:00:00.000Z",
          lastSuccessAt: null,
          lastErrorAt: null,
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const client = createLsmApi(() => "https://comms.example.test");
    const listed = await client.listDeviceTokens("tok");
    assert.deepEqual(listed.devices, []);

    const registered = await client.registerDeviceTokenWithResult("tok", {
      platform: "android_realtime",
      token: "android-device-12345",
      deviceLabel: "Pixel 8 Pro",
      notifyMail: false,
    });
    assert.equal(registered.device.platform, "android_realtime");

    const updated = await client.updateDeviceToken("tok", "11111111-1111-4111-8111-111111111111", {
      privacyHideContent: true,
    });
    assert.equal(updated.device.id, "11111111-1111-4111-8111-111111111111");

    assert.equal(calls[0]?.url, "https://comms.example.test/api/v1/devices");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[1]?.url, "https://comms.example.test/api/v1/devices/token");
    assert.equal(calls[1]?.method, "POST");
    assert.equal(
      calls[2]?.url,
      "https://comms.example.test/api/v1/devices/11111111-1111-4111-8111-111111111111",
    );
    assert.equal(calls[2]?.method, "PATCH");
  } finally {
    globalThis.fetch = origFetch;
  }
});
