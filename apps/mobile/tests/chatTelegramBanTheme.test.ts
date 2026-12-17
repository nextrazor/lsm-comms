import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before } from "node:test";
import {
  CHAT_QUICK_REACTIONS,
  CHAT_THEME_TOKENS,
  type ChatMessageDTO,
  getTopicPermissions,
} from "@lsm/shared/client";
import {
  buildRemoveMemberConfirm,
  buildTopicMenuActions,
  buildTopicQueryScope,
  computeReactionStripWidth,
  filterMessagesToTopic,
  getReactionButtonSize,
  isUnreadOutsideOpenTopic,
  nextNotifyUnreadCount,
  resolveBulkDeleteMode,
  resolveTopicBaseCanPost,
} from "../src/lib/mobileChatTelegramHelpers.ts";

let hooks: ModuleHooks | null = null;
let themeMod!: typeof import("../src/theme.ts");

before(async () => {
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-secure-store")
        return { url: "mock:secure-store", shortCircuit: true };
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:secure-store") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source:
            "module.exports = { getItemAsync: async () => null, setItemAsync: async () => {} };",
        };
      }
      return nextLoad(url, context);
    },
  });
  themeMod = await import("../src/theme.ts");
});

after(() => hooks?.deregister());

const T0 = Date.parse("2026-03-10T12:00:00.000Z");

function sampleMsg(
  over: Partial<ChatMessageDTO> & { id: string },
): Pick<ChatMessageDTO, "id" | "senderId" | "deletedAt" | "type" | "topicId" | "conversationId"> {
  return {
    conversationId: "c1",
    senderId: "u1",
    deletedAt: null,
    type: "text",
    topicId: null,
    ...over,
  };
}

test("bulk-delete: regular members delete only own messages, moderators batch-clean any", () => {
  const own1 = sampleMsg({ id: "m1", senderId: "me" });
  const own2 = sampleMsg({ id: "m2", senderId: "me" });
  const other = sampleMsg({ id: "m3", senderId: "other" });
  const deletedOwn = sampleMsg({ id: "m4", senderId: "me", deletedAt: "2026-03-10T12:01:00.000Z" });
  const systemOwn = sampleMsg({ id: "m5", senderId: "me", type: "system" });

  assert.equal(resolveBulkDeleteMode([own1, own2], "me", false), "own");
  assert.equal(resolveBulkDeleteMode([own1, other], "me", false), null);
  assert.equal(resolveBulkDeleteMode([own1, deletedOwn], "me", false), null);
  assert.equal(resolveBulkDeleteMode([own1, systemOwn], "me", false), null);
  assert.equal(resolveBulkDeleteMode([], "me", true), null);

  assert.equal(resolveBulkDeleteMode([own1, other], "me", true), "clean");
  assert.equal(resolveBulkDeleteMode([deletedOwn], "me", true), null);
});

test("muted or readonly member cannot create topics; moderator can close/reopen General", () => {
  const futureMute = new Date(T0 + 3_600_000).toISOString();
  const expiredMute = new Date(T0 - 60_000).toISOString();

  const mutedCanPost = resolveTopicBaseCanPost(
    { myRole: "member", myChatMutedUntil: futureMute },
    T0,
  );
  assert.equal(mutedCanPost, false);
  assert.equal(
    getTopicPermissions({ memberRole: "member", canPost: mutedCanPost }).canCreate,
    false,
  );

  const unmutedCanPost = resolveTopicBaseCanPost(
    { myRole: "member", myChatMutedUntil: expiredMute },
    T0,
  );
  assert.equal(unmutedCanPost, true);
  assert.equal(
    getTopicPermissions({ memberRole: "member", canPost: unmutedCanPost }).canCreate,
    true,
  );
  assert.equal(resolveTopicBaseCanPost({ myRole: "readonly", myChatMutedUntil: null }, T0), false);

  const modPerms = getTopicPermissions({ memberRole: "moderator", canPost: true });
  assert.deepEqual(buildTopicMenuActions({ isGeneral: true }, modPerms, true), [
    "mute",
    "edit",
    "close",
  ]);
  assert.deepEqual(buildTopicMenuActions({ isGeneral: false }, modPerms, true), [
    "mute",
    "edit",
    "pin",
    "close",
  ]);
});

test("mobile theme.ts matches every CHAT_THEME_TOKENS colour 1:1 in dark and light modes", () => {
  for (const mode of ["dark", "light"] as const) {
    const palette = themeMod.getThemePalette(mode);
    const shared = CHAT_THEME_TOKENS[mode];
    assert.equal(palette.chatBg, shared.chatBg, `${mode}.chatBg`);
    assert.equal(palette.incomingBubble, shared.bubbleIn, `${mode}.bubbleIn`);
    assert.equal(palette.incomingBubbleBorder, shared.bubbleInBorder, `${mode}.bubbleInBorder`);
    assert.equal(palette.outgoingBubble, shared.bubbleOut, `${mode}.bubbleOut`);
    assert.equal(palette.outgoingBubbleBorder, shared.bubbleOutBorder, `${mode}.bubbleOutBorder`);
    assert.equal(palette.outgoingText, shared.bubbleOutText, `${mode}.bubbleOutText`);
    assert.equal(palette.outgoingTextMuted, shared.bubbleOutMeta, `${mode}.bubbleOutMeta`);
    assert.equal(palette.accentFill, shared.accentFill, `${mode}.accentFill`);
    assert.equal(palette.liveFill, shared.liveFill, `${mode}.liveFill`);
    assert.equal(palette.danger, shared.danger, `${mode}.danger`);
    assert.equal(palette.botBadgeBg, shared.botBadgeBg, `${mode}.botBadgeBg`);
    assert.equal(palette.botBadgeText, shared.botBadgeText, `${mode}.botBadgeText`);
  }
});

test("320pt reaction strip adapts button size so 6 quick reactions + more never clip", () => {
  const slots = CHAT_QUICK_REACTIONS.length + 1;
  assert.equal(slots, 7);
  assert.equal(getReactionButtonSize(320), 34);
  assert.equal(getReactionButtonSize(359), 34);
  assert.equal(getReactionButtonSize(360), 40);
  assert.equal(getReactionButtonSize(390), 40);

  const width320 = computeReactionStripWidth(slots, getReactionButtonSize(320));
  assert.ok(width320 <= 320 - 28, `expected ${width320} <= 292 on 320pt screen`);
  const width390 = computeReactionStripWidth(slots, getReactionButtonSize(390));
  assert.ok(width390 <= 390 - 28, `expected ${width390} <= 362 on 390pt screen`);
});

test("topic-scoped pins and search narrow both API queries and client filtering", () => {
  const general = { id: "g", isGeneral: true };
  const dev = { id: "dev", isGeneral: false };
  assert.deepEqual(buildTopicQueryScope(false, dev), {});
  assert.deepEqual(buildTopicQueryScope(true, null), {});
  assert.deepEqual(buildTopicQueryScope(true, dev), { topicId: "dev" });

  const hits = [
    sampleMsg({ id: "m-null", topicId: null }),
    sampleMsg({ id: "m-gen", topicId: "g" }),
    sampleMsg({ id: "m-dev", topicId: "dev" }),
  ];
  assert.deepEqual(
    filterMessagesToTopic(hits, false, dev).map((m) => m.id),
    ["m-null", "m-gen", "m-dev"],
  );
  assert.deepEqual(
    filterMessagesToTopic(hits, true, general).map((m) => m.id),
    ["m-null", "m-gen"],
    "General includes untagged and General-tagged messages",
  );
  assert.deepEqual(
    filterMessagesToTopic(hits, true, dev).map((m) => m.id),
    ["m-dev"],
  );
});

test("forum unread sync never zeroes sidebar count when messages arrive in another topic", () => {
  assert.equal(nextNotifyUnreadCount(4, { isViewingNow: true, topicsEnabled: false }), 0);
  assert.equal(nextNotifyUnreadCount(4, { isViewingNow: true, topicsEnabled: true }), 4);
  assert.equal(nextNotifyUnreadCount(4, { isViewingNow: false, topicsEnabled: true }), 5);

  const topics = [
    { id: "g", isGeneral: true },
    { id: "dev", isGeneral: false },
  ];
  const openDev = { conversationId: "c1", topicId: "dev", topics };
  const openList = { conversationId: "c1", topicId: null, topics };

  assert.equal(
    isUnreadOutsideOpenTopic(
      sampleMsg({ id: "1", senderId: "other", topicId: "g" }),
      openDev,
      "me",
    ),
    true,
    "message in General while reading dev stays unread",
  );
  assert.equal(
    isUnreadOutsideOpenTopic(
      sampleMsg({ id: "2", senderId: "other", topicId: null }),
      openDev,
      "me",
    ),
    true,
    "untagged message lands in General while reading dev",
  );
  assert.equal(
    isUnreadOutsideOpenTopic(
      sampleMsg({ id: "3", senderId: "other", topicId: "dev" }),
      openDev,
      "me",
    ),
    false,
    "message in active topic is already read",
  );
  assert.equal(
    isUnreadOutsideOpenTopic(sampleMsg({ id: "4", senderId: "me", topicId: "g" }), openDev, "me"),
    false,
    "own message never increments unread",
  );
  assert.equal(
    isUnreadOutsideOpenTopic(
      sampleMsg({ id: "5", senderId: "other", topicId: "dev" }),
      openList,
      "me",
    ),
    true,
    "message while viewing Topics list increments unread",
  );
});

test("member removal confirm warns about invite-link ban until unbanned", () => {
  let removed = 0;
  const confirm = buildRemoveMemberConfirm("Иван", () => {
    removed += 1;
  });
  assert.match(confirm.message, /ссылке-приглашению/);
  assert.match(confirm.message, /разблокируют/);
  confirm.buttons[0]?.onPress?.();
  assert.equal(removed, 0);
  confirm.buttons[1]?.onPress?.();
  assert.equal(removed, 1);
});

function parseCssColor(raw: string, base: [number, number, number]): [number, number, number] {
  if (raw.startsWith("#")) {
    const h = raw.slice(1);
    return [
      Number.parseInt(h.slice(0, 2), 16),
      Number.parseInt(h.slice(2, 4), 16),
      Number.parseInt(h.slice(4, 6), 16),
    ];
  }
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(raw);
  assert.ok(m, `unsupported color format: ${raw}`);
  const a = m[4] !== undefined ? Number(m[4]) : 1;
  return [
    Math.round(Number(m[1]) * a + base[0] * (1 - a)),
    Math.round(Number(m[2]) * a + base[1] * (1 - a)),
    Math.round(Number(m[3]) * a + base[2] * (1 - a)),
  ];
}

function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const lum = (rgb: [number, number, number]) => {
    const ch = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test("mobile calendar event pills meet WCAG AA contrast (>= 4.5:1) in light and dark modes", () => {
  const white: [number, number, number] = [255, 255, 255];
  for (const mode of ["light", "dark"] as const) {
    const c = themeMod.getThemePalette(mode);
    const surface = parseCssColor(c.surface, white);
    const pairs: Array<[string, string, string]> = [
      ["organizer", c.infoText, c.infoSurface],
      ["participant", c.successText, c.successSurface],
      ["modified", c.warningText, c.warningSurface],
      ["outlook", c.cyanText, c.cyanSurface],
      ["selected-lsm", "#ffffff", c.accentFill],
      ["selected-outlook", "#ffffff", c.cyanFill],
    ];
    for (const [label, fgRaw, bgRaw] of pairs) {
      const bg = parseCssColor(bgRaw, surface);
      const fg = parseCssColor(fgRaw, bg);
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${mode} calendar ${label} contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`);
    }
  }
});
