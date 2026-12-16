import assert from "node:assert/strict";
import test from "node:test";
import { mapDeepLinkToServerPath, resolveInAppDesktopLink } from "../src/deep-links.js";

test("mapDeepLinkToServerPath maps canonical lsmcomms:// deep links to server paths", () => {
  const origin = "https://comms.example.com";
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://m/weekly-sync", origin),
    "https://comms.example.com/m/weekly-sync",
  );
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://join/Ab3_xYz9", origin),
    "https://comms.example.com/join/Ab3_xYz9",
  );
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://openChat/conv-42?messageId=msg-9", origin),
    "https://comms.example.com/?openChat=conv-42&messageId=msg-9",
  );
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://openCall/call-7?conv=conv-5&callAction=accept", origin),
    "https://comms.example.com/?openCall=call-7&conv=conv-5&callAction=accept",
  );
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://openSection/mail", origin),
    "https://comms.example.com/?openSection=mail",
  );
  assert.equal(
    mapDeepLinkToServerPath("lsmcomms://oidc-callback?ticket=tkt-1", origin),
    "https://comms.example.com/oidc-callback?ticket=tkt-1",
  );
  assert.equal(mapDeepLinkToServerPath("https://other.example.org/page", origin), null);
});

test("resolveInAppDesktopLink resolves same-origin and lsmcomms:// links and blocks foreign origins", () => {
  const origin = "https://comms.example.com";
  assert.deepEqual(resolveInAppDesktopLink("https://comms.example.com/m/standup", origin), {
    kind: "meeting",
    slug: "standup",
  });
  assert.deepEqual(resolveInAppDesktopLink("lsmcomms://openChat/c-1", origin), {
    kind: "chat",
    conversationId: "c-1",
  });
  assert.equal(resolveInAppDesktopLink("https://external.example.org/m/standup", origin), null);
});
