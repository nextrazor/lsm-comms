import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  formatMailCardDate,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles } from "../../ui";
import { EmailHtmlWebView } from "./EmailHtmlWebView";
import { MailReaderOverlays } from "./MailHeadersModal";
import { EmailAttachmentsBar, isIcsAttachment, MailInviteCard } from "./MailInviteCard";
import { RecipientsViewer } from "./RecipientsViewer";

export interface MailThreadReaderProps {
  serverUrl: string;
  token: string;
  focusedMessage: ExchangeMailMessageDTO;
  threadMessages: ExchangeMailMessageDTO[];
  folders: ExchangeMailFolderDTO[];
  loadingThread: boolean;
  mailSettings: ExchangeMailSettingsDTO;
  onBack: () => void;
  onReply: (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => void;
  onEditDraft: (msg: ExchangeMailMessageDTO) => void;
  onToggleRead: (msg: ExchangeMailMessageDTO, nextRead?: boolean) => Promise<void>;
  onToggleFlag: (msg: ExchangeMailMessageDTO, nextFlag?: boolean) => Promise<void>;
  onMoveMessage: (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => Promise<void>;
  onDeleteMessage: (msg: ExchangeMailMessageDTO) => Promise<void>;
  onSetCategories: (messageId: string, categories: string[]) => Promise<void>;
  onRsvpInvite: (
    messageId: string,
    response: "accept" | "tentative" | "decline",
  ) => Promise<unknown>;
  onCreateMeeting: (msg: ExchangeMailMessageDTO) => void;
  onDownloadAttachment: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onDownloadEml: (messageId: string, subject: string) => Promise<void>;
  onTrustSender: (email: string) => void;
  onComposeToEmail: (email: string) => void;
  onToast?: (msg: string) => void;
}

export function MailThreadReader({
  serverUrl,
  token,
  focusedMessage,
  threadMessages,
  folders,
  loadingThread,
  mailSettings,
  onBack,
  onReply,
  onEditDraft,
  onToggleRead,
  onToggleFlag,
  onMoveMessage,
  onDeleteMessage,
  onSetCategories,
  onRsvpInvite,
  onCreateMeeting,
  onDownloadAttachment,
  onDownloadEml,
  onTrustSender,
  onComposeToEmail,
  onToast,
}: MailThreadReaderProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const ordered = useMemo(() => {
    const base = threadMessages.length > 0 ? threadMessages : [focusedMessage];
    return [...base].sort(
      (a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime(),
    );
  }, [focusedMessage, threadMessages]);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showCollapsedMiddle, setShowCollapsedMiddle] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [cardMenuMsg, setCardMenuMsg] = useState<ExchangeMailMessageDTO | null>(null);

  useBackHandler(
    () => {
      onBack();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );

  useEffect(() => {
    const init: Record<string, boolean> = {};
    const lastIdx = ordered.length - 1;
    ordered.forEach((m, i) => {
      init[m.id] = i === lastIdx || m.id === focusedMessage.id || !m.isRead;
    });
    setExpandedIds(init);
    setShowCollapsedMiddle(false);
  }, [focusedMessage.id, ordered]);

  const allExpanded = ordered.every((m) => expandedIds[m.id]);
  const hiddenMiddleCount = useMemo(() => {
    if (showCollapsedMiddle || ordered.length <= 3) return 0;
    return ordered.slice(1, -1).filter((m) => !expandedIds[m.id]).length;
  }, [expandedIds, ordered, showCollapsedMiddle]);

  const visibleMessages = useMemo(() => {
    if (showCollapsedMiddle || ordered.length <= 3) return ordered;
    return ordered.filter((m, idx) => idx === 0 || idx === ordered.length - 1 || expandedIds[m.id]);
  }, [expandedIds, ordered, showCollapsedMiddle]);

  const isDraftFocused = focusedMessage.folder === "drafts";

  return (
    <View style={s.root} testID="mail-thread-reader">
      <View style={s.topBar}>
        <Pressable onPress={onBack} hitSlop={8} style={s.iconBtn} accessibilityLabel="Назад">
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </Pressable>
        <View style={s.flex1}>
          <Text style={s.subject} numberOfLines={2}>
            {focusedMessage.subject || "(Без темы)"}
          </Text>
          {ordered.length > 1 ? (
            <Text style={s.threadMeta}>Цепочка: {ordered.length} писем</Text>
          ) : null}
        </View>
        <Pressable
          onPress={() => {
            void onToggleFlag(focusedMessage);
          }}
          style={s.iconBtn}
        >
          <Ionicons
            name={focusedMessage.isFlagged ? "flag" : "flag-outline"}
            size={18}
            color={focusedMessage.isFlagged ? colors.warning : colors.textMuted}
          />
        </Pressable>
        {focusedMessage.folder !== "archive" ? (
          <Pressable
            onPress={() => {
              void onMoveMessage(focusedMessage, "archive");
            }}
            style={s.iconBtn}
          >
            <Ionicons name="archive-outline" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            void onDeleteMessage(focusedMessage);
          }}
          style={s.iconBtn}
        >
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
        </Pressable>
        <Pressable onPress={() => setHeaderMenuOpen(true)} style={s.iconBtn}>
          <Ionicons name="ellipsis-vertical" size={18} color={colors.textMuted} />
        </Pressable>
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent}>
        <View style={s.topBadgesRow}>
          {focusedMessage.importance === "high" ? (
            <Badge size="xs" tone="danger" icon="alert-circle" label="Важное" />
          ) : null}
          {loadingThread ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          {ordered.length > 2 ? (
            <Btn
              label={allExpanded ? "Свернуть все" : "Развернуть все"}
              size="xs"
              variant="ghost"
              onPress={() => {
                const next: Record<string, boolean> = {};
                ordered.forEach((m, i) => {
                  next[m.id] = allExpanded ? i === ordered.length - 1 : true;
                });
                setExpandedIds(next);
                setShowCollapsedMiddle(!allExpanded);
              }}
            />
          ) : null}
        </View>

        {visibleMessages.map((msg, idx) => {
          const isExpanded = Boolean(expandedIds[msg.id]);
          const icsAtt = (msg.attachments ?? []).find(isIcsAttachment);
          const isDraft = msg.folder === "drafts";
          const showMiddleBannerHere = idx === 1 && hiddenMiddleCount > 0;

          return (
            <View key={msg.id} style={s.gap8}>
              {showMiddleBannerHere ? (
                <Pressable
                  onPress={() => {
                    const next = { ...expandedIds };
                    for (const m of ordered) next[m.id] = true;
                    setExpandedIds(next);
                    setShowCollapsedMiddle(true);
                  }}
                  style={s.middleBanner}
                >
                  <Ionicons name="layers-outline" size={14} color={colors.accent} />
                  <Text style={s.middleBannerText}>
                    Показать ещё {hiddenMiddleCount} скрытых сообщений
                  </Text>
                </Pressable>
              ) : null}

              <View style={[s.card, !msg.isRead && s.cardUnread]}>
                <Pressable
                  onPress={() => setExpandedIds((cur) => ({ ...cur, [msg.id]: !cur[msg.id] }))}
                  style={s.cardHead}
                >
                  <MobileUserAvatar
                    serverUrl={serverUrl}
                    displayName={msg.fromName || msg.fromEmail || "?"}
                    size={36}
                    fontSize={13}
                  />
                  <View style={s.flex1}>
                    <View style={s.senderLine}>
                      <Text style={s.senderName} numberOfLines={1}>
                        {msg.fromName || msg.fromEmail || "Неизвестный"}
                      </Text>
                      {isDraft ? <Badge size="xs" tone="warning" label="Черновик" /> : null}
                    </View>
                    <Text style={[s.dateText, TABULAR_NUMS]}>
                      {formatMailCardDate(msg.receivedAt)}
                    </Text>
                    {!isExpanded && msg.bodyPreview ? (
                      <Text style={s.collapsedPreview} numberOfLines={1}>
                        {msg.bodyPreview}
                      </Text>
                    ) : null}
                  </View>
                  {isExpanded ? (
                    <Pressable hitSlop={8} onPress={() => setCardMenuMsg(msg)}>
                      <Ionicons name="ellipsis-horizontal" size={18} color={colors.textDim} />
                    </Pressable>
                  ) : null}
                </Pressable>

                {isExpanded ? (
                  <View style={s.cardBody}>
                    <RecipientsViewer
                      fromName={msg.fromName}
                      fromEmail={msg.fromEmail}
                      toRecipients={msg.toRecipients}
                      ccRecipients={msg.ccRecipients}
                      bccRecipients={msg.bccRecipients}
                      onComposeToEmail={onComposeToEmail}
                      onCopied={onToast}
                    />

                    {(msg.categories?.length ?? 0) > 0 ? (
                      <View style={s.catsRow}>
                        {msg.categories?.map((cat) => (
                          <Badge key={cat} size="xs" tone="accent" label={cat} />
                        ))}
                      </View>
                    ) : null}

                    {isDraft ? (
                      <Btn
                        label="Продолжить редактирование черновика"
                        icon="create-outline"
                        variant="secondary"
                        size="sm"
                        onPress={() => onEditDraft(msg)}
                      />
                    ) : null}

                    <MailInviteCard
                      serverUrl={serverUrl}
                      token={token}
                      messageId={msg.id}
                      icsAttachment={icsAtt}
                      nativeInvite={msg.meetingInvite}
                      onRsvp={onRsvpInvite}
                      onCreateMeeting={() => onCreateMeeting(msg)}
                      onDownloadIcs={onDownloadAttachment}
                    />

                    <EmailHtmlWebView
                      serverUrl={serverUrl}
                      token={token}
                      messageId={msg.id}
                      bodyHtml={msg.bodyHtml}
                      bodyText={msg.bodyText}
                      bodyPreview={msg.bodyPreview}
                      attachments={msg.attachments}
                      fromEmail={msg.fromEmail}
                      autoLoadExternalImages={mailSettings.autoLoadExternalImages}
                      trustedImageSenders={mailSettings.trustedImageSenders}
                      readerTheme={mailSettings.readerTheme}
                      collapseQuotedText={mailSettings.collapseQuotedText}
                      onTrustSender={onTrustSender}
                      onComposeToEmail={onComposeToEmail}
                    />

                    <EmailAttachmentsBar
                      serverUrl={serverUrl}
                      token={token}
                      messageId={msg.id}
                      attachments={msg.attachments}
                      onDownloadAttachment={onDownloadAttachment}
                    />
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </ScrollView>

      <View style={s.bottomBar}>
        {isDraftFocused ? (
          <Btn
            label="Продолжить черновик"
            icon="create-outline"
            onPress={() => onEditDraft(focusedMessage)}
            fullWidth
          />
        ) : (
          <>
            <Btn
              label="Ответить"
              icon="arrow-undo-outline"
              variant="secondary"
              size="sm"
              onPress={() => onReply(focusedMessage, "reply")}
              style={s.flex1}
            />
            <Btn
              label="Всем"
              icon="people-outline"
              variant="outline"
              size="sm"
              onPress={() => onReply(focusedMessage, "reply_all")}
              style={s.flex1}
            />
            <Btn
              label="Переслать"
              icon="arrow-redo-outline"
              variant="outline"
              size="sm"
              onPress={() => onReply(focusedMessage, "forward")}
              style={s.flex1}
            />
          </>
        )}
      </View>

      <MailReaderOverlays
        serverUrl={serverUrl}
        token={token}
        focusedMessage={focusedMessage}
        folders={folders}
        headerMenuOpen={headerMenuOpen}
        onCloseHeaderMenu={() => setHeaderMenuOpen(false)}
        cardMenuMsg={cardMenuMsg}
        onCloseCardMenu={() => setCardMenuMsg(null)}
        onReply={onReply}
        onToggleRead={onToggleRead}
        onMoveMessage={onMoveMessage}
        onCreateMeeting={onCreateMeeting}
        onSetCategories={onSetCategories}
        onDownloadEml={onDownloadEml}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex1: { flex: 1, minWidth: 0 },
  gap8: { gap: 8 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  subject: { color: colors.text, fontSize: 15, fontWeight: "800" },
  threadMeta: { color: colors.textDim, fontSize: 11.5 },
  scroll: { flex: 1 },
  scrollContent: { padding: 12, paddingBottom: 24, gap: 10 },
  topBadgesRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  middleBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    paddingVertical: 8,
  },
  middleBannerText: { color: colors.accent, fontSize: 12.5, fontWeight: "700" },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
    gap: 10,
  },
  cardUnread: { borderColor: colors.accent },
  cardHead: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  senderLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  senderName: { flexShrink: 1, color: colors.text, fontSize: 13.5, fontWeight: "700" },
  dateText: { color: colors.textDim, fontSize: 11.5, marginTop: 1 },
  collapsedPreview: { color: colors.textMuted, fontSize: 12, marginTop: 3 },
  cardBody: { gap: 10, borderTopWidth: 1, borderTopColor: colors.rowSeparator, paddingTop: 10 },
  catsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  bottomBar: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
}));
