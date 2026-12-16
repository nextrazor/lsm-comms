import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomSchemeUrl,
  buildWebPathForAppLink,
  isParsedAppLink,
  parseAppLink,
} from "../src/deep-links.js";

test("parseAppLink parses meeting, invite, chat, call, and section links across https and lsmcomms://", () => {
  assert.deepEqual(parseAppLink("https://comms.example.com/m/weekly-sync"), {
    kind: "meeting",
    slug: "weekly-sync",
  });
  assert.deepEqual(parseAppLink("lsmcomms://m/weekly-sync"), {
    kind: "meeting",
    slug: "weekly-sync",
  });
  assert.deepEqual(parseAppLink("https://comms.example.com/join/Ab3_xYz9"), {
    kind: "group_invite",
    code: "Ab3_xYz9",
  });
  assert.deepEqual(parseAppLink("lsmcomms://group-invite/Ab3_xYz9"), {
    kind: "group_invite",
    code: "Ab3_xYz9",
  });
  assert.deepEqual(parseAppLink("https://comms.example.com/chat-invite/tok_123"), {
    kind: "chat_invite",
    token: "tok_123",
  });
  assert.deepEqual(parseAppLink("https://comms.example.com/?openChat=conv-42&messageId=msg-7"), {
    kind: "chat",
    conversationId: "conv-42",
    messageId: "msg-7",
  });
  assert.deepEqual(parseAppLink("lsmcomms://openChat/conv-42?messageId=msg-7"), {
    kind: "chat",
    conversationId: "conv-42",
    messageId: "msg-7",
  });
  assert.deepEqual(parseAppLink("lsmcomms://openCall/call-9?conv=conv-5&callAction=accept"), {
    kind: "call",
    callId: "call-9",
    conversationId: "conv-5",
    action: "accept",
  });
  assert.deepEqual(parseAppLink("lsmcomms://openSection/mail"), {
    kind: "section",
    section: "mail",
  });
  assert.equal(parseAppLink("https://comms.example.com/"), null);
  assert.equal(parseAppLink("https://comms.example.com/?openSection=unknown"), null);
});

test("parseAppLink enforces allowedOrigins for http(s) while always accepting lsmcomms://", () => {
  const allowed = ["https://comms.example.com"];
  assert.deepEqual(parseAppLink("https://comms.example.com/m/standup", allowed), {
    kind: "meeting",
    slug: "standup",
  });
  assert.equal(parseAppLink("https://evil.example.org/m/standup", allowed), null);
  assert.deepEqual(parseAppLink("lsmcomms://m/standup", allowed), {
    kind: "meeting",
    slug: "standup",
  });
});

test("buildCustomSchemeUrl and buildWebPathForAppLink round-trip cleanly", () => {
  const cases = [
    { kind: "meeting" as const, slug: "demo-room" },
    { kind: "group_invite" as const, code: "Ab3_xYz9" },
    { kind: "chat_invite" as const, token: "ext-tok-1" },
    { kind: "chat" as const, conversationId: "conv-1", messageId: "msg-2" },
    {
      kind: "call" as const,
      callId: "call-7",
      conversationId: "conv-3",
      action: "decline" as const,
    },
    { kind: "section" as const, section: "mail" as const },
  ];
  for (const c of cases) {
    assert.equal(isParsedAppLink(c), true);
    const schemeUrl = buildCustomSchemeUrl(c);
    assert.ok(schemeUrl.startsWith("lsmcomms://"));
    assert.deepEqual(parseAppLink(schemeUrl), c);
    const webPath = buildWebPathForAppLink(c);
    assert.deepEqual(parseAppLink(`https://comms.example.com${webPath}`), c);
  }
  assert.equal(isParsedAppLink({ kind: "section", section: "invalid" }), false);
  assert.equal(isParsedAppLink(null), false);
});
