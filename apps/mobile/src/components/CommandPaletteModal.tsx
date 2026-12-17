import Ionicons from "@expo/vector-icons/Ionicons";
import { formatRelativeTimeRu, formatSmartConversationTime } from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { mobileApi } from "../api";
import { formatMobilePreview } from "../chatUtils";
import { getAvatarColor, getInitials, RADII, type ThemePalette, useAppTheme } from "../theme";
import type {
  ConversationSummaryDTO,
  GlobalSearchMessageDTO,
  MeetingSummary,
  PublicUser,
} from "../types";
import {
  BadgePill,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  hapticLight,
  type IoniconName,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";
import type { MobileNavSection } from "./shell/MobileBottomNav";

export interface CommandPaletteModalProps {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  conversations?: ConversationSummaryDTO[];
  users?: PublicUser[];
  meetings?: MeetingSummary[];
  activeNav?: MobileNavSection | "admin";
  activeConversationId?: string | null;
  isAdmin?: boolean;
  isExternalUser?: boolean;
  initialQuery?: string;
  onSelectConversation?: (conversationId: string) => void;
  onSelectContact?: (user: PublicUser) => void;
  onSelectMeeting?: (meeting: MeetingSummary) => void;
  onJumpToMessage: (conversationId: string, messageId: string) => void;
  onSelectNav?: (nav: MobileNavSection | "admin") => void;
  onNewDm?: () => void;
  onNewGroup?: () => void;
  onNewChannel?: () => void;
  onOpenPlushkin?: () => void;
  onInstantMeeting?: () => void;
  onAiMeeting?: () => void;
  onScheduleMeeting?: () => void;
  onComposeMail?: () => void;
  onToggleTheme?: () => void;
  onOpenSettings?: () => void;
}

type IconTone = "accent" | "success" | "violet" | "warning" | "cyan" | "neutral";
type NavTarget = MobileNavSection | "admin";
type PubKey = "onNewDm" | "onToggleTheme" | "onOpenSettings";
type EmpA = "onNewGroup" | "onNewChannel" | "onOpenPlushkin" | "onInstantMeeting";
type EmpB = "onAiMeeting" | "onScheduleMeeting" | "onComposeMail";
type ActionKey = PubKey | EmpA | EmpB;
type SearchState = { rows: GlobalSearchMessageDTO[]; busy: boolean; err: string | null };
type BI = [string, "accent" | "success" | "violet" | "warning"];
interface LocalItem {
  id: string;
  t: string;
  s?: string;
  k: string;
  b?: BI;
  tile?: [string, string, IoniconName | null];
  av?: [string, string | null | undefined, boolean?];
  fn: () => void;
}
type FlatRow =
  | { kind: "hdr"; id: string; t: string; n?: number }
  | { kind: "stat"; id: string; t: string; busy?: boolean; err?: string }
  | { kind: "msg"; id: string; msg: GlobalSearchMessageDTO }
  | { kind: "loc"; id: string; item: LocalItem };

const PUB_ACTS = new Set<ActionKey>(["onNewDm", "onToggleTheme", "onOpenSettings"]);
const IDLE: SearchState = { rows: [], busy: false, err: null };
const MEET_ST: Record<string, string> = { active: "Идёт сейчас", ringing: "Вызов" };
const MB: Record<string, BI> = { active: ["Идёт", "success"], ringing: ["Вызов", "warning"] };
const RB: Record<string, BI> = { ai_agent: ["AI", "violet"], guest: ["Внешний", "warning"] };
const MIC: Record<string, IoniconName> = { group: "people-outline", meeting: "videocam-outline" };
const hdr = (id: string, t: string, n?: number): FlatRow => ({ kind: "hdr", id, t, n });
const errStr = (e: unknown) => (e instanceof Error ? e.message : "Ошибка поиска сообщений");
const stat = (t: string, busy?: boolean, err?: string): FlatRow => ({
  kind: "stat",
  id: "msg-stat",
  t,
  busy,
  err,
});
const cntB = (n: number, ar?: boolean): BI | undefined =>
  n > 0 ? [n > 99 ? "99+" : `${n}`, "accent"] : ar ? ["Архив", "accent"] : undefined;

function chatIc(c: ConversationSummaryDTO): IoniconName | null {
  if (c.type === "dm") return null;
  if (c.type === "channel") return c.isBroadcast ? "megaphone" : "chatbubbles";
  return c.type === "group" ? "people" : "videocam";
}
const NAV_SPECS: ReadonlyArray<[NavTarget, string, string, IoniconName, string]> = [
  ["chats", "Чаты", "Диалоги, группы и каналы", "chatbubbles-outline", "chats сообщения"],
  ["contacts", "Контакты", "Адресная книга", "people-outline", "contacts люди"],
  ["meetings", "Встречи", "Видеоконференции", "videocam-outline", "meetings вкс"],
  ["calendar", "Календарь", "Расписание и Exchange", "calendar-outline", "calendar"],
  ["mail", "Почта", "Почта Exchange", "mail-outline", "mail письма"],
  ["whiteboards", "Доски", "Совместные доски", "easel-outline", "whiteboard miro доски"],
  ["admin", "Администрирование", "Пользователи и ИИ", "shield-checkmark-outline", "admin"],
];
const ACTION_SPECS: ReadonlyArray<[ActionKey, string, string, IoniconName, IconTone, string]> = [
  ["onNewDm", "Новый личный чат", "Диалог 1-на-1", "create-outline", "accent", "dm"],
  ["onNewGroup", "Новая группа", "Групповой чат", "people-outline", "success", "group"],
  ["onNewChannel", "Новый канал", "Канал чата", "megaphone-outline", "accent", "channel"],
  ["onOpenPlushkin", "Чат с Плюшкиным", "ИИ-ассистент", "sparkles-outline", "accent", "ai"],
  ["onInstantMeeting", "Мгновенная встреча", "Видеокомната", "videocam-outline", "violet", "вкс"],
  ["onAiMeeting", "Создать с ИИ", "Подобрать слот", "sparkles", "accent", "ai meeting"],
  ["onScheduleMeeting", "Запланировать встречу", "Дата", "calendar-outline", "warning", "cal"],
  ["onComposeMail", "Написать письмо", "Почта Exchange", "mail-outline", "cyan", "mail"],
  ["onToggleTheme", "Сменить тему", "", "sunny-outline", "warning", "theme dark light"],
  ["onOpenSettings", "Настройки", "Профиль и сервер", "settings-outline", "neutral", "settings"],
];

function scoreMatch(q: string, i: LocalItem): number {
  const low = q.toLowerCase();
  const lbl = i.t.toLowerCase();
  const s = i.s?.toLowerCase() ?? "";
  if (lbl === low) return 120;
  if (lbl.startsWith(low)) return 95;
  if (lbl.includes(low)) return 75;
  if (i.k.toLowerCase().includes(low)) return 55;
  if (s.includes(low)) return 35;
  const h = `${lbl} ${s} ${i.k.toLowerCase()}`;
  const tk = low.split(/\s+/).filter(Boolean);
  return tk.length > 1 && tk.every((t) => h.includes(t)) ? 30 : 0;
}

function convKind(c: ConversationSummaryDTO): string {
  if (c.type === "channel") return c.isBroadcast ? "Канал" : "Открытый канал";
  if (c.type === "group") return `Группа · ${c.memberCount} уч.`;
  return c.type === "meeting" ? "Чат встречи" : c.peerUser?.email || "Личный чат";
}

function buildRows(
  p: CommandPaletteModalProps,
  q: string,
  isL: boolean,
  tog: () => void,
  run: (fn: () => void) => void,
  srv: SearchState | null,
  c: ThemePalette,
): FlatRow[] {
  const rows: FlatRow[] = [];
  if (srv) {
    rows.push(hdr("hdr-messages", "Сообщения", srv.busy ? undefined : srv.rows.length));
    if (srv.busy) rows.push(stat("Поиск сообщений...", true));
    else if (srv.err || !srv.rows.length)
      rows.push(stat(srv.err ?? "Сообщений не найдено", false, srv.err ?? undefined));
    else for (const msg of srv.rows) rows.push({ kind: "msg", id: `msg-${msg.id}`, msg });
  }
  let budget = q ? 20 : 99;
  const push = (id: string, t: string, lim: number, raw: LocalItem[]) => {
    const list = q
      ? raw
          .filter((i) => scoreMatch(q, i) > 0)
          .sort((a, b) => scoreMatch(q, b) - scoreMatch(q, a))
          .slice(0, budget)
      : raw.slice(0, lim);
    if (!list.length) return;
    if (q) budget -= list.length;
    rows.push(hdr(`hdr-${id}`, t, list.length));
    for (const item of list) rows.push({ kind: "loc", id: item.id, item });
  };
  const tones: Record<IconTone, [string, string]> = {
    accent: [c.primary, c.primarySurface],
    success: [c.successText, c.successSurface],
    violet: [c.violetText, c.violetSurface],
    warning: [c.warningText, c.warningSurface],
    cyan: [c.cyanText, c.cyanSurface],
    neutral: [c.textSecondary, c.tintStrong],
  };
  const isExt = Boolean(p.isExternalUser);
  const acts: LocalItem[] = [];
  for (const [k, t, sub, ic0, tone, kw] of ACTION_SPECS) {
    const fn = k === "onToggleTheme" ? (p.onToggleTheme ?? tog) : p[k];
    if (!fn || (isExt && !PUB_ACTS.has(k))) continue;
    const isT = k === "onToggleTheme";
    acts.push({
      id: `act-${k.slice(2).toLowerCase()}`,
      t,
      s: isT ? (isL ? "Тёмная тема" : "Светлая тема") : sub,
      k: kw,
      tile: [...tones[tone], isT ? (isL ? "moon-outline" : "sunny-outline") : ic0],
      fn: () => run(fn),
    });
  }
  push("actions", "Быстрые действия", 10, acts);
  const chats: LocalItem[] = [];
  for (const cv of p.onSelectConversation ? (p.conversations ?? []) : []) {
    if (cv.isArchived && !q) continue;
    const pu = cv.peerUser;
    const av: LocalItem["av"] = pu ? [pu.displayName || cv.title, pu.avatarUrl] : undefined;
    chats.push({
      id: `chat-${cv.id}`,
      t: cv.title,
      s: [convKind(cv), cv.lastMessage?.content].filter(Boolean).join(" · "),
      k: `${cv.type} ${pu?.email ?? ""} ${cv.lastMessage?.content ?? ""} чат`,
      b: cntB(cv.unreadCount, cv.isArchived),
      av,
      tile: av ? undefined : ["#fff", getAvatarColor(cv.title), chatIc(cv)],
      fn: () => run(() => p.onSelectConversation?.(cv.id)),
    });
  }
  push("chats", "Чаты", 5, chats);
  const contacts: LocalItem[] = (p.onSelectContact ? (p.users ?? []) : []).map((u) => ({
    id: `contact-${u.id}`,
    t: u.displayName,
    s: [u.email, u.tags.map((t) => `#${t}`).join(" ")].filter(Boolean).join(" · "),
    k: `${u.email ?? ""} ${u.role} ${u.tags.join(" ")} контакт`,
    b: RB[u.role],
    av: [u.displayName, u.avatarUrl, u.role === "ai_agent"],
    fn: () => run(() => p.onSelectContact?.(u)),
  }));
  push("contacts", "Контакты", 4, contacts);
  const meets: LocalItem[] = [];
  for (const m of p.onSelectMeeting ? (p.meetings ?? []) : []) {
    if (m.status === "ended" && !q) continue;
    const st =
      MEET_ST[m.status] ??
      (m.scheduledAt ? formatSmartConversationTime(m.scheduledAt) : "Быстрая встреча");
    meets.push({
      id: `meeting-${m.id}`,
      t: m.title,
      s: [st, m.organizerName].filter(Boolean).join(" · "),
      k: `${m.inviteSlug} ${m.organizerName ?? ""} ${m.description ?? ""} встреча`,
      b: MB[m.status],
      tile: [...tones.accent, "videocam-outline"],
      fn: () => run(() => p.onSelectMeeting?.(m)),
    });
  }
  push("meetings", "Встречи", 4, meets);
  const navs: LocalItem[] = [];
  for (const [tab, t, s, ic, k] of p.onSelectNav ? NAV_SPECS : []) {
    if ((tab === "admin" && !p.isAdmin) || (tab !== "chats" && tab !== "admin" && isExt)) continue;
    navs.push({
      id: `nav-${tab}`,
      t: `Раздел: ${t}`,
      s,
      k,
      b: p.activeNav === tab ? ["Открыто", "accent"] : undefined,
      tile: [...tones.neutral, ic],
      fn: () => run(() => p.onSelectNav?.(tab)),
    });
  }
  push("navigation", "Перейти в раздел", 6, navs);
  return rows;
}

function renderRow(
  item: FlatRow,
  serverUrl: string,
  colors: ThemePalette,
  s: ReturnType<typeof useStyles>,
  onJump: (cid: string, mid: string) => void,
) {
  if (item.kind === "hdr")
    return (
      <View style={[s.rowBetween, s.secHdr]}>
        <Text style={s.secHdrTxt}>{item.t}</Text>
        {item.n !== undefined ? <Text style={s.dim11}>{item.n}</Text> : null}
      </View>
    );
  if (item.kind === "stat")
    return item.err ? (
      <ErrorBanner message={item.err} />
    ) : (
      <View style={[s.rowCenter, s.statusRow]}>
        {item.busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <Text style={s.statusTxt}>{item.t}</Text>
      </View>
    );
  if (item.kind === "msg") {
    const { msg } = item;
    const atts = msg.attachments ?? [];
    const time = formatRelativeTimeRu(msg.createdAt) || formatSmartConversationTime(msg.createdAt);
    const prev = formatMobilePreview(msg.type, msg.content, msg.deletedAt);
    const mIc = MIC[msg.conversationType] ?? "chatbubble-outline";
    return (
      <TouchableOpacity
        activeOpacity={0.75}
        testID={`command-palette-msg-${msg.id}`}
        onPress={() => onJump(msg.conversationId, msg.id)}
        style={[s.msgCard, s.msgBg]}
      >
        <View style={s.rowBetween}>
          <View style={[s.rowCenter, s.msgConvWrap]}>
            {msg.conversationType === "channel" ? (
              <Text style={s.hashGlyph}>#</Text>
            ) : (
              <Ionicons name={mIc} size={14} color={colors.accent} />
            )}
            <Text style={s.msgConvTitle} numberOfLines={1}>
              {msg.conversationTitle}
            </Text>
          </View>
          <Text style={s.dim11}>{time}</Text>
        </View>
        <Text style={s.msgPreview} numberOfLines={2}>
          <Text style={s.msgSender}>{msg.senderName}: </Text>
          {prev}
        </Text>
        {atts.length ? (
          <View style={s.attRow}>
            {atts.map((a) => (
              <View key={a.id} style={[s.rowCenter, s.attChip, s.accentBg]}>
                <Ionicons name="attach-outline" size={11} color={colors.accent} />
                <Text style={s.attTxt} numberOfLines={1}>
                  {a.fileName}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </TouchableOpacity>
    );
  }
  const { item: loc } = item;
  const [fg, bg, ic] = loc.tile ?? [colors.textSecondary, colors.tintStrong, null];
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      testID={`command-palette-item-${loc.id}`}
      onPress={loc.fn}
      style={[s.rowCenter, s.localRow]}
    >
      {loc.av ? (
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={loc.av[0]}
          avatarUrl={loc.av[1]}
          isAi={loc.av[2]}
          size={30}
          fontSize={11}
        />
      ) : (
        <View style={[s.tile, s.center, { backgroundColor: bg }]}>
          {ic ? (
            <Ionicons name={ic} size={15} color={fg} />
          ) : (
            <Text style={s.avatarTxt}>{getInitials(loc.t)}</Text>
          )}
        </View>
      )}
      <View style={s.localText}>
        <Text style={s.localTitle} numberOfLines={1}>
          {loc.t}
        </Text>
        {loc.s ? (
          <Text style={s.localSub} numberOfLines={1}>
            {loc.s}
          </Text>
        ) : null}
      </View>
      {loc.b ? <BadgePill label={loc.b[0]} tone={loc.b[1]} /> : null}
    </TouchableOpacity>
  );
}

/** Command palette + debounced global message search modal (⌘K mobile equivalent). */
export function CommandPaletteModal(props: CommandPaletteModalProps) {
  const { visible, onClose, serverUrl, token, activeConversationId, initialQuery = "" } = props;
  const { colors, resolvedMode, toggleTheme } = useAppTheme();
  const s = useStyles();
  const { height: winHeight } = useWindowDimensions();

  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState({ att: false, cur: false });
  const [search, setSearch] = useState<SearchState>(IDLE);

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setFilters({ att: false, cur: false });
    } else if (initialQuery) setQuery(initialQuery);
  }, [visible, initialQuery]);

  const trimmed = query.trim();
  const normQ = useMemo(() => trimmed.replace(/^[>/]+/, "").trim(), [trimmed]);
  const serverActive = Boolean(trimmed || filters.att);

  useEffect(() => {
    if (!visible || !serverActive) {
      setSearch(IDLE);
      return;
    }
    const ctrl = new AbortController();
    setSearch((prev) => ({ ...prev, busy: true, err: null }));
    const t = setTimeout(() => {
      const conversationId = filters.cur && activeConversationId ? activeConversationId : undefined;
      void mobileApi
        .searchGlobalMessages(serverUrl, token, {
          q: trimmed || undefined,
          conversationId,
          hasAttachment: filters.att || undefined,
          limit: 30,
          signal: ctrl.signal,
        })
        .then(
          (r) => !ctrl.signal.aborted && setSearch({ rows: r.messages, busy: false, err: null }),
          (e: unknown) =>
            !ctrl.signal.aborted && setSearch({ rows: [], busy: false, err: errStr(e) }),
        );
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [visible, serverActive, trimmed, filters, activeConversationId, serverUrl, token]);

  const run = useCallback(
    (fn: () => void) => {
      hapticLight();
      onClose();
      fn();
    },
    [onClose],
  );
  const isL = resolvedMode === "light";
  const srv = serverActive ? search : null;
  const flatRows = useMemo(
    () => (visible ? buildRows(props, normQ, isL, toggleTheme, run, srv, colors) : []),
    [visible, props, normQ, isL, toggleTheme, run, srv, colors],
  );
  const chip = (k: "att" | "cur", ic: IoniconName, lbl: string) => {
    const on = filters[k];
    const tid =
      k === "att" ? "command-palette-attachments-filter" : "command-palette-current-chat-filter";
    return (
      <TouchableOpacity
        activeOpacity={0.75}
        testID={tid}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        onPress={() => {
          hapticLight();
          setFilters((f) => ({ ...f, [k]: !f[k] }));
        }}
        style={[s.rowCenter, s.chip, on ? s.chipOn : s.chipOff]}
      >
        <Ionicons name={ic} size={13} color={on ? "#ffffff" : colors.textMuted} />
        <Text style={[s.chipTxt, on && s.chipTxtOn]}>{lbl}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Поиск и команды"
      maxHeight="90%"
      testID="command-palette-modal"
      contentStyle={{ paddingHorizontal: 0, paddingVertical: 0 }}
      headerLeft={<Ionicons name="search-outline" size={18} color={colors.accent} />}
    >
      <View style={s.topBox}>
        <SearchBar
          testID="command-palette-input"
          value={query}
          onChangeText={setQuery}
          placeholder="Команда, чат, контакт или текст..."
          autoFocus
        />
        <View style={s.filterRow}>
          {chip("att", "attach-outline", "Только с вложениями")}
          {activeConversationId ? chip("cur", "chatbubble-outline", "Только в текущем чате") : null}
        </View>
      </View>
      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={flatRows}
        keyExtractor={(r) => r.id}
        style={{ maxHeight: Math.max(280, Math.round(winHeight * 0.56)) }}
        contentContainerStyle={s.listContent}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <EmptyState
            compact
            icon="search-outline"
            title="Ничего не найдено"
            description="Попробуйте изменить запрос или сбросить фильтры"
          />
        }
        renderItem={({ item }) =>
          renderRow(item, serverUrl, colors, s, (cid, mid) =>
            run(() => props.onJumpToMessage(cid, mid)),
          )
        }
      />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  rowCenter: { flexDirection: "row", alignItems: "center" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  center: { alignItems: "center", justifyContent: "center" },
  topBox: { padding: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1 },
  chipOff: { backgroundColor: colors.tint, borderColor: colors.border },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: "600", color: colors.textMuted },
  chipTxtOn: { color: "#ffffff" },
  listContent: { paddingHorizontal: 10, paddingTop: 6, paddingBottom: 16, gap: 3 },
  secHdr: { paddingHorizontal: 6, paddingTop: 10, paddingBottom: 3, gap: 8 },
  secHdrTxt: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", color: colors.textDim },
  dim11: { fontSize: 11, color: colors.textDim },
  statusRow: { justifyContent: "center", gap: 8, paddingVertical: 14 },
  statusTxt: { fontSize: 13, color: colors.textDim },
  localRow: { gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: RADII.lg },
  tile: { width: 30, height: 30, borderRadius: RADII.md },
  avatarTxt: { color: "#fff", fontSize: 11, fontWeight: "700" },
  localText: { flex: 1, minWidth: 0 },
  localTitle: { fontSize: 14, fontWeight: "600", color: colors.text },
  localSub: { fontSize: 12, color: colors.textDim, marginTop: 1 },
  msgCard: { gap: 4, padding: 10, borderRadius: RADII.lg, borderWidth: 1, marginBottom: 4 },
  msgBg: { borderColor: colors.border, backgroundColor: colors.surfaceSubtle },
  msgConvWrap: { gap: 5, flex: 1, minWidth: 0 },
  hashGlyph: { fontSize: 14, fontWeight: "700", lineHeight: 16, color: colors.accent },
  msgConvTitle: { fontSize: 12, fontWeight: "700", color: colors.textSecondary, flexShrink: 1 },
  msgPreview: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  msgSender: { fontWeight: "700", color: colors.text },
  attRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 2 },
  attChip: { gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99, maxWidth: "75%" },
  accentBg: { backgroundColor: colors.accentSoft },
  attTxt: { fontSize: 11, fontWeight: "600", color: colors.accent },
}));
