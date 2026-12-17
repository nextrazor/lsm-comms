import { Ionicons } from "@expo/vector-icons";
import {
  buildInviteShareUrl,
  type ConversationInviteLinkDTO,
  type ConversationJoinRequestDTO,
  type ConversationSummaryDTO,
  formatGroupPrivacyLabel,
  formatInviteLinkMeta,
  INVITE_EXPIRY_PRESETS,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, Share, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { isInviteLinkActionable } from "../../lib/mobileChatTelegramHelpers";
import { bindMobileSocketEvents, type MobileSocket } from "../../socket";
import { useAppTheme } from "../../theme";
import {
  Btn,
  ChipGroup,
  copyText,
  createThemedStyles,
  FormField,
  SectionHeader,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

/** Prompts for destructive/structural confirmation before enabling or disabling group Forum Topics. */
export function confirmTopicsToggle(next: boolean, onConfirm: () => void) {
  Alert.alert(
    next ? "Включить темы?" : "Выключить темы?",
    next
      ? "Сообщения будут группироваться по темам; прежняя история сохранится в «Общий чат»."
      : "Список тем скроется, а сообщения останутся в общем потоке группы.",
    [
      { text: "Отмена", style: "cancel" },
      {
        text: next ? "Включить" : "Выключить",
        style: next ? "default" : "destructive",
        onPress: onConfirm,
      },
    ],
  );
}

interface MobileInviteLinksSectionProps {
  serverUrl: string;
  token: string;
  socket?: MobileSocket | null;
  conversation: ConversationSummaryDTO;
  canManage: boolean;
  hideAccessControls?: boolean;
  onUpdatedConversation: (conv: ConversationSummaryDTO) => void;
  onMembersChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

const EXPIRY_OPTIONS = INVITE_EXPIRY_PRESETS.map((p) => ({
  id: p.hours === null ? "never" : String(p.hours),
  label: p.label,
  hours: p.hours,
}));
const USES_OPTIONS = [
  { id: "inf", label: "Без лимита", uses: null },
  { id: "10", label: "10", uses: 10 },
  { id: "100", label: "100", uses: 100 },
  { id: "custom", label: "Свой", uses: null },
] as const;

/** Group settings in Info: Private/Public, Forum Topics, invite links and pending join requests. */
export function MobileInviteLinksSection(p: MobileInviteLinksSectionProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { conversation } = p;
  const [links, setLinks] = useState<ConversationInviteLinkDTO[]>([]);
  const [requests, setRequests] = useState<ConversationJoinRequestDTO[]>([]);
  const [label, setLabel] = useState("");
  const [expiry, setExpiry] = useState<string>("never");
  const [uses, setUses] = useState<(typeof USES_OPTIONS)[number]["id"]>("inf");
  const [customUses, setCustomUses] = useState("");
  const [needsApproval, setNeedsApproval] = useState(false);
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (e: unknown, fallback: string) => p.onError(e instanceof Error ? e.message : fallback),
    [p],
  );

  const reload = useCallback(async () => {
    if (!p.canManage) return;
    try {
      const [l, r] = await Promise.all([
        mobileApi.listInviteLinks(p.serverUrl, p.token, conversation.id),
        mobileApi.listJoinRequests(p.serverUrl, p.token, conversation.id),
      ]);
      setLinks(l.links);
      setRequests(r.requests.filter((x) => x.status === "pending"));
    } catch (e) {
      fail(e, "Не удалось загрузить приглашения");
    }
  }, [conversation.id, fail, p.canManage, p.serverUrl, p.token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const sock = p.socket;
    if (!sock || !p.canManage) return;
    return bindMobileSocketEvents(sock, {
      "conversation:join_request": (ev) => {
        if (ev.conversationId === conversation.id) void reload();
      },
    });
  }, [conversation.id, p.canManage, p.socket, reload]);

  const patchConversation = async (patch: { isPublic?: boolean; topicsEnabled?: boolean }) => {
    try {
      const res = await mobileApi.updateConversation(p.serverUrl, p.token, conversation.id, patch);
      p.onUpdatedConversation(res.conversation);
    } catch (e) {
      fail(e, "Не удалось сохранить настройки");
    }
  };

  const confirmToggleTopics = (next: boolean) => {
    confirmTopicsToggle(next, () => void patchConversation({ topicsEnabled: next }));
  };

  const createLink = async () => {
    let maxUses: number | null = USES_OPTIONS.find((o) => o.id === uses)?.uses ?? null;
    if (uses === "custom") {
      const trimmed = customUses.trim();
      if (trimmed) {
        const parsed = Number.parseInt(trimmed, 10);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
          p.onError("Лимит вступлений — целое число от 1 до 10000");
          return;
        }
        maxUses = parsed;
      }
    }
    setBusy(true);
    try {
      const res = await mobileApi.createInviteLink(p.serverUrl, p.token, conversation.id, {
        label: label.trim() || null,
        requiresApproval: needsApproval,
        expiresInHours: EXPIRY_OPTIONS.find((o) => o.id === expiry)?.hours ?? null,
        maxUses,
      });
      setLinks((prev) => [res.link, ...prev]);
      setLabel("");
      setCustomUses("");
    } catch (e) {
      fail(e, "Не удалось создать ссылку");
    } finally {
      setBusy(false);
    }
  };

  const revoke = (link: ConversationInviteLinkDTO) =>
    Alert.alert("Отозвать ссылку?", "По ней больше нельзя будет вступить.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Отозвать",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .revokeInviteLink(p.serverUrl, p.token, conversation.id, link.id)
            .then(() =>
              setLinks((prev) =>
                prev.map((l) =>
                  l.id === link.id ? { ...l, revokedAt: new Date().toISOString() } : l,
                ),
              ),
            )
            .catch((e) => fail(e, "Не удалось отозвать ссылку"));
        },
      },
    ]);

  const resolve = async (req: ConversationJoinRequestDTO, decision: "approve" | "reject") => {
    try {
      await mobileApi.resolveJoinRequest(p.serverUrl, p.token, conversation.id, req.id, decision);
      setRequests((prev) => prev.filter((r) => r.id !== req.id));
      if (decision === "approve") await p.onMembersChanged();
    } catch (e) {
      fail(e, "Не удалось обработать заявку");
    }
  };

  const shareUrl = (link: ConversationInviteLinkDTO) =>
    buildInviteShareUrl(p.serverUrl, link.code, link.invitePath);

  if (conversation.type !== "group" && conversation.type !== "channel") return null;
  const isGroup = conversation.type === "group";
  const now = Date.now();
  const privacyLabel = formatGroupPrivacyLabel(conversation.type, Boolean(conversation.isPublic));

  return (
    <View style={s.root}>
      {p.canManage ? (
        <>
          {!p.hideAccessControls ? (
            <>
              <SectionHeader title="Доступ и режимы" />
              <SegmentedTabs<"private" | "public">
                value={conversation.isPublic ? "public" : "private"}
                onChange={(next) => {
                  const nextPublic = next === "public";
                  if (nextPublic !== Boolean(conversation.isPublic)) {
                    void patchConversation({ isPublic: nextPublic });
                  }
                }}
                options={[
                  {
                    id: "private",
                    label: formatGroupPrivacyLabel(conversation.type, false),
                    icon: "lock-closed-outline",
                  },
                  {
                    id: "public",
                    label: formatGroupPrivacyLabel(conversation.type, true),
                    icon: "globe-outline",
                  },
                ]}
              />
              <Text style={s.linkMeta}>
                {conversation.isPublic
                  ? "Находится в каталоге, вступить может любой сотрудник"
                  : "Вступление только по приглашению"}
              </Text>
              {isGroup ? (
                <SwitchRow
                  icon="albums-outline"
                  label="Темы (форум)"
                  subtitle="Разделяет группу на темы, как в Telegram"
                  value={Boolean(conversation.topicsEnabled)}
                  onValueChange={confirmToggleTopics}
                />
              ) : null}
            </>
          ) : null}

          <SectionHeader title="Ссылки-приглашения" />
          <View style={s.creator}>
            <FormField
              label="Название (необязательно)"
              placeholder="Например, Для партнёров"
              value={label}
              onChangeText={setLabel}
              maxLength={80}
            />
            <Text style={s.cap}>Срок действия</Text>
            <ChipGroup options={EXPIRY_OPTIONS} value={expiry} onChange={setExpiry} />
            <Text style={s.cap}>Лимит вступлений</Text>
            <ChipGroup options={USES_OPTIONS} value={uses} onChange={setUses} />
            {uses === "custom" ? (
              <FormField
                placeholder="Количество вступлений (1–10000)"
                value={customUses}
                onChangeText={(v) => setCustomUses(v.replace(/[^0-9]/g, ""))}
                keyboardType="number-pad"
                maxLength={5}
              />
            ) : null}
            <SwitchRow
              label="Одобрять заявки"
              subtitle="Администратор подтверждает каждого"
              value={needsApproval}
              onValueChange={setNeedsApproval}
            />
            <Btn
              label="Создать ссылку"
              icon="link-outline"
              loading={busy}
              fullWidth
              onPress={() => void createLink()}
            />
          </View>

          {links.map((link) => {
            const url = shareUrl(link);
            const inactive = !isInviteLinkActionable(link, now);
            return (
              <View key={link.id} style={[s.linkCard, inactive && s.linkInactive]}>
                {link.label ? (
                  <Text style={s.linkLabel} numberOfLines={1}>
                    {link.label}
                  </Text>
                ) : null}
                <Text style={s.linkUrl} numberOfLines={1} selectable>
                  {url}
                </Text>
                <Text style={s.linkMeta}>{formatInviteLinkMeta(link, now)}</Text>
                {inactive ? null : (
                  <View style={s.linkActions}>
                    <Btn
                      size="xs"
                      variant="outline"
                      icon="copy-outline"
                      label="Копировать"
                      onPress={() => void copyText(url)}
                    />
                    <Btn
                      size="xs"
                      variant="outline"
                      icon="share-outline"
                      label="Поделиться"
                      onPress={() => void Share.share({ message: url })}
                    />
                    <Btn
                      size="xs"
                      variant="danger"
                      icon="close-circle-outline"
                      label="Отозвать"
                      onPress={() => revoke(link)}
                    />
                  </View>
                )}
              </View>
            );
          })}

          {requests.length > 0 ? (
            <>
              <SectionHeader title={`Заявки на вступление (${requests.length})`} />
              {requests.map((req) => (
                <View key={req.id} style={s.reqRow}>
                  <MobileUserAvatar
                    serverUrl={p.serverUrl}
                    displayName={req.displayName}
                    avatarUrl={req.avatarUrl}
                    size={36}
                  />
                  <View style={s.reqText}>
                    <Text style={s.reqName} numberOfLines={1}>
                      {req.displayName}
                    </Text>
                    {req.email ? (
                      <Text style={s.linkMeta} numberOfLines={1}>
                        {req.email}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Отклонить заявку"
                    onPress={() => void resolve(req, "reject")}
                    style={[s.iconBtn, { backgroundColor: colors.dangerSurface }]}
                  >
                    <Ionicons name="close" size={18} color={colors.dangerText} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Одобрить заявку"
                    onPress={() => void resolve(req, "approve")}
                    style={[s.iconBtn, { backgroundColor: colors.successSurface }]}
                  >
                    <Ionicons name="checkmark" size={18} color={colors.successText} />
                  </Pressable>
                </View>
              ))}
            </>
          ) : null}
        </>
      ) : (
        <View style={s.readonlyRow}>
          <Ionicons
            name={conversation.isPublic ? "globe-outline" : "lock-closed-outline"}
            size={16}
            color={colors.textMuted}
          />
          <Text style={s.linkMeta}>{privacyLabel}</Text>
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { gap: 8, marginTop: 8 },
  creator: {
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  cap: { fontSize: 12, fontWeight: "700", color: c.textMuted },
  linkCard: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  linkInactive: { opacity: 0.55 },
  linkLabel: { fontSize: 13, fontWeight: "700", color: c.text },
  linkUrl: { fontSize: 13, fontWeight: "600", color: c.primaryText },
  linkMeta: { fontSize: 12, color: c.textMuted },
  linkActions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  reqRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  reqText: { flex: 1, minWidth: 0 },
  reqName: { fontSize: 14, fontWeight: "600", color: c.text },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  readonlyRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6 },
}));
