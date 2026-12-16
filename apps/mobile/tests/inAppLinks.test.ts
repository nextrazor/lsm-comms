import assert from "node:assert/strict";
import test from "node:test";
import {
  registerInAppInviteRoute,
  resolveInAppLink,
  routeInAppLink,
} from "../src/lib/inAppLinks.js";

test("mobile inAppLinks routes meetings, chats, calls, sections, and invites in-app and ignores foreign origins", () => {
  const api = "https://comms.example.com";
  assert.deepEqual(resolveInAppLink("https://comms.example.com/m/standup", api), {
    kind: "meeting",
    slug: "standup",
  });
  assert.deepEqual(resolveInAppLink("lsmcomms://openChat/conv-1", api), {
    kind: "chat",
    conversationId: "conv-1",
  });
  assert.equal(resolveInAppLink("https://other.example.org/m/standup", api), null);

  const invites: string[] = [];
  const urls: string[] = [];
  const unregister = registerInAppInviteRoute({
    serverUrl: api,
    onInvite: (code) => invites.push(code),
    onUrl: (raw) => urls.push(raw),
  });
  try {
    assert.equal(routeInAppLink("https://comms.example.com/join/Ab3_xYz9"), true);
    assert.equal(routeInAppLink("https://comms.example.com/m/standup"), true);
    assert.equal(routeInAppLink("lsmcomms://openSection/mail"), true);
    assert.equal(routeInAppLink("https://other.example.org/m/standup"), false);
    assert.deepEqual(invites, ["Ab3_xYz9"]);
    assert.deepEqual(urls, ["https://comms.example.com/m/standup", "lsmcomms://openSection/mail"]);
  } finally {
    unregister();
  }
});
