import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type ChatMessageDTO,
  type ConversationTopicDTO,
  type PinScope,
} from "@lsm/shared/client";
import { memo, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { formatMobilePreview } from "../../chatUtils";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, EmptyState, ModalSheet, SegmentedTabs } from "../../ui";

interface PinnedBannerProps {
  serverUrl?: string;
  token?: string;
  pinnedMessages: ChatMessageDTO[];
  topics?: readonly ConversationTopicDTO[];
  showTopicBadge?: boolean;
  activeIdx: number;
  onTapBanner: () => void;
  onOpenModal: () => void;
}

export const PinnedBanner = memo(function PinnedBanner({
  serverUrl,
  token,
  pinnedMessages,
  topics,
  showTopicBadge = false,
  activeIdx,
  onTapBanner,
  onOpenModal,
}: PinnedBannerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  if (pinnedMessages.length === 0) return null;

  const safeIdx = Math.max(0, Math.min(activeIdx, pinnedMessages.length - 1));
  const msg = pinnedMessages[safeIdx] ?? pinnedMessages[0];
  if (!msg) return null;

  const preview = formatMobilePreview(msg.type, msg.content, msg.deletedAt);
  const segCount = Math.min(pinnedMessages.length, 6);
  const segActiveColor = msg.pinnedAt ? colors.primary : colors.violet;
  const firstImg = msg.attachments?.find((a) => a.kind === "image");
  const thumbUri =
    firstImg && serverUrl && token ? buildAuthAssetUrl(serverUrl, firstImg.url, token) : null;
  const msgTopic =
    showTopicBadge && msg.topicId && topics?.length
      ? topics.find((t) => t.id === msg.topicId)
      : undefined;

  return (
    <View style={s.banner}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Перейти к закреплённому сообщению"
        onPress={onTapBanner}
        style={s.bannerMain}
      >
        <View style={s.segColumn}>
          {Array.from({ length: segCount }).map((_, idx) => {
            const activeSeg =
              pinnedMessages.length <= 6
                ? idx === safeIdx
                : idx === Math.floor((safeIdx / pinnedMessages.length) * segCount);
            return (
              <View
                key={`seg-${String(idx)}`}
                style={[s.segBar, activeSeg && { backgroundColor: segActiveColor }]}
              />
            );
          })}
        </View>
        {thumbUri ? <Image source={{ uri: thumbUri }} style={s.bannerThumb} /> : null}
        <View style={s.bannerTextWrap}>
          <View style={s.bannerTitleRow}>
            <Text style={[s.bannerTitle, { color: segActiveColor }]} numberOfLines={1}>
              {msg.pinnedAt ? "Закреплено в чате" : "Закреплено у вас"}
            </Text>
            {msgTopic ? (
              <View style={s.topicPill}>
                <Text style={s.topicPillTxt} numberOfLines={1}>
                  {msgTopic.iconEmoji} {msgTopic.title}
                </Text>
              </View>
            ) : null}
            {pinnedMessages.length > 1 ? (
              <View style={s.countPill}>
                <Text style={s.countPillTxt}>
                  {safeIdx + 1}/{pinnedMessages.length}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={s.bannerPreview} numberOfLines={1}>
            <Text style={s.bannerSender}>{msg.senderName}: </Text>
            {preview}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Все закреплённые сообщения"
        hitSlop={8}
        onPress={onOpenModal}
        style={s.listBtn}
      >
        <Ionicons name="list-outline" size={18} color={colors.primary} />
      </Pressable>
    </View>
  );
});

interface PinnedMessagesModalProps {
  visible: boolean;
  serverUrl?: string;
  token?: string;
  pinnedMessages: ChatMessageDTO[];
  topics?: readonly ConversationTopicDTO[];
  canPinForAll: boolean;
  onClose: () => void;
  onJumpToMessage: (messageId: string) => void;
  onUnpinMessage: (messageId: string, scope: PinScope) => void;
}

export function PinnedMessagesModal({
  visible,
  serverUrl,
  token,
  pinnedMessages,
  topics,
  canPinForAll,
  onClose,
  onJumpToMessage,
  onUnpinMessage,
}: PinnedMessagesModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { height } = useWindowDimensions();
  const bodyHeight = Math.min(440, Math.max(280, Math.round(height * 0.48)));
  const [filter, setFilter] = useState<"all" | "global" | "personal">("all");

  const filtered = useMemo(() => {
    if (filter === "global") return pinnedMessages.filter((m) => Boolean(m.pinnedAt));
    if (filter === "personal") return pinnedMessages.filter((m) => Boolean(m.personalPinnedAt));
    return pinnedMessages;
  }, [filter, pinnedMessages]);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Закреплённые сообщения"
      subtitle={
        filter === "all"
          ? `${pinnedMessages.length} в списке`
          : `${filtered.length} из ${pinnedMessages.length}`
      }
      maxHeight="82%"
    >
      <SegmentedTabs<"all" | "global" | "personal">
        options={[
          { id: "all", label: "Все" },
          { id: "global", label: "Для всех" },
          { id: "personal", label: "Для меня" },
        ]}
        value={filter}
        onChange={setFilter}
        style={s.tabs}
      />

      <View style={[s.modalBody, { height: bodyHeight }]}>
        {filtered.length === 0 ? (
          <View style={s.emptyWrap}>
            <EmptyState
              icon="pin-outline"
              title="Нет закреплённых сообщений"
              description="В выбранной категории пока нет закреплённых сообщений."
            />
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.modalList}>
            {filtered.map((msg) => {
              const firstImg = msg.attachments?.find((a) => a.kind === "image");
              const firstAtt = msg.attachments?.[0];
              const thumbUri =
                firstImg && serverUrl && token
                  ? buildAuthAssetUrl(serverUrl, firstImg.url, token)
                  : null;
              const msgTopic =
                msg.topicId && topics?.length
                  ? topics.find((t) => t.id === msg.topicId)
                  : undefined;
              return (
                <Pressable
                  key={msg.id}
                  onPress={() => {
                    onJumpToMessage(msg.id);
                    onClose();
                  }}
                  style={s.pinCard}
                >
                  <View style={s.pinCardHeader}>
                    <Text style={s.pinSender} numberOfLines={1}>
                      {msg.senderName}
                    </Text>
                    <Text style={s.pinTime}>{formatShortDateTime(msg.createdAt)}</Text>
                  </View>
                  <View style={s.pinBodyRow}>
                    {thumbUri ? (
                      <Image source={{ uri: thumbUri }} style={s.pinThumb} />
                    ) : firstAtt ? (
                      <View style={s.pinAttBadge}>
                        <Ionicons
                          name={
                            firstAtt.kind === "video"
                              ? "videocam-outline"
                              : firstAtt.kind === "audio"
                                ? "mic-outline"
                                : "document-text-outline"
                          }
                          size={18}
                          color={colors.primary}
                        />
                      </View>
                    ) : null}
                    <Text style={[s.pinPreview, s.pinPreviewFlex]} numberOfLines={3}>
                      {formatMobilePreview(msg.type, msg.content, msg.deletedAt)}
                    </Text>
                  </View>
                  <View style={s.pinFooter}>
                    <View style={s.scopeBadges}>
                      {msg.pinnedAt ? (
                        <View style={[s.scopeBadge, { backgroundColor: colors.primarySurface }]}>
                          <Text style={[s.scopeBadgeTxt, { color: colors.primary }]}>Для всех</Text>
                        </View>
                      ) : null}
                      {msg.personalPinnedAt ? (
                        <View style={[s.scopeBadge, { backgroundColor: colors.surfaceAlt }]}>
                          <Text style={[s.scopeBadgeTxt, { color: colors.textSecondary }]}>
                            Для меня
                          </Text>
                        </View>
                      ) : null}
                      {msgTopic ? (
                        <View style={[s.scopeBadge, { backgroundColor: colors.surfaceAlt }]}>
                          <Text
                            style={[s.scopeBadgeTxt, { color: colors.textSecondary }]}
                            numberOfLines={1}
                          >
                            {msgTopic.iconEmoji} {msgTopic.title}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <View style={s.unpinBtns}>
                      {msg.pinnedAt && canPinForAll ? (
                        <Pressable onPress={() => onUnpinMessage(msg.id, "all")} style={s.unpinBtn}>
                          <Text style={s.unpinTxt}>Открепить у всех</Text>
                        </Pressable>
                      ) : null}
                      {msg.personalPinnedAt ? (
                        <Pressable
                          onPress={() => onUnpinMessage(msg.id, "self")}
                          style={s.unpinBtn}
                        >
                          <Text style={s.unpinTxt}>Убрать у себя</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>
    </ModalSheet>
  );
}

interface PinScopeModalProps {
  visible: boolean;
  canPinForAll: boolean;
  alreadyPinnedGlobal: boolean;
  alreadyPinnedPersonal: boolean;
  onClose: () => void;
  onSelectScope: (scope: PinScope, unpin: boolean) => void;
}

export function PinScopeModal({
  visible,
  canPinForAll,
  alreadyPinnedGlobal,
  alreadyPinnedPersonal,
  onClose,
  onSelectScope,
}: PinScopeModalProps) {
  const s = useStyles();
  return (
    <ModalSheet visible={visible} onClose={onClose} title="Закрепление сообщения" maxHeight="45%">
      <View style={s.scopeModalBody}>
        <Btn
          label={alreadyPinnedPersonal ? "Открепить для себя" : "Закрепить только для меня"}
          variant={alreadyPinnedPersonal ? "danger" : "secondary"}
          onPress={() => {
            onSelectScope("self", alreadyPinnedPersonal);
            onClose();
          }}
        />
        {canPinForAll ? (
          <Btn
            label={alreadyPinnedGlobal ? "Открепить для всех" : "Закрепить для всех участников"}
            variant={alreadyPinnedGlobal ? "danger" : "primary"}
            onPress={() => {
              onSelectScope("all", alreadyPinnedGlobal);
              onClose();
            }}
          />
        ) : null}
        <Btn label="Отмена" variant="ghost" onPress={onClose} />
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    shadowColor: "#000000",
    shadowOpacity: 0.06,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
    gap: 8,
  },
  bannerMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  segColumn: {
    width: 3,
    height: 30,
    justifyContent: "space-between",
    gap: 2,
  },
  segBar: {
    flex: 1,
    width: 3,
    borderRadius: 2,
    backgroundColor: c.surfaceBorder,
  },
  bannerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  bannerTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  bannerTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: c.primary,
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.primarySurface,
  },
  countPillTxt: { fontSize: 10.5, fontWeight: "700", color: c.primary },
  bannerThumb: { width: 32, height: 32, borderRadius: 6, backgroundColor: c.surfaceAlt },
  topicPill: {
    maxWidth: 130,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.surfaceAlt,
  },
  topicPillTxt: { fontSize: 10.5, fontWeight: "600", color: c.textSecondary },
  bannerPreview: {
    fontSize: 13,
    color: c.textSecondary,
    marginTop: 1,
  },
  bannerSender: { fontWeight: "600", color: c.text },
  listBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  tabs: { marginBottom: 10 },
  modalBody: { flexShrink: 1, minHeight: 0 },
  emptyWrap: { flex: 1, justifyContent: "center" },
  modalList: { gap: 8, paddingBottom: 16 },
  pinCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 6,
  },
  pinCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  pinSender: { fontSize: 13, fontWeight: "700", color: c.text, flex: 1 },
  pinTime: { fontSize: 11, color: c.textMuted },
  pinPreview: { fontSize: 14, color: c.textSecondary, lineHeight: 19 },
  pinBodyRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  pinPreviewFlex: { flex: 1 },
  pinThumb: { width: 42, height: 42, borderRadius: 8, backgroundColor: c.surfaceAlt },
  pinAttBadge: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  pinFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 2,
    flexWrap: "wrap",
  },
  scopeBadges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  scopeBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  scopeBadgeTxt: { fontSize: 11, fontWeight: "600" },
  unpinBtns: { flexDirection: "row", gap: 6 },
  unpinBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.dangerSurface,
  },
  unpinTxt: { fontSize: 11, fontWeight: "600", color: c.danger },
  scopeModalBody: { gap: 10, paddingBottom: 8 },
}));
