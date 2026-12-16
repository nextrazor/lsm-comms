import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatInviteSheetCopy,
  formatParticipantsCount,
  type InviteLinkPreviewDTO,
  pluralRu,
  resolveInvitePreviewState,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { mobileApi } from "../../api";
import { describeInviteJoinOutcome } from "../../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, ErrorBanner, ModalSheet } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

interface MobileInviteJoinSheetProps {
  serverUrl: string;
  token: string;
  /** Invite code from a `/join/:code` deep link; the sheet is visible while it is set. */
  code: string | null;
  onClose: () => void;
  onOpenConversation: (conv: ConversationSummaryDTO) => void;
  onOpenConversationById: (conversationId: string) => void;
  onShowToast: (title: string, body?: string) => void;
}

/** Invite preview + join / request-to-join confirmation opened from deep links. */
export function MobileInviteJoinSheet(p: MobileInviteJoinSheetProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [preview, setPreview] = useState<InviteLinkPreviewDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { code, serverUrl, token } = p;

  useEffect(() => {
    if (!code) {
      setPreview(null);
      setErr(null);
      return;
    }
    let active = true;
    setLoading(true);
    setErr(null);
    setPreview(null);
    void mobileApi
      .previewInviteLink(serverUrl, token, code)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : "Не удалось открыть приглашение");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [code, serverUrl, token]);

  const state = preview ? resolveInvitePreviewState(preview) : null;
  const copy = preview ? formatInviteSheetCopy(preview) : null;

  const join = async () => {
    if (!code || !copy?.canSubmit) return;
    setJoining(true);
    try {
      const res = await mobileApi.joinByInviteLink(serverUrl, token, code);
      p.onShowToast(describeInviteJoinOutcome(res.status));
      p.onClose();
      if (res.status === "joined" && res.conversation) p.onOpenConversation(res.conversation);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось вступить");
    } finally {
      setJoining(false);
    }
  };

  const typeLabel = preview?.conversationType === "channel" ? "Канал" : "Группа";
  const hasRichPreview = Boolean(preview && (state !== "invalid" || preview.conversationTitle));

  return (
    <ModalSheet visible={Boolean(code)} onClose={p.onClose} title={copy?.title ?? "Приглашение"}>
      <View style={s.body}>
        <ErrorBanner message={err} onDismiss={() => setErr(null)} />
        {loading ? <Text style={s.muted}>Проверяем приглашение…</Text> : null}
        {state === "invalid" && !hasRichPreview ? (
          <View style={s.center}>
            <Ionicons name="close-circle-outline" size={40} color={colors.danger} />
            <Text style={s.title}>Ссылка недействительна</Text>
            <Text style={s.muted}>
              {preview?.reason ?? "Срок действия истёк или ссылка отозвана."}
            </Text>
          </View>
        ) : null}
        {preview && copy && hasRichPreview ? (
          <View style={s.center}>
            {preview.avatarUrl ? (
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={preview.conversationTitle ?? typeLabel}
                avatarUrl={preview.avatarUrl}
                size={64}
              />
            ) : (
              <View style={s.avatar}>
                <Ionicons
                  name={
                    preview.conversationType === "channel" ? "megaphone-outline" : "people-outline"
                  }
                  size={30}
                  color={colors.primary}
                />
              </View>
            )}
            <Text style={s.title}>{preview.conversationTitle ?? typeLabel}</Text>
            <Text style={s.muted}>
              {typeLabel} ·{" "}
              {preview.conversationType === "channel"
                ? `${preview.memberCount} ${pluralRu(preview.memberCount, "подписчик", "подписчика", "подписчиков")}`
                : formatParticipantsCount(preview.memberCount)}
            </Text>
            {preview.description ? <Text style={s.desc}>{preview.description}</Text> : null}
            {copy.approvalBadge ? (
              <Badge
                tone="warning"
                icon="shield-checkmark-outline"
                label={copy.approvalBadge}
                style={s.badge}
              />
            ) : null}
            {copy.disabledReason ? (
              <ErrorBanner message={copy.disabledReason} tone="warn" style={s.reasonBanner} />
            ) : null}
            {state === "pending_approval" ? (
              <Text style={s.muted}>Ваша заявка уже отправлена и ждёт одобрения.</Text>
            ) : null}
          </View>
        ) : null}

        {preview && copy ? (
          <View style={s.actions}>
            {state === "already_member" && preview.conversationId ? (
              <Btn
                label={copy.submitLabel}
                fullWidth
                onPress={() => {
                  p.onClose();
                  p.onOpenConversationById(preview.conversationId ?? "");
                }}
              />
            ) : state !== "pending_approval" && (hasRichPreview || copy.canSubmit) ? (
              <Btn
                label={copy.submitLabel}
                fullWidth
                loading={joining}
                disabled={!copy.canSubmit}
                onPress={() => void join()}
              />
            ) : null}
            <Btn label={copy.cancelLabel} variant="outline" fullWidth onPress={p.onClose} />
          </View>
        ) : !loading ? (
          <Btn label="Отмена" variant="outline" fullWidth onPress={p.onClose} />
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: { gap: 14, paddingBottom: 12 },
  center: { alignItems: "center", gap: 6 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.primarySurface,
  },
  title: { fontSize: 18, fontWeight: "800", color: c.text, textAlign: "center" },
  muted: { fontSize: 13, color: c.textMuted, textAlign: "center" },
  desc: { fontSize: 14, color: c.textSecondary, textAlign: "center", lineHeight: 20 },
  badge: { marginTop: 4 },
  reasonBanner: { width: "100%", marginTop: 4 },
  actions: { gap: 8 },
}));
