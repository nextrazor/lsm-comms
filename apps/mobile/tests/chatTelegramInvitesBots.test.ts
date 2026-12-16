import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before } from "node:test";
import type { ChatBotDTO, ConversationInviteLinkDTO } from "@lsm/shared/client";
import {
  registerInAppInviteRoute,
  resolveInAppInviteCode,
  routeInAppLink,
} from "../src/lib/inAppLinks.ts";
import {
  botToEditorForm,
  buildBotEditorInput,
  canEditOrDeleteBot,
  canManageConversationBots,
  describeInviteJoinOutcome,
  EMPTY_BOT_FORM,
  findEnabledDmBot,
  getBotCardActionState,
  isBotPrivacyModeOn,
  isInviteLinkActionable,
  shouldFetchTelegramPrivilegedData,
} from "../src/lib/mobileChatTelegramHelpers.ts";

let hooks: ModuleHooks | null = null;
let deepLinks!: typeof import("../src/deep-links.ts");

function parseMockExpoUrl(rawUrl: string): {
  hostname: string | null;
  path: string | null;
  queryParams: Record<string, string>;
} {
  const u = new URL(rawUrl);
  const queryParams: Record<string, string> = {};
  for (const [k, v] of u.searchParams.entries()) queryParams[k] = v;
  const cleanPath = u.pathname.replace(/^\/+/, "");
  return { hostname: u.hostname || null, path: cleanPath || null, queryParams };
}

before(async () => {
  const parserSrc = parseMockExpoUrl.toString();
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-linking") return { url: "mock:tg-linking", shortCircuit: true };
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:tg-linking") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `${parserSrc}\nmodule.exports = { parse: parseMockExpoUrl };`,
        };
      }
      return nextLoad(url, context);
    },
  });
  deepLinks = await import("../src/deep-links.ts");
});

after(() => hooks?.deregister());

const T0 = Date.parse("2026-03-10T12:00:00.000Z");
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

const catalogBot = (over: Partial<ChatBotDTO> = {}): ChatBotDTO => ({
  id: "bot-1",
  userId: "u-bot",
  username: "custom_bot",
  displayName: "Помощник",
  description: "Отвечает на вопросы",
  avatarUrl: null,
  kind: "webhook",
  hasWebhook: true,
  webhookUrl: "https://hooks.example.test/bot",
  tokenPrefix: "lsm_",
  commands: [{ command: "/start", description: "Запустить" }],
  isPublic: true,
  isEnabled: true,
  createdById: "me",
  canManage: true,
  createdAt: iso(0),
  updatedAt: iso(0),
  ...over,
});

const inviteLink = (over: Partial<ConversationInviteLinkDTO> = {}): ConversationInviteLinkDTO => ({
  id: "l1",
  conversationId: "c1",
  code: "Ab3_xYz9",
  invitePath: "/group-invite/Ab3_xYz9",
  label: null,
  createdById: null,
  createdByName: null,
  requiresApproval: false,
  expiresAt: null,
  maxUses: null,
  useCount: 0,
  revokedAt: null,
  createdAt: iso(0),
  ...over,
});

test("bot DM slash commands skip disabled bots; built-in bots lock edit/delete", () => {
  const enabled = catalogBot();
  const disabled = catalogBot({ id: "bot-2", userId: "u-off", isEnabled: false });
  assert.equal(findEnabledDmBot([enabled, disabled], "u-bot")?.id, "bot-1");
  assert.equal(findEnabledDmBot([enabled, disabled], "u-off"), null, "disabled bot stays silent");
  assert.equal(findEnabledDmBot([enabled], "u-unknown"), null);

  assert.equal(canEditOrDeleteBot(catalogBot({ username: "custom_bot", canManage: true })), true);
  assert.equal(canEditOrDeleteBot(catalogBot({ username: "custom_bot", canManage: false })), false);
  assert.equal(
    canEditOrDeleteBot(catalogBot({ username: "helper_bot", canManage: true })),
    false,
    "@helper_bot never shows Edit/Rotate/Delete",
  );
  assert.equal(
    canEditOrDeleteBot(catalogBot({ username: "plushkin", canManage: true })),
    false,
    "@plushkin never shows Edit/Rotate/Delete",
  );
  assert.equal(
    canEditOrDeleteBot(catalogBot({ username: "custom_bot", kind: "builtin_ai", canManage: true })),
    false,
  );

  assert.deepEqual(getBotCardActionState(disabled, false), {
    isPaused: true,
    canEnable: true,
    canToggleAttachment: false,
    canEditOrDelete: true,
  });
  assert.deepEqual(getBotCardActionState(disabled, true), {
    isPaused: true,
    canEnable: true,
    canToggleAttachment: true,
    canEditOrDelete: true,
  });
  assert.deepEqual(getBotCardActionState({ ...disabled, canManage: false }, false), {
    isPaused: true,
    canEnable: false,
    canToggleAttachment: false,
    canEditOrDelete: false,
  });
});

test("bots are manageable in groups and channels, never in DMs; guests skip privileged fetches", () => {
  assert.equal(canManageConversationBots("group"), true);
  assert.equal(canManageConversationBots("channel"), true);
  assert.equal(canManageConversationBots("dm"), false);
  assert.equal(isBotPrivacyModeOn({ receiveAllMessages: false }), true);
  assert.equal(isBotPrivacyModeOn({ receiveAllMessages: true }), false);

  assert.equal(shouldFetchTelegramPrivilegedData(true), false, "guests skip bots & video chat API");
  assert.equal(shouldFetchTelegramPrivilegedData(false), true);
});

test("bot editor validates create input and builds the full payload", () => {
  const filled = {
    ...EMPTY_BOT_FORM,
    displayName: " Помощник ",
    username: "@Helper_Bot",
    description: "  ",
    webhookSecret: " s3cret ",
    commands: "/start - Запустить\nhelp: Помощь",
    isPublic: true,
  };
  assert.deepEqual(buildBotEditorInput(filled, "create"), {
    ok: true,
    input: {
      username: "helper_bot",
      displayName: "Помощник",
      description: null,
      webhookUrl: null,
      webhookSecret: "s3cret",
      commands: [
        { command: "/start", description: "Запустить" },
        { command: "/help", description: "Помощь" },
      ],
      isPublic: true,
    },
  });
  assert.equal(buildBotEditorInput({ ...filled, username: "1x" }, "create").ok, false);
  assert.deepEqual(buildBotEditorInput({ ...filled, webhookUrl: "http://10.0.0.5/h" }, "create"), {
    ok: false,
    error: "Адрес во внутренней сети недоступен для ботов",
  });
  assert.equal(buildBotEditorInput({ ...filled, commands: "текст" }, "create").ok, false);
});

test("bot editor edit mode round-trips the bot and keeps the stored webhook secret", () => {
  const form = botToEditorForm(catalogBot());
  assert.equal(form.commands, "/start — Запустить");
  assert.equal(form.webhookSecret, "", "secrets are never prefilled");
  const res = buildBotEditorInput({ ...form, username: "" }, "edit");
  assert.ok(res.ok, "username is fixed in edit mode");
  assert.equal("webhookSecret" in res.input, false, "empty secret keeps the stored one");
  assert.equal(res.input.description, "Отвечает на вопросы");
  assert.equal(res.input.webhookUrl, "https://hooks.example.test/bot");
});

test("invite link row actions hide for revoked, expired, and exhausted links", () => {
  assert.equal(isInviteLinkActionable(inviteLink(), T0), true);
  assert.equal(
    isInviteLinkActionable(inviteLink({ expiresAt: iso(3_600_000), maxUses: 5, useCount: 4 }), T0),
    true,
  );
  assert.equal(
    isInviteLinkActionable(inviteLink({ revokedAt: iso(-1000) }), T0),
    false,
    "revoked link hides Copy/Share/Revoke",
  );
  assert.equal(
    isInviteLinkActionable(inviteLink({ expiresAt: iso(-1) }), T0),
    false,
    "expired link hides Copy/Share/Revoke",
  );
  assert.equal(
    isInviteLinkActionable(inviteLink({ maxUses: 10, useCount: 10 }), T0),
    false,
    "exhausted link hides Copy/Share/Revoke",
  );
});

test("deep links: /join/:code and /group-invite/:code resolve group invite codes", () => {
  const host = "https://comms.example.test";
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl(`${host}/join/Ab3_xYz9`), "Ab3_xYz9");
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl(`${host}/join/Ab3_xYz9?ref=tg`), "Ab3_xYz9");
  assert.equal(
    deepLinks.extractGroupInviteCodeFromUrl(`${host}/group-invite/Qwerty12`),
    "Qwerty12",
  );
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl("lsmcomms://join/Ab3_xYz9"), "Ab3_xYz9");
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl(`${host}/join/short`), null);
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl(`${host}/m/standup`), null);
  assert.equal(deepLinks.extractGroupInviteCodeFromUrl(`${host}/chat-invite/tok-abc123`), null);

  assert.equal(
    deepLinks.extractChatInviteTokenFromUrl(`${host}/chat-invite/tok-abc123`),
    "tok-abc123",
    "guest chat-invite flow is unchanged",
  );
  assert.equal(deepLinks.extractChatInviteTokenFromUrl(`${host}/join/Ab3_xYz9`), null);
});

test("tapped /join links to our server, optional web origin or lsmcomms:// open in-app", () => {
  const api = "https://api.comms.example.test";
  const web = "https://comms.example.test";
  assert.equal(resolveInAppInviteCode(`${api}/join/Ab3_xYz9?ref=x`, api), "Ab3_xYz9");
  assert.equal(resolveInAppInviteCode(`${api}/group-invite/Qwerty12`, `${api}/`), "Qwerty12");
  assert.equal(resolveInAppInviteCode(`${web}/join/WebCode9`, api, web), "WebCode9");
  assert.equal(
    resolveInAppInviteCode(`${web}/group-invite/WebGrp12`, api, `${web}/app`),
    "WebGrp12",
  );
  assert.equal(resolveInAppInviteCode("lsmcomms://join/AppLink1", api), "AppLink1");
  assert.equal(resolveInAppInviteCode("lsmcomms://group-invite/AppGrp12", api), "AppGrp12");
  assert.equal(resolveInAppInviteCode("lsmcomms://m/standup", api), null);
  assert.equal(resolveInAppInviteCode("https://zoom.example/join/Ab3_xYz9", api, web), null);
  assert.equal(resolveInAppInviteCode(`${api}/m/standup`, api, web), null);
  assert.equal(resolveInAppInviteCode("not a url", api, web), null);

  const opened: string[] = [];
  assert.equal(routeInAppLink(`${api}/join/Ab3_xYz9`), false, "no route registered yet");
  const unregister = registerInAppInviteRoute({
    serverUrl: api,
    webBaseUrl: web,
    onInvite: (code) => opened.push(code),
  });
  assert.equal(routeInAppLink(`${api}/join/Ab3_xYz9`), true);
  assert.equal(routeInAppLink(`${web}/join/WebCode9`), true);
  assert.equal(routeInAppLink("lsmcomms://join/AppLink1"), true);
  assert.equal(routeInAppLink("https://example.org/page"), false, "external links pass through");
  unregister();
  assert.equal(routeInAppLink(`${api}/join/Zz9_abcd`), false);
  assert.deepEqual(opened, ["Ab3_xYz9", "WebCode9", "AppLink1"]);

  assert.equal(describeInviteJoinOutcome("joined"), "Вы вступили в чат");
  assert.match(describeInviteJoinOutcome("pending_approval"), /одобрения/);
});
