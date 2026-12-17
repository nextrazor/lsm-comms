import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHAT_THEME_TOKENS,
  type ChatMessageDTO,
  canEditTopic,
  canShowMessageAction,
  clampSwipeReplyOffset,
  classifyTouchAxis,
  computeMessageGrouping,
  exceedsLongPressSlop,
  formatBotCountLabel,
  formatPollVoteTotal,
  getAutomatedSenderBadge,
  getBubbleStackPosition,
  getTopicPermissions,
  isPlushkinAiMessage,
  MESSAGE_ACTION_LABELS,
  MESSAGE_ACTION_ORDER,
  type MessageActionContext,
  shouldBeginSwipeBack,
  shouldCommitSwipeBack,
  shouldCommitSwipeReply,
} from "@lsm/shared/client";
import {
  computeContextMenuLeft,
  shouldSwallowContextClickCapture,
} from "../src/components/ui/ContextMenuSurface";
import { botAvatarStyle } from "../src/lib/botAvatarTint";
import { botPrivacyHint, formatTopicPreview } from "../src/lib/chatTelegramCopy";
import {
  formatCompactConversationTooltip,
  shouldCollapseChatListForTopics,
  shouldSuppressNativeContextMenu,
} from "../src/lib/chatTelegramHelpers";

const INDEX_CSS = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
/** Body of the first CSS rule whose selector list ends exactly with `selector {`. */
const cssRule = (selector: string): string => {
  const start = INDEX_CSS.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `missing CSS rule ${selector}`);
  return INDEX_CSS.slice(start, INDEX_CSS.indexOf("}", start));
};

const BASE_TS = Date.parse("2026-12-16T10:00:00.000Z");

function msg(overrides: Partial<ChatMessageDTO> & { offsetSec?: number } = {}): ChatMessageDTO {
  const { offsetSec = 0, ...rest } = overrides;
  return {
    id: `m-${Math.random().toString(36).slice(2)}`,
    conversationId: "c1",
    senderId: "u1",
    senderName: "Анна",
    senderRole: "employee",
    type: "text",
    content: "Привет",
    replyToId: null,
    createdAt: new Date(BASE_TS + offsetSec * 1000).toISOString(),
    ...rest,
  } as ChatMessageDTO;
}

const ctx = (over: Partial<MessageActionContext> = {}): MessageActionContext => ({
  currentUserId: "me",
  canPost: true,
  canModerate: false,
  isEmployee: true,
  conversationType: "group",
  commentsEnabled: false,
  ...over,
});

test("computeMessageGrouping stacks same-sender messages within 3 minutes", () => {
  const rows = computeMessageGrouping([
    msg({ offsetSec: 0 }),
    msg({ offsetSec: 30 }),
    msg({ offsetSec: 150 }),
    msg({ offsetSec: 400 }),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.isFirstInGroup, r.isLastInGroup, r.isGroupedWithPrev]),
    [
      [true, false, false],
      [false, false, true],
      [false, true, true],
      [true, true, false],
    ],
  );
});

test("computeMessageGrouping breaks groups on sender change, service rows and bot/human switch", () => {
  const rows = computeMessageGrouping([
    msg({ senderId: "u1" }),
    msg({ senderId: "u2", senderName: "Борис", offsetSec: 5 }),
    msg({ type: "system", senderId: "u2", offsetSec: 6 }),
    msg({ senderId: "u2", senderName: "Борис", offsetSec: 7 }),
    msg({ senderId: "u2", senderName: "Борис", senderRole: "ai_agent", offsetSec: 8 }),
  ]);
  assert.deepEqual(
    rows.map((r) => r.isGroupedWithPrev),
    [false, false, false, false, false],
  );
  assert.equal(computeMessageGrouping([]).length, 0);
});

test("getBubbleStackPosition maps neighbours to single/first/mid/last", () => {
  assert.equal(getBubbleStackPosition(false, false), "single");
  assert.equal(getBubbleStackPosition(false, true), "first");
  assert.equal(getBubbleStackPosition(true, true), "mid");
  assert.equal(getBubbleStackPosition(true, false), "last");
});

test("clampSwipeReplyOffset only drags left, rubber-bands past commit and caps at max", () => {
  assert.equal(clampSwipeReplyOffset(40), 0);
  assert.equal(clampSwipeReplyOffset(Number.NaN), 0);
  assert.equal(clampSwipeReplyOffset(-30), -30);
  assert.equal(clampSwipeReplyOffset(-56), -56);
  assert.equal(clampSwipeReplyOffset(-76), -63);
  assert.equal(clampSwipeReplyOffset(-400), -72);
  assert.equal(clampSwipeReplyOffset(-400, 60), -60);
});

test("shouldCommitSwipeReply requires pulling past the threshold", () => {
  assert.equal(shouldCommitSwipeReply(-55), false);
  assert.equal(shouldCommitSwipeReply(-56), true);
  assert.equal(shouldCommitSwipeReply(-20, 16), true);
  assert.equal(shouldCommitSwipeReply(Number.NaN), false);
});

test("classifyTouchAxis locks horizontal only when clearly dominant", () => {
  assert.equal(classifyTouchAxis(4, 3), "pending");
  assert.equal(classifyTouchAxis(-20, 5), "horizontal");
  assert.equal(classifyTouchAxis(14, 12), "vertical");
  assert.equal(classifyTouchAxis(2, 30), "vertical");
});

test("exceedsLongPressSlop cancels long-press after ~8px of movement", () => {
  assert.equal(exceedsLongPressSlop(5, 5), false);
  assert.equal(exceedsLongPressSlop(0, 9), true);
  assert.equal(exceedsLongPressSlop(3, 3, 4), true);
});

test("shouldBeginSwipeBack only from the left edge on phone viewports", () => {
  assert.equal(shouldBeginSwipeBack(10, 390), true);
  assert.equal(shouldBeginSwipeBack(28, 390), true);
  assert.equal(shouldBeginSwipeBack(29, 390), false);
  assert.equal(shouldBeginSwipeBack(10, 1024), false);
  assert.equal(shouldBeginSwipeBack(-1, 390), false);
});

test("shouldCommitSwipeBack delegates distance/velocity rules to the shared threshold", () => {
  assert.equal(shouldCommitSwipeBack(120, 10, 400, 390), true);
  assert.equal(shouldCommitSwipeBack(50, 0, 60, 390), true);
  assert.equal(shouldCommitSwipeBack(50, 0, 400, 390), false);
  assert.equal(shouldCommitSwipeBack(120, 140, 300, 390), false);
  assert.equal(shouldCommitSwipeBack(-120, 0, 100, 390), false);
});

test("canShowMessageAction gates edit/delete by ownership and moderation", () => {
  const own = msg({ senderId: "me" });
  const other = msg({ senderId: "u2" });
  assert.equal(canShowMessageAction("edit", own, ctx()), true);
  assert.equal(canShowMessageAction("edit", other, ctx()), false);
  assert.equal(canShowMessageAction("edit", own, ctx({ canPost: false })), false);
  assert.equal(canShowMessageAction("edit", msg({ senderId: "me", type: "poll" }), ctx()), false);
  assert.equal(canShowMessageAction("delete", other, ctx()), false);
  assert.equal(canShowMessageAction("delete", other, ctx({ canModerate: true })), true);
  assert.equal(canShowMessageAction("select", other, ctx({ canModerate: true })), true);
});

test("canShowMessageAction (shared SSOT) lets every employee multi-select, not guests", () => {
  const other = msg({ senderId: "u2" });
  assert.equal(canShowMessageAction("select", other, ctx()), true);
  assert.equal(canShowMessageAction("select", other, ctx({ isEmployee: false })), false);
  assert.equal(canShowMessageAction("select", other, ctx({ currentUserId: undefined })), false);
  assert.equal(canShowMessageAction("forward", other, ctx({ isEmployee: false })), false);
  assert.equal(canShowMessageAction("pin", other, ctx({ isThread: true })), false);
  assert.equal(canShowMessageAction("pin", other, ctx()), true);
});

test("canShowMessageAction hides everything for deleted/service messages and copy for empty text", () => {
  const deleted = msg({ deletedAt: "2026-12-16T10:05:00.000Z" });
  for (const action of ["reply", "copy", "forward", "pin", "react", "delete"] as const) {
    assert.equal(canShowMessageAction(action, deleted, ctx({ canModerate: true })), false);
  }
  assert.equal(canShowMessageAction("reply", msg({ type: "call_log" }), ctx()), false);
  assert.equal(canShowMessageAction("copy", msg({ content: "   " }), ctx()), false);
  assert.equal(canShowMessageAction("copy", msg({ type: "sticker", content: "{}" }), ctx()), false);
  assert.equal(canShowMessageAction("forward", msg(), ctx({ currentUserId: undefined })), false);
  assert.equal(canShowMessageAction("react", msg(), ctx({ isEmployee: false })), false);
});

test("canShowMessageAction offers discussion only on channel posts with comments", () => {
  const post = msg();
  assert.equal(canShowMessageAction("discuss", post, ctx()), false);
  assert.equal(
    canShowMessageAction(
      "discuss",
      post,
      ctx({ conversationType: "channel", commentsEnabled: true }),
    ),
    true,
  );
  assert.equal(
    canShowMessageAction("discuss", msg({ commentCount: 3 }), ctx({ conversationType: "channel" })),
    true,
  );
  assert.equal(
    canShowMessageAction(
      "discuss",
      msg({ threadRootId: "root" }),
      ctx({ conversationType: "channel", commentsEnabled: true }),
    ),
    false,
  );
});

test("getAutomatedSenderBadge distinguishes Plushkin AI from Bot API senders", () => {
  assert.equal(getAutomatedSenderBadge(msg()), null);
  assert.equal(getAutomatedSenderBadge(msg({ senderRole: "ai_agent" })), "бот");
  assert.equal(getAutomatedSenderBadge(msg({ type: "ai_summary" })), "AI");
  assert.equal(
    getAutomatedSenderBadge(
      msg({ senderRole: "ai_agent", aiMeta: {} as ChatMessageDTO["aiMeta"] }),
    ),
    "AI",
  );
});

test("isPlushkinAiMessage flags only Plushkin output, never Bot API bots", () => {
  assert.equal(
    isPlushkinAiMessage(msg({ senderRole: "ai_agent", senderName: "helper_bot" })),
    false,
  );
  assert.equal(isPlushkinAiMessage(msg({ type: "ai_summary" })), true);
  assert.equal(
    isPlushkinAiMessage(msg({ senderRole: "ai_agent", aiMeta: {} as ChatMessageDTO["aiMeta"] })),
    true,
  );
  assert.equal(isPlushkinAiMessage(msg()), false);
});

test("formatBotCountLabel pluralises in Russian", () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22, 112].map(formatBotCountLabel), [
    "1 бот",
    "2 бота",
    "5 ботов",
    "11 ботов",
    "21 бот",
    "22 бота",
    "112 ботов",
  ]);
});

test("formatPollVoteTotal replaces 'Всего голосов: N' with Russian plurals", () => {
  assert.deepEqual([0, 1, 2, 5, 21, 104].map(formatPollVoteTotal), [
    "Нет голосов",
    "1 голос",
    "2 голоса",
    "5 голосов",
    "21 голос",
    "104 голоса",
  ]);
});

test("topic authors may edit their own topic; pin/close/delete stay with moderators/admins", () => {
  const member = getTopicPermissions({ memberRole: "member", canPost: true });
  const moderator = getTopicPermissions({ memberRole: "moderator", canPost: true });
  const own = { createdById: "me", isGeneral: false };
  const foreign = { createdById: "u2", isGeneral: false };
  const general = { createdById: null, isGeneral: true };
  assert.equal(canEditTopic(own, member, "me"), true);
  assert.equal(canEditTopic(foreign, member, "me"), false);
  assert.equal(canEditTopic(general, member, "me"), false);
  assert.equal(canEditTopic(foreign, moderator, "me"), true);
  assert.equal(canEditTopic(own, getTopicPermissions({ canPost: false }), "me"), false);
  assert.deepEqual([member.canModerate, member.canManage], [false, false]);
  assert.deepEqual([moderator.canModerate, moderator.canManage], [true, false]);
  assert.equal(getTopicPermissions({ userRole: "admin", canPost: true }).canManage, true);
});

test("formatTopicPreview drops the sender prefix for system/call-log rows", () => {
  const last = (type: ChatMessageDTO["type"], content: string) => ({
    id: "m1",
    senderName: "LSM.Comms",
    content,
    type,
    createdAt: "2026-12-16T10:00:00.000Z",
  });
  assert.equal(formatTopicPreview(null), "Сообщений пока нет");
  assert.equal(formatTopicPreview(last("system", "Тема создана")), "Тема создана");
  assert.equal(
    formatTopicPreview({ ...last("text", "Привет"), senderName: "Анна" }),
    "Анна: Привет",
  );
});

test("bot privacy switch polarity: ON = only /commands and @mentions (Mobile parity)", () => {
  assert.equal(botPrivacyHint(true), "Видит только /команды и @упоминания");
  assert.equal(botPrivacyHint(false), "Получает все сообщения чата");
});

test("botAvatarStyle is deterministic per bot and case-insensitive", () => {
  assert.deepEqual(botAvatarStyle("Weather_bot"), botAvatarStyle("weather_bot"));
  const fills = new Set(
    ["weather_bot", "jira_bot", "deploy_bot", "ci_bot", "hr_bot"].map(
      (u) => botAvatarStyle(u).backgroundImage,
    ),
  );
  assert.ok(fills.size > 1, "different bots must not share one identical avatar fill");
  assert.equal(botAvatarStyle("ci_bot").color, "#ffffff");
});

function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const toLum = (hex: string) => {
    const clean = hex.replace(/^#/, "");
    const channels = [0, 2, 4].map((i) => {
      const s = Number.parseInt(clean.slice(i, i + 2), 16) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  };
  const l1 = toLum(fgHex);
  const l2 = toLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const CSS_TOKEN_MAP: ReadonlyArray<readonly [keyof typeof CHAT_THEME_TOKENS.dark, string]> = [
  ["chatBg", "--lsm-chat-bg"],
  ["bubbleIn", "--lsm-bubble-in"],
  ["bubbleInBorder", "--lsm-bubble-in-border"],
  ["bubbleOut", "--lsm-bubble-out"],
  ["bubbleOutBorder", "--lsm-bubble-out-border"],
  ["bubbleOutText", "--lsm-bubble-out-text"],
  ["bubbleOutMeta", "--lsm-bubble-out-meta"],
  ["accentFill", "--lsm-accent-fill"],
  ["liveFill", "--lsm-live-fill"],
  ["danger", "--lsm-danger"],
  ["botBadgeBg", "--lsm-bot-badge-bg"],
  ["botBadgeText", "--lsm-bot-badge-text"],
];

test("index.css mirrors all CHAT_THEME_TOKENS 1:1 for dark and light themes", () => {
  const lightStart = INDEX_CSS.indexOf('html[data-theme="light"] {');
  const darkRoot = INDEX_CSS.slice(0, lightStart);
  const lightRoot = INDEX_CSS.slice(lightStart, INDEX_CSS.indexOf("}", lightStart));
  for (const [key, cssVar] of CSS_TOKEN_MAP) {
    assert.ok(
      darkRoot.includes(`${cssVar}: ${CHAT_THEME_TOKENS.dark[key]};`),
      `dark theme missing ${cssVar}: ${CHAT_THEME_TOKENS.dark[key]}`,
    );
    assert.ok(
      lightRoot.includes(`${cssVar}: ${CHAT_THEME_TOKENS.light[key]};`),
      `light theme missing ${cssVar}: ${CHAT_THEME_TOKENS.light[key]}`,
    );
  }
  assert.ok(INDEX_CSS.includes("--color-danger: var(--lsm-danger);"));
  assert.match(
    cssRule(".lsm-context-menu-item-danger > span:first-child"),
    /color: var\(--lsm-danger\);/,
  );
  assert.match(
    cssRule(".lsm-msg-menu-touch .lsm-context-menu-item > span:first-child"),
    /order: 2;/,
  );
});

test("light danger token (#dc2626) meets WCAG AA (>= 4.5:1) on light surfaces", () => {
  const danger = CHAT_THEME_TOKENS.light.danger;
  assert.equal(danger, "#dc2626");
  for (const surface of ["#ffffff", "#f8fafc", "#ecfdf5"]) {
    const ratio = wcagContrastRatio(danger, surface);
    assert.ok(ratio >= 4.5, `expected ${danger} on ${surface} >= 4.5, got ${ratio.toFixed(2)}`);
  }
});

test("MESSAGE_ACTION_ORDER and MESSAGE_ACTION_LABELS define canonical Telegram menu order", () => {
  assert.deepEqual(
    [...MESSAGE_ACTION_ORDER],
    ["reply", "edit", "pin", "copy", "forward", "discuss", "select", "delete"],
  );
  for (const action of MESSAGE_ACTION_ORDER) {
    assert.ok(MESSAGE_ACTION_LABELS[action].trim().length > 0, `missing label for ${action}`);
  }
  assert.equal(MESSAGE_ACTION_LABELS.unpin, "Открепить");
  assert.equal(MESSAGE_ACTION_LABELS.copySelected, "Копировать выделенное");
});

test("shouldSuppressNativeContextMenu blocks Android double-menu for 650ms after long-press", () => {
  assert.equal(shouldSuppressNativeContextMenu(0, 1000), false);
  assert.equal(shouldSuppressNativeContextMenu(1000, 1000), true);
  assert.equal(shouldSuppressNativeContextMenu(1000, 1649), true);
  assert.equal(shouldSuppressNativeContextMenu(1000, 1650), false);
  assert.equal(shouldSuppressNativeContextMenu(1000, 999), false);
  assert.equal(shouldSwallowContextClickCapture(false, 20), false);
  assert.equal(shouldSwallowContextClickCapture(true, 120), true);
  assert.equal(shouldSwallowContextClickCapture(true, 350), false);
});

test("index.css bubble/menu regressions: no tail sliver, inner 3-line clamp, idle-free blur", () => {
  assert.doesNotMatch(INDEX_CSS, /lsm-bubble-(?:last|single)\)?\s*\)?::after/);
  assert.doesNotMatch(INDEX_CSS, /content-visibility:\s*auto/);
  assert.doesNotMatch(cssRule(".lsm-context-menu-preview"), /line-clamp/);
  const clamp = cssRule(".lsm-context-menu-preview-text");
  assert.match(clamp, /-webkit-line-clamp: 3;/);
  assert.match(clamp, /padding-block: 0;/);
  assert.match(cssRule(".lsm-message-row"), /touch-action: pan-y;/);
  assert.doesNotMatch(cssRule(".lsm-hover-actions"), /backdrop-filter/);
  assert.match(cssRule(".group:focus-within .lsm-hover-actions"), /backdrop-filter: blur\(12px\)/);
  assert.match(cssRule(".lsm-context-menu-touch .lsm-context-menu-reaction"), /height: 2\.5rem;/);
});

function compositeRgbaOverHex(rgba: string, bgHex: string): string {
  const m = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/.exec(rgba);
  assert.ok(m, `expected rgba(...) value, got ${rgba}`);
  const fg = [Number(m[1]), Number(m[2]), Number(m[3])];
  const alpha = Number(m[4]);
  const clean = bgHex.replace(/^#/, "");
  const bg = [0, 2, 4].map((i) => Number.parseInt(clean.slice(i, i + 2), 16));
  const mixed = fg.map((v, i) => Math.round(v * alpha + bg[i]! * (1 - alpha)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

test("active outgoing reaction pill tokens meet WCAG AA contrast (>= 4.5:1) in dark and light themes", () => {
  const lightStart = INDEX_CSS.indexOf('html[data-theme="light"] {');
  const darkRoot = INDEX_CSS.slice(0, lightStart);
  const lightRoot = INDEX_CSS.slice(lightStart, INDEX_CSS.indexOf("}", lightStart));
  const readVar = (block: string, name: string) => {
    const m = new RegExp(`${name}:\\s*([^;]+);`).exec(block);
    assert.ok(m?.[1], `missing CSS variable ${name}`);
    return m[1].trim();
  };

  const darkBg = readVar(darkRoot, "--lsm-reaction-active-out-bg");
  const darkBorder = readVar(darkRoot, "--lsm-reaction-active-out-border");
  const darkFg = readVar(darkRoot, "--lsm-reaction-active-out-fg");
  const lightBg = readVar(lightRoot, "--lsm-reaction-active-out-bg");
  const lightBorder = readVar(lightRoot, "--lsm-reaction-active-out-border");
  const lightFg = readVar(lightRoot, "--lsm-reaction-active-out-fg");

  assert.equal(darkBg, "rgba(255, 255, 255, 0.22)");
  assert.equal(darkBorder, "rgba(255, 255, 255, 0.45)");
  assert.equal(darkFg, "#ffffff");
  assert.equal(lightBg, "rgba(29, 78, 216, 0.16)");
  assert.equal(lightBorder, "rgba(29, 78, 216, 0.45)");
  assert.equal(lightFg, "#1d4ed8");

  const darkDirect = wcagContrastRatio(darkFg, CHAT_THEME_TOKENS.dark.bubbleOut);
  const darkBlended = wcagContrastRatio(
    darkFg,
    compositeRgbaOverHex(darkBg, CHAT_THEME_TOKENS.dark.bubbleOut),
  );
  const lightDirect = wcagContrastRatio(lightFg, CHAT_THEME_TOKENS.light.bubbleOut);
  assert.ok(darkDirect >= 7, `expected dark direct >= 7:1, got ${darkDirect.toFixed(2)}`);
  assert.ok(darkBlended >= 4.5, `expected dark blended >= 4.5:1, got ${darkBlended.toFixed(2)}`);
  assert.ok(lightDirect >= 4.5, `expected light direct >= 4.5:1, got ${lightDirect.toFixed(2)}`);
  assert.match(cssRule(".lsm-reaction-active-out"), /color: var\(--lsm-reaction-active-out-fg\);/);
});

test("MessageRow and PollCard avoid unremapped light-shade opacity text classes", () => {
  const messageRowSrc = readFileSync(
    new URL("../src/components/chat/MessageRow.tsx", import.meta.url),
    "utf8",
  );
  const pollCardSrc = readFileSync(
    new URL("../src/components/chat/PollCard.tsx", import.meta.url),
    "utf8",
  );
  for (const [label, src] of [
    ["MessageRow.tsx", messageRowSrc],
    ["PollCard.tsx", pollCardSrc],
  ] as const) {
    assert.doesNotMatch(
      src,
      /\btext-[a-z]+-(?:200|300)\/\d+\b/,
      `${label} must not use unremapped light-shade opacity classes (use explicit light/dark pair)`,
    );
    assert.doesNotMatch(
      src,
      /\btext-amber-500\b/,
      `${label} must use text-amber-700 dark:text-amber-300/400 instead of low-contrast text-amber-500`,
    );
  }
});

test("computeContextMenuLeft centers narrow touch menus horizontally and preserves pointer left", () => {
  assert.equal(computeContextMenuLeft(12, 308, 390, true), 41);
  assert.equal(computeContextMenuLeft(12, 380, 390, true), 8);
  assert.equal(computeContextMenuLeft(220, 308, 800, true), 220);
  assert.equal(computeContextMenuLeft(12, 248, 390, false), 12);
});

test("shouldCollapseChatListForTopics collapses only desktop chats with an open forum topics pane", () => {
  const forumGroup = { type: "group" as const, topicsEnabled: true };
  assert.equal(
    shouldCollapseChatListForTopics({
      isDesktopViewport: true,
      effectiveNav: "chats",
      activeConversation: forumGroup,
      topicsPaneOpen: true,
      expandedOverride: false,
    }),
    true,
  );
  assert.equal(
    shouldCollapseChatListForTopics({
      isDesktopViewport: true,
      effectiveNav: "chats",
      activeConversation: forumGroup,
      topicsPaneOpen: false,
      expandedOverride: false,
    }),
    false,
  );
  assert.equal(
    shouldCollapseChatListForTopics({
      isDesktopViewport: true,
      effectiveNav: "chats",
      activeConversation: forumGroup,
      topicsPaneOpen: true,
      expandedOverride: true,
    }),
    false,
  );
  assert.equal(
    shouldCollapseChatListForTopics({
      isDesktopViewport: false,
      effectiveNav: "chats",
      activeConversation: forumGroup,
      topicsPaneOpen: true,
      expandedOverride: false,
    }),
    false,
  );
  assert.equal(
    shouldCollapseChatListForTopics({
      isDesktopViewport: true,
      effectiveNav: "meetings",
      activeConversation: forumGroup,
      topicsPaneOpen: true,
      expandedOverride: false,
    }),
    false,
  );
  for (const conv of [
    null,
    undefined,
    { type: "dm" as const, topicsEnabled: false },
    { type: "dm" as const, topicsEnabled: true },
    { type: "group" as const, topicsEnabled: false },
    { type: "channel" as const, topicsEnabled: true },
  ]) {
    assert.equal(
      shouldCollapseChatListForTopics({
        isDesktopViewport: true,
        effectiveNav: "chats",
        activeConversation: conv,
        topicsPaneOpen: true,
        expandedOverride: false,
      }),
      false,
    );
  }
});

test("formatCompactConversationTooltip summarises unread, live video and muted state", () => {
  assert.equal(formatCompactConversationTooltip({ title: "Форум команды" }), "Форум команды");
  assert.equal(
    formatCompactConversationTooltip({
      title: "Форум команды",
      unreadCount: 3,
      liveVideoParticipants: 2,
      muted: true,
    }),
    "Форум команды · Непрочитанных: 3 · Видеочат в эфире · Без звука",
  );
  assert.equal(
    formatCompactConversationTooltip({
      title: "Личный чат",
      unreadCount: 0,
      markedUnread: true,
    }),
    "Личный чат · Непрочитанное",
  );
});
