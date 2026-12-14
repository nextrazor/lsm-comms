import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Image, Linking, Pressable, Text, View } from "react-native";
import { buildAuthAssetUrl } from "../api";
import { formatFileSize, formatMobilePreview, parseMediaContent } from "../chatUtils";
import { formatShortTime, useAppTheme } from "../theme";
import type {
  AiMessageFeedback,
  ChatMessageDTO,
  PlushkinRefinementKind,
  PlushkinResponseMode,
  PollDTO,
} from "../types";
import { createThemedStyles, formatCommentCountLabel } from "../ui";
import { MobileLinkPreviews, MobileMarkdownText } from "./MobileMarkdownText";
import { MobilePollCard } from "./MobilePollCard";
import { MobileUserAvatar } from "./MobileUserAvatar";
import { MobileVoicePlayer } from "./MobileVoicePlayer";
import { MobilePlushkinAiFooter, MobilePlushkinAiHeader } from "./PlushkinAiBlocks";

export interface MessageBubbleRowProps {
  item: ChatMessageDTO;
  dateLabel: string;
  showDateSeparator: boolean;
  isGroupedWithPrev: boolean;
  serverUrl: string;
  token: string;
  currentUserId: string;
  isChannelWithComments: boolean;
  multiSelectMode: boolean;
  selected: boolean;
  isHighlighted: boolean;
  peerLastReadAt: string | null;
  votingPollId: string | null;
  onToggleSelect: (id: string) => void;
  onOpenMenu: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (id: string) => void;
  onOpenLightbox: (url: string, fileName: string) => void;
  onVotePoll: (poll: PollDTO, optionId: string, currentlyVoted: boolean) => void;
  onReact: (msg: ChatMessageDTO, emoji: string) => void;
  onOpenDiscussion: (msg: ChatMessageDTO) => void;
  isLatestAi?: boolean;
  onSendAiFollowUp?: (prompt: string) => void;
  onRegenerateAi?: (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => void;
  onAiFeedback?: (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => void;
  onSwitchAiVersion?: (msg: ChatMessageDTO, versionIndex: number) => void;
}

export const MessageBubbleRow = memo(function MessageBubbleRow({
  item,
  dateLabel,
  showDateSeparator,
  isGroupedWithPrev,
  serverUrl,
  token,
  currentUserId,
  isChannelWithComments,
  multiSelectMode,
  selected,
  isHighlighted,
  peerLastReadAt,
  votingPollId,
  onToggleSelect,
  onOpenMenu,
  onJumpToMessage,
  onOpenLightbox,
  onVotePoll,
  onReact,
  onOpenDiscussion,
  isLatestAi = false,
  onSendAiFollowUp,
  onRegenerateAi,
  onAiFeedback,
  onSwitchAiVersion,
}: MessageBubbleRowProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();

  const dateSep =
    showDateSeparator && dateLabel ? (
      <View style={s.dateWrap}>
        <View style={s.datePill}>
          <Text style={s.dateText}>{dateLabel}</Text>
        </View>
      </View>
    ) : null;

  if (item.type === "system" || item.type === "call_log") {
    return (
      <View>
        {dateSep}
        <View style={s.systemMsg}>
          <Text style={s.systemText}>{item.content}</Text>
        </View>
      </View>
    );
  }

  const isMine = item.senderId === currentUserId;
  const mineDark = isMine && isDark;
  const isDeleted = Boolean(item.deletedAt);
  const mediaItem =
    !isDeleted && (item.type === "sticker" || item.type === "gif")
      ? parseMediaContent(item.content)
      : null;
  const trimmed = item.content.trim();
  const attCount = item.attachments?.length ?? 0;
  const isRedundantAttText =
    (item.type === "voice" && trimmed === "Голосовое сообщение") ||
    (attCount > 0 &&
      (item.attachments!.some((a) => a.fileName === trimmed) ||
        (attCount > 1 && trimmed === `Файлы (${attCount})`)));
  const isPoll = item.type === "poll" && Boolean(item.poll);
  const isPinnedAny = Boolean(item.pinnedAt || item.personalPinnedAt);
  const isReadByPeer = Boolean(
    isMine &&
      !isDeleted &&
      peerLastReadAt &&
      Date.parse(item.createdAt) <= Date.parse(peerLastReadAt),
  );

  return (
    <View>
      {dateSep}
      <Pressable
        onPress={() => {
          if (multiSelectMode && !isDeleted) onToggleSelect(item.id);
        }}
        onLongPress={() => {
          if (!isDeleted) {
            if (multiSelectMode) onToggleSelect(item.id);
            else onOpenMenu(item);
          }
        }}
        style={[
          s.row,
          { marginTop: isGroupedWithPrev ? 2 : 8 },
          isMine ? s.rowMine : s.rowOther,
          multiSelectMode && s.rowSelect,
          isHighlighted && s.rowHL,
        ]}
      >
        {multiSelectMode && !isDeleted ? (
          <Ionicons
            name={selected ? "checkbox" : "square-outline"}
            size={20}
            color={selected ? colors.primary : colors.textDim}
            style={{ marginRight: 6 }}
          />
        ) : null}
        <View
          style={[s.bubble, isMine ? s.bubbleMine : s.bubbleOther, isHighlighted && s.bubbleHL]}
        >
          {!isMine && !isGroupedWithPrev ? (
            <View style={s.senderRow}>
              {item.senderRole !== "ai_agent" ? (
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={item.senderName}
                  avatarUrl={item.senderAvatarUrl}
                  size={18}
                  fontSize={8}
                />
              ) : null}
              <Text style={s.senderName}>
                {item.senderName}
                {item.senderStatusEmoji ? ` ${item.senderStatusEmoji}` : ""}
                {item.senderRole === "ai_agent" ? " · ИИ" : ""}
              </Text>
            </View>
          ) : null}

          {!isDeleted && item.forwardedFrom ? (
            <View style={s.fwdRow}>
              <Ionicons
                name="arrow-redo-outline"
                size={12}
                color={mineDark ? "#e0f2fe" : colors.infoText}
              />
              <Text style={[s.fwdText, mineDark && { color: "#e0f2fe" }]} numberOfLines={1}>
                Переслано от {item.forwardedFrom.senderName}
                {item.forwardedFrom.chatTitle ? ` · ${item.forwardedFrom.chatTitle}` : ""}
              </Text>
            </View>
          ) : null}

          {!isDeleted && item.replyTo ? (
            <Pressable
              style={({ pressed }) => [
                s.replyBox,
                isMine && s.replyBoxMine,
                pressed && { opacity: 0.72 },
              ]}
              onPress={() => onJumpToMessage(item.replyTo!.id)}
            >
              <Text style={[s.replyAuthor, mineDark && { color: "#e0f2fe" }]} numberOfLines={1}>
                {item.replyTo.senderName}
              </Text>
              <Text
                style={[s.replyBody, isMine && { color: colors.outgoingTextMuted }]}
                numberOfLines={1}
              >
                {formatMobilePreview(item.replyTo.type, item.replyTo.content)}
              </Text>
            </Pressable>
          ) : null}

          {isDeleted ? (
            <Text style={[s.deletedText, isMine && { color: colors.outgoingTextMuted }]}>
              Сообщение удалено
            </Text>
          ) : (
            <>
              {mediaItem ? (
                <Image
                  source={{ uri: buildAuthAssetUrl(serverUrl, mediaItem.url, token) }}
                  style={s.attImg}
                  resizeMode="contain"
                  resizeMethod="resize"
                />
              ) : null}
              {item.attachments?.map((att) => {
                const url = buildAuthAssetUrl(serverUrl, att.url, token);
                if (att.kind === "image") {
                  return (
                    <Pressable
                      key={att.id}
                      style={({ pressed }) => [pressed && { opacity: 0.85 }]}
                      onPress={() => onOpenLightbox(url, att.fileName)}
                    >
                      <Image
                        source={{ uri: url }}
                        style={s.attImg}
                        resizeMode="cover"
                        resizeMethod="resize"
                      />
                    </Pressable>
                  );
                }
                if (att.kind === "audio") {
                  return (
                    <MobileVoicePlayer
                      key={att.id}
                      src={url}
                      durationSec={att.durationSec}
                      waveform={att.waveform}
                      isOutgoing={isMine}
                      attachmentId={att.id}
                      serverUrl={serverUrl}
                      token={token}
                      transcript={att.transcript}
                      transcriptStatus={att.transcriptStatus}
                      transcriptError={att.transcriptError}
                      transcriptUpdatedAt={att.transcriptUpdatedAt}
                    />
                  );
                }
                return (
                  <Pressable
                    key={att.id}
                    style={({ pressed }) => [
                      s.attFile,
                      isMine && s.attFileMine,
                      pressed && { opacity: 0.72 },
                    ]}
                    onPress={() => void Linking.openURL(url).catch(() => {})}
                  >
                    <Ionicons
                      name={att.kind === "video" ? "videocam-outline" : "document-attach-outline"}
                      size={17}
                      color={mineDark ? colors.outgoingText : colors.primary}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[s.attName, isMine && { color: colors.outgoingText }]}
                        numberOfLines={1}
                      >
                        {att.fileName}
                      </Text>
                      <Text style={[s.attSize, isMine && { color: colors.outgoingTextMuted }]}>
                        {formatFileSize(att.sizeBytes)}
                      </Text>
                    </View>
                    <Ionicons
                      name="download-outline"
                      size={16}
                      color={isMine ? colors.outgoingTextMuted : colors.textMuted}
                    />
                  </Pressable>
                );
              })}
              {isPoll && item.poll ? (
                <MobilePollCard
                  poll={item.poll}
                  voting={votingPollId === item.poll.id}
                  isOutgoing={isMine}
                  onVote={(optId, v) => onVotePoll(item.poll!, optId, v)}
                />
              ) : null}
              {!mediaItem && !isRedundantAttText && !isPoll && item.content ? (
                <>
                  {item.senderRole === "ai_agent" || item.type === "ai_summary" ? (
                    <MobilePlushkinAiHeader aiMeta={item.aiMeta} />
                  ) : null}
                  <MobileMarkdownText
                    content={item.content}
                    sources={item.aiMeta?.sources}
                    isOutgoing={isMine}
                  />
                  {item.senderRole === "ai_agent" || item.type === "ai_summary" ? (
                    <MobilePlushkinAiFooter
                      content={item.content}
                      aiMeta={item.aiMeta}
                      canInteract={Boolean(onSendAiFollowUp || onRegenerateAi)}
                      isLatestAi={isLatestAi}
                      onSendFollowUp={onSendAiFollowUp}
                      onRegenerate={onRegenerateAi ? (o) => onRegenerateAi(item, o) : undefined}
                      onFeedback={onAiFeedback ? (fb) => onAiFeedback(item, fb) : undefined}
                      onSwitchVersion={
                        onSwitchAiVersion ? (idx) => onSwitchAiVersion(item, idx) : undefined
                      }
                    />
                  ) : null}
                </>
              ) : null}
              <MobileLinkPreviews previews={item.linkPreviews} isOutgoing={isMine} />
            </>
          )}

          <View style={s.metaRow}>
            {!isDeleted && isPinnedAny ? (
              <Ionicons
                name="pin"
                size={11}
                color={
                  item.pinnedAt
                    ? mineDark
                      ? "#bae6fd"
                      : colors.primary
                    : isMine
                      ? colors.outgoingTextMuted
                      : colors.textMuted
                }
                style={{ marginRight: 4 }}
              />
            ) : null}
            {!isDeleted && item.editedAt ? (
              <Text style={[s.metaText, isMine && { color: colors.outgoingTextMuted }]}>изм. </Text>
            ) : null}
            <Text style={[s.metaText, isMine && { color: colors.outgoingTextMuted }]}>
              {formatShortTime(item.createdAt)}
            </Text>
            {isMine && !isDeleted ? (
              <Ionicons
                name={isReadByPeer ? "checkmark-done" : "checkmark"}
                size={13}
                color={
                  isReadByPeer ? (isDark ? "#bae6fd" : colors.primary) : colors.outgoingTextMuted
                }
                style={{ marginLeft: 4 }}
              />
            ) : null}
          </View>

          {!isDeleted && item.reactions?.length ? (
            <View style={s.reactRow}>
              {item.reactions.map((r) => (
                <Pressable
                  key={r.emoji}
                  hitSlop={4}
                  onPress={() => onReact(item, r.emoji)}
                  style={({ pressed }) => [
                    s.reactPill,
                    isMine && s.reactMine,
                    r.reactedByMe && (isMine ? s.reactMineAct : s.reactAct),
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <Text style={[s.reactText, isMine && { color: colors.outgoingText }]}>
                    {r.emoji} {r.count}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {isChannelWithComments && !isDeleted ? (
            <Pressable
              testID={`channel-post-comments-${item.id}`}
              onPress={() => onOpenDiscussion(item)}
              style={({ pressed }) => [
                s.commBtn,
                isMine && s.commBtnMine,
                pressed && { opacity: 0.72 },
              ]}
            >
              {item.recentCommentAuthors?.length ? (
                <View style={s.commStack}>
                  {item.recentCommentAuthors.slice(0, 3).map((a, idx) => (
                    <View
                      key={a.senderId ?? `name:${a.senderName}`}
                      style={[s.commDot, idx > 0 && { marginLeft: -6 }]}
                    >
                      <MobileUserAvatar
                        serverUrl={serverUrl}
                        displayName={a.senderName}
                        avatarUrl={a.senderAvatarUrl}
                        size={18}
                        fontSize={8}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
              <Ionicons
                name="chatbubble-outline"
                size={14}
                color={mineDark ? "#bae6fd" : colors.primary}
              />
              <Text style={[s.commText, mineDark && { color: "#e0f2fe" }]} numberOfLines={1}>
                {formatCommentCountLabel(item.commentCount ?? 0)}
              </Text>
              <Ionicons
                name="chevron-forward"
                size={14}
                color={isMine ? colors.outgoingTextMuted : colors.textMuted}
              />
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});

const useStyles = createThemedStyles((colors, isDark) => ({
  dateWrap: { alignItems: "center", marginVertical: 10 },
  datePill: {
    backgroundColor: colors.surface,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 11,
    paddingVertical: 3,
  },
  dateText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  systemMsg: {
    alignSelf: "center",
    marginVertical: 6,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  systemText: { color: colors.textMuted, fontSize: 12, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 10 },
  rowMine: { justifyContent: "flex-end" },
  rowOther: { justifyContent: "flex-start" },
  rowSelect: { alignItems: "center" },
  rowHL: { backgroundColor: colors.primarySurface, borderRadius: 12 },
  bubble: { maxWidth: "82%", borderRadius: 15, paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  bubbleMine: { backgroundColor: colors.outgoingBubble, borderBottomRightRadius: 4 },
  bubbleOther: {
    backgroundColor: colors.surface,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  bubbleHL: { borderColor: colors.primary, borderWidth: 1.5 },
  senderRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 },
  senderName: { color: colors.primaryText, fontSize: 12, fontWeight: "700" },
  fwdRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  fwdText: { color: colors.infoText, fontSize: 11.5, fontWeight: "600", flexShrink: 1 },
  replyBox: {
    borderLeftWidth: 2.5,
    borderLeftColor: colors.primary,
    backgroundColor: colors.inputBg,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  replyBoxMine: {
    borderLeftColor: isDark ? "#bae6fd" : colors.primary,
    backgroundColor: isDark ? "rgba(0,0,0,0.22)" : "rgba(37,99,235,0.08)",
  },
  replyAuthor: { color: colors.primaryText, fontSize: 11.5, fontWeight: "700" },
  replyBody: { color: colors.textMuted, fontSize: 12 },
  deletedText: { color: colors.textDim, fontSize: 13.5, fontStyle: "italic" },
  attImg: { width: 220, height: 170, borderRadius: 10, backgroundColor: colors.inputBg },
  attFile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    padding: 8,
    minWidth: 190,
  },
  attFileMine: { backgroundColor: isDark ? "rgba(0,0,0,0.22)" : "rgba(15,23,42,0.06)" },
  attName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  attSize: { color: colors.textMuted, fontSize: 11 },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 2 },
  metaText: { color: colors.textDim, fontSize: 10.5 },
  reactRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 3 },
  reactPill: {
    backgroundColor: colors.inputBg,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  reactAct: { backgroundColor: colors.primarySurface, borderColor: colors.primary },
  reactMine: {
    backgroundColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.06)",
    borderColor: isDark ? "rgba(255,255,255,0.24)" : "rgba(15,23,42,0.14)",
  },
  reactMineAct: {
    backgroundColor: isDark ? "rgba(255,255,255,0.28)" : colors.primarySurface,
    borderColor: isDark ? colors.outgoingText : colors.primary,
  },
  reactText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  commBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 0.5,
    borderTopColor: colors.surfaceBorder,
  },
  commBtnMine: { borderTopColor: isDark ? "rgba(255,255,255,0.22)" : colors.surfaceBorder },
  commStack: { flexDirection: "row", alignItems: "center" },
  commDot: { borderRadius: 10, borderWidth: 1.5, borderColor: colors.surface },
  commText: { flex: 1, color: colors.primaryText, fontSize: 12, fontWeight: "600" },
}));
