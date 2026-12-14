import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeMailAttachmentDTO,
  type ExchangeMailInviteInfoDTO,
  formatAttachmentBytes,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { buildExchangeMailAttachmentUrl, mobileApi } from "../../api";
import { MobileImageLightbox } from "../../components/MobileImageLightbox";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles } from "../../ui";

export function isIcsAttachment(att: ExchangeMailAttachmentDTO): boolean {
  const ct = (att.contentType || "").toLowerCase();
  return (
    ct.includes("text/calendar") || ct.includes("ics") || att.name.toLowerCase().endsWith(".ics")
  );
}

function isImageAttachment(att: ExchangeMailAttachmentDTO): boolean {
  const ct = (att.contentType || "").toLowerCase();
  return ct.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(att.name);
}

function fileBadgeLabel(name: string, ct: string): string {
  const ext = name.split(".").pop()?.toUpperCase();
  if (ext && ext.length <= 5) return ext;
  if (ct.includes("pdf")) return "PDF";
  if (ct.startsWith("image/")) return "IMG";
  return "FILE";
}

function formatInviteRange(startIso: string | null, endIso: string | null): string {
  if (!startIso) return "";
  const s = new Date(startIso);
  if (Number.isNaN(s.getTime())) return startIso;
  const dStr = s.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long" });
  const tStart = s.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (!endIso) return `${dStr}, ${tStart}`;
  const e = new Date(endIso);
  const tEnd = Number.isNaN(e.getTime())
    ? ""
    : e.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return tEnd ? `${dStr}, ${tStart} – ${tEnd}` : `${dStr}, ${tStart}`;
}

export function EmailAttachmentsBar({
  serverUrl,
  token,
  messageId,
  attachments,
  onDownloadAttachment,
}: {
  serverUrl: string;
  token: string;
  messageId: string;
  attachments: ExchangeMailAttachmentDTO[];
  onDownloadAttachment: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ uri: string; name: string } | null>(null);

  const visible = attachments.filter((a) => !a.isInline || !a.contentId);
  if (visible.length === 0) return null;

  const openImagePreview = async (att: ExchangeMailAttachmentDTO) => {
    setBusyId(att.attachmentId);
    try {
      const url = buildExchangeMailAttachmentUrl(
        serverUrl,
        messageId,
        att.attachmentId,
        token,
        false,
      );
      const safeName = att.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "preview.png";
      const target = new File(Paths.cache, `preview-${messageId.slice(-6)}-${safeName}`);
      const dl = await File.downloadFileAsync(url, target, {
        idempotent: true,
        headers: { Authorization: `Bearer ${token}` },
      });
      setPreview({ uri: dl.uri, name: att.name });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={s.attWrap}>
      <Text style={s.attHeader}>Вложения ({visible.length})</Text>
      <View style={s.attList}>
        {visible.map((att) => {
          const isImg = isImageAttachment(att);
          const busy = busyId === att.attachmentId;
          return (
            <Pressable
              key={att.attachmentId}
              disabled={busy}
              onPress={() => {
                if (isImg) {
                  void openImagePreview(att);
                  return;
                }
                setBusyId(att.attachmentId);
                void onDownloadAttachment(messageId, att).finally(() => setBusyId(null));
              }}
              style={s.attChip}
            >
              <View style={s.extBadge}>
                <Text style={s.extText}>{fileBadgeLabel(att.name, att.contentType)}</Text>
              </View>
              <View style={s.flex1}>
                <Text style={s.attName} numberOfLines={1}>
                  {att.name}
                </Text>
                <Text style={[s.attSize, TABULAR_NUMS]}>{formatAttachmentBytes(att.size)}</Text>
              </View>
              {busy ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Ionicons
                  name={isImg ? "eye-outline" : "share-outline"}
                  size={16}
                  color={colors.accent}
                />
              )}
            </Pressable>
          );
        })}
      </View>

      <MobileImageLightbox
        visible={Boolean(preview)}
        imageUrl={preview?.uri ?? null}
        fileName={preview?.name ?? null}
        onClose={() => setPreview(null)}
      />
    </View>
  );
}

export interface MailInviteCardProps {
  serverUrl: string;
  token: string;
  messageId: string;
  icsAttachment?: ExchangeMailAttachmentDTO;
  nativeInvite?: ExchangeMailInviteInfoDTO | null;
  onRsvp: (messageId: string, response: "accept" | "tentative" | "decline") => Promise<unknown>;
  onCreateMeeting: () => void;
  onDownloadIcs: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
}

const RSVP_BTNS: ReadonlyArray<{
  key: "accept" | "tentative" | "decline";
  label: string;
  doneLabel: string;
}> = [
  { key: "accept", label: "Принять", doneLabel: "Принято" },
  { key: "tentative", label: "Под вопросом", doneLabel: "Под вопросом" },
  { key: "decline", label: "Отклонить", doneLabel: "Отклонено" },
];

export function MailInviteCard({
  serverUrl,
  token,
  messageId,
  icsAttachment,
  nativeInvite,
  onRsvp,
  onCreateMeeting,
  onDownloadIcs,
}: MailInviteCardProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [parsedInvite, setParsedInvite] = useState<ExchangeMailInviteInfoDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [localResp, setLocalResp] = useState<"accept" | "tentative" | "decline" | null>(null);

  useEffect(() => {
    if (nativeInvite || !icsAttachment || !token) return;
    let active = true;
    setLoading(true);
    void mobileApi
      .getExchangeMailInviteInfo(serverUrl, token, messageId, icsAttachment.attachmentId)
      .then((res) => {
        if (active) setParsedInvite(res.invite);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [icsAttachment, messageId, nativeInvite, serverUrl, token]);

  const invite = nativeInvite ?? parsedInvite;
  if (!invite && !loading) return null;

  const currentStatus = localResp ?? invite?.responseStatus ?? null;

  return (
    <View style={s.inviteCard}>
      <View style={s.inviteHead}>
        <Ionicons name="calendar" size={16} color={colors.accent} />
        <Text style={[s.inviteTitle, s.flex1]} numberOfLines={2}>
          {invite?.summary || "Приглашение на встречу"}
        </Text>
        <Badge size="xs" tone="cyan" label="ICS" />
      </View>

      {loading && !invite ? (
        <ActivityIndicator size="small" color={colors.accent} />
      ) : invite ? (
        <>
          {invite.start ? (
            <Text style={s.inviteMeta}>{formatInviteRange(invite.start, invite.end)}</Text>
          ) : null}
          {invite.location ? (
            <Text style={s.inviteMeta} numberOfLines={2}>
              Место: {invite.location}
            </Text>
          ) : null}
          {invite.organizer ? (
            <Text style={s.inviteMeta} numberOfLines={1}>
              Организатор: {invite.organizer}
            </Text>
          ) : null}

          <View style={s.rsvpRow}>
            {RSVP_BTNS.map((b) => {
              const active = currentStatus === b.key;
              return (
                <Btn
                  key={b.key}
                  label={active ? b.doneLabel : b.label}
                  size="xs"
                  variant={active ? "primary" : "outline"}
                  disabled={rsvpBusy}
                  onPress={() => {
                    setRsvpBusy(true);
                    void onRsvp(messageId, b.key)
                      .then(() => setLocalResp(b.key))
                      .finally(() => setRsvpBusy(false));
                  }}
                  style={s.flex1}
                />
              );
            })}
          </View>

          <View style={s.actionsRow}>
            <Btn
              label="В календарь"
              icon="calendar-outline"
              variant="secondary"
              size="xs"
              onPress={onCreateMeeting}
              style={s.flex1}
            />
            {icsAttachment ? (
              <Btn
                label=".ics"
                icon="download-outline"
                variant="outline"
                size="xs"
                onPress={() => {
                  void onDownloadIcs(messageId, icsAttachment);
                }}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1, minWidth: 0 },
  attWrap: { gap: 6 },
  attHeader: { color: colors.textDim, fontSize: 11, fontWeight: "700", textTransform: "uppercase" },
  attList: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 160,
    maxWidth: "100%",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  extBadge: {
    borderRadius: 6,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  extText: { color: colors.accent, fontSize: 10, fontWeight: "800" },
  attName: { color: colors.text, fontSize: 12, fontWeight: "600" },
  attSize: { color: colors.textDim, fontSize: 10.5 },
  inviteCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    padding: 10,
    gap: 8,
  },
  inviteHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  inviteTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  inviteMeta: { color: colors.textMuted, fontSize: 12 },
  rsvpRow: { flexDirection: "row", gap: 6 },
  actionsRow: { flexDirection: "row", gap: 8 },
}));
