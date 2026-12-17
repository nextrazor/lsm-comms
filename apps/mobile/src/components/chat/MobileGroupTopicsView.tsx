import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationTopicDTO,
  canEditTopic,
  formatSmartConversationTime,
  formatUnreadBadge,
  isSystemMessagePreview,
  isTopicMuted,
  TOPIC_COLOR_PRESETS,
  TOPIC_ICON_PRESETS,
  type TopicPermissions,
} from "@lsm/shared/client";
import { useState } from "react";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatMobilePreview } from "../../chatUtils";
import { buildTopicMenuActions } from "../../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../../theme";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  createThemedStyles,
  EmptyState,
  FormField,
  hapticLight,
  hapticMedium,
  ModalSheet,
} from "../../ui";

interface MobileGroupTopicsViewProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  conversationMuted?: boolean;
  topics: ConversationTopicDTO[];
  loading: boolean;
  /** Load failure for the topics list; renders a retry state instead of an empty list. */
  error?: string | null;
  /** Shared `getTopicPermissions` result (member role + platform role + posting rights). */
  perms: TopicPermissions;
  currentUserId: string;
  onOpenTopic: (topic: ConversationTopicDTO) => void;
  onTopicChanged: (topic: ConversationTopicDTO) => void;
  onTopicDeleted: (topicId: string) => void;
  onToggleTopicMute?: (topic: ConversationTopicDTO) => Promise<void>;
  onRefresh: () => void;
  onError: (msg: string) => void;
}

interface EditorState {
  topic: ConversationTopicDTO | null;
  title: string;
  iconEmoji: string;
  iconColor: string;
}

const NEW_TOPIC: EditorState = {
  topic: null,
  title: "",
  iconEmoji: TOPIC_ICON_PRESETS[0],
  iconColor: TOPIC_COLOR_PRESETS[0],
};

function formatTopicPreview(last: ConversationTopicDTO["lastMessage"]): string {
  if (!last) return "Нет сообщений";
  const preview = formatMobilePreview(last.type, last.content);
  // System/call events carry no human author: no "LSM.Comms:" prefix (Web parity).
  return isSystemMessagePreview(last.senderRole, last.type)
    ? preview
    : `${last.senderName}: ${preview}`;
}

/**
 * Forum Topics list: General stays pinned first. Any member who can post creates topics and
 * edits their own; moderators pin/close/edit any topic; deleting stays owner/admin/platform admin.
 */
export function MobileGroupTopicsView(p: MobileGroupTopicsViewProps) {
  const { canCreate, canModerate } = p.perms;
  const canEdit = (topic: ConversationTopicDTO) => canEditTopic(topic, p.perms, p.currentUserId);
  const { colors } = useAppTheme();
  const s = useStyles();
  const [menuTopic, setMenuTopic] = useState<ConversationTopicDTO | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);

  const patchTopic = async (
    topic: ConversationTopicDTO,
    body: { isPinned?: boolean; isClosed?: boolean },
  ) => {
    try {
      const res = await mobileApi.updateTopic(
        p.serverUrl,
        p.token,
        p.conversationId,
        topic.id,
        body,
      );
      p.onTopicChanged(res.topic);
    } catch (e) {
      p.onError(e instanceof Error ? e.message : "Не удалось обновить тему");
    }
  };

  const confirmDelete = (topic: ConversationTopicDTO) =>
    Alert.alert("Удалить тему?", `«${topic.title}» и её сообщения будут удалены.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .deleteTopic(p.serverUrl, p.token, p.conversationId, topic.id)
            .then(() => p.onTopicDeleted(topic.id))
            .catch((e) => p.onError(e instanceof Error ? e.message : "Не удалось удалить тему"));
        },
      },
    ]);

  const saveEditor = async () => {
    if (!editor?.title.trim()) return;
    setSaving(true);
    try {
      const body = {
        title: editor.title.trim(),
        iconEmoji: editor.iconEmoji,
        iconColor: editor.iconColor,
      };
      const created = !editor.topic;
      const res = editor.topic
        ? await mobileApi.updateTopic(p.serverUrl, p.token, p.conversationId, editor.topic.id, body)
        : await mobileApi.createTopic(p.serverUrl, p.token, p.conversationId, body);
      p.onTopicChanged(res.topic);
      setEditor(null);
      if (created) p.onOpenTopic(res.topic);
    } catch (e) {
      p.onError(e instanceof Error ? e.message : "Не удалось сохранить тему");
    } finally {
      setSaving(false);
    }
  };

  const menuItems: ActionSheetItem[] = menuTopic
    ? buildTopicMenuActions(
        menuTopic,
        p.perms,
        canEdit(menuTopic),
        Boolean(p.onToggleTopicMute),
      ).map((key) => {
        if (key === "mute") {
          const muted = isTopicMuted(menuTopic);
          return {
            label: muted ? "Включить уведомления" : "Отключить уведомления",
            icon: (muted ? "notifications-outline" : "notifications-off-outline") as
              | "notifications-outline"
              | "notifications-off-outline",
            onPress: () => void p.onToggleTopicMute?.(menuTopic),
          };
        }
        if (key === "edit") {
          return {
            label: "Изменить",
            icon: "create-outline" as const,
            onPress: () =>
              setEditor({
                topic: menuTopic,
                title: menuTopic.title,
                iconEmoji: menuTopic.iconEmoji,
                iconColor: menuTopic.iconColor,
              }),
          };
        }
        if (key === "pin") {
          return {
            label: menuTopic.isPinned ? "Открепить" : "Закрепить",
            icon: (menuTopic.isPinned ? "pin" : "pin-outline") as "pin" | "pin-outline",
            onPress: () => void patchTopic(menuTopic, { isPinned: !menuTopic.isPinned }),
          };
        }
        if (key === "close") {
          return {
            label: menuTopic.isClosed ? "Открыть тему" : "Закрыть тему",
            icon: (menuTopic.isClosed ? "lock-open-outline" : "lock-closed-outline") as
              | "lock-open-outline"
              | "lock-closed-outline",
            onPress: () => void patchTopic(menuTopic, { isClosed: !menuTopic.isClosed }),
          };
        }
        return {
          label: "Удалить",
          icon: "trash-outline" as const,
          tone: "danger" as const,
          onPress: () => confirmDelete(menuTopic),
        };
      })
    : [];

  return (
    <View style={s.root}>
      <FlatList
        data={p.topics}
        keyExtractor={(t) => t.id}
        refreshing={p.loading}
        onRefresh={p.onRefresh}
        contentContainerStyle={s.list}
        ListEmptyComponent={
          p.loading ? null : p.error ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="Не удалось загрузить темы"
              description={p.error}
              actionLabel="Повторить"
              onAction={p.onRefresh}
            />
          ) : (
            <EmptyState
              icon="chatbubbles-outline"
              title="Тем пока нет"
              description="Создайте первую тему обсуждения."
            />
          )
        }
        renderItem={({ item }) => {
          const muted = isTopicMuted(item);
          const hasMenu = Boolean(p.onToggleTopicMute) || canModerate || canEdit(item);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Тема ${item.title}`}
              onPress={() => {
                hapticLight();
                p.onOpenTopic(item);
              }}
              onLongPress={
                hasMenu
                  ? () => {
                      hapticMedium();
                      setMenuTopic(item);
                    }
                  : undefined
              }
              style={({ pressed }) => [s.row, pressed && s.rowPressed]}
            >
              <View
                style={[
                  s.icon,
                  { backgroundColor: `${item.iconColor}33`, borderColor: item.iconColor },
                ]}
              >
                <Text style={s.iconEmoji}>{item.iconEmoji}</Text>
              </View>
              <View style={s.center}>
                <View style={s.titleRow}>
                  <View style={s.titleMain}>
                    <Text style={s.title} numberOfLines={1}>
                      {item.title}
                    </Text>
                    {item.isGeneral ? (
                      <Ionicons name="star" size={12} color={colors.warning} />
                    ) : item.isPinned ? (
                      <Ionicons name="pin" size={12} color={colors.textMuted} />
                    ) : null}
                    {item.isClosed ? (
                      <Ionicons name="lock-closed" size={12} color={colors.textMuted} />
                    ) : null}
                    {muted ? (
                      <Ionicons name="notifications-off" size={12} color={colors.textMuted} />
                    ) : null}
                  </View>
                  {item.lastMessageAt ? (
                    <Text style={s.time}>{formatSmartConversationTime(item.lastMessageAt)}</Text>
                  ) : null}
                </View>
                <View style={s.previewRow}>
                  <Text style={s.preview} numberOfLines={1}>
                    {formatTopicPreview(item.lastMessage)}
                  </Text>
                  {item.unreadCount > 0 ? (
                    <View style={[s.badge, (muted || p.conversationMuted) && s.badgeMuted]}>
                      <Text style={s.badgeTxt}>{formatUnreadBadge(item.unreadCount)}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
              {hasMenu ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Действия для темы ${item.title}`}
                  hitSlop={8}
                  onPress={() => {
                    hapticMedium();
                    setMenuTopic(item);
                  }}
                  style={({ pressed }) => [s.moreBtn, pressed && { opacity: 0.65 }]}
                >
                  <Ionicons name="ellipsis-horizontal" size={17} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </Pressable>
          );
        }}
      />

      {canCreate ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Создать тему"
          onPress={() => setEditor(NEW_TOPIC)}
          style={s.fab}
        >
          <Ionicons name="add" size={26} color="#ffffff" />
        </Pressable>
      ) : null}

      <ActionSheet
        visible={Boolean(menuTopic)}
        onClose={() => setMenuTopic(null)}
        title={menuTopic?.title}
        items={menuItems}
        asModal
      />

      <ModalSheet
        visible={Boolean(editor)}
        onClose={() => setEditor(null)}
        dirty={Boolean(
          editor &&
            (editor.topic
              ? editor.title !== editor.topic.title ||
                editor.iconEmoji !== editor.topic.iconEmoji ||
                editor.iconColor !== editor.topic.iconColor
              : editor.title.trim().length > 0 ||
                editor.iconEmoji !== NEW_TOPIC.iconEmoji ||
                editor.iconColor !== NEW_TOPIC.iconColor),
        )}
        title={editor?.topic ? "Изменить тему" : "Новая тема"}
        footer={
          <Btn
            label={editor?.topic ? "Сохранить" : "Создать"}
            loading={saving}
            disabled={!editor?.title.trim()}
            fullWidth
            onPress={() => void saveEditor()}
          />
        }
      >
        {editor ? (
          <View style={s.editor}>
            <FormField
              label="Название"
              value={editor.title}
              maxLength={80}
              onChangeText={(title) => setEditor({ ...editor, title })}
              placeholder="Например: Релизы"
            />
            <Text style={s.fieldLabel}>Иконка</Text>
            <View style={s.presetGrid}>
              {TOPIC_ICON_PRESETS.map((emoji) => (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={`Иконка ${emoji}`}
                  onPress={() => setEditor({ ...editor, iconEmoji: emoji })}
                  style={[s.presetCell, editor.iconEmoji === emoji && s.presetCellActive]}
                >
                  <Text style={s.iconEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={s.fieldLabel}>Цвет</Text>
            <View style={s.presetGrid}>
              {TOPIC_COLOR_PRESETS.map((color) => (
                <Pressable
                  key={color}
                  accessibilityRole="button"
                  accessibilityLabel={`Цвет ${color}`}
                  onPress={() => setEditor({ ...editor, iconColor: color })}
                  style={[
                    s.colorDot,
                    { backgroundColor: color },
                    editor.iconColor === color && s.colorDotActive,
                  ]}
                />
              ))}
            </View>
          </View>
        ) : null}
      </ModalSheet>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { flex: 1, backgroundColor: c.bg },
  list: { paddingBottom: 96, flexGrow: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: c.rowSeparator,
  },
  rowPressed: { backgroundColor: c.tintStrong },
  icon: {
    width: 46,
    height: 46,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  iconEmoji: { fontSize: 22 },
  center: { flex: 1, minWidth: 0, gap: 3 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  titleMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 15, fontWeight: "700", color: c.text, flexShrink: 1 },
  previewRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  preview: { flex: 1, fontSize: 13, color: c.textSecondary },
  time: { fontSize: 11, color: c.textMuted },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeMuted: { backgroundColor: c.textDim },
  badgeTxt: { fontSize: 11, fontWeight: "700", color: "#ffffff" },
  moreBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  fab: {
    position: "absolute",
    right: 16,
    bottom: 20,
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
  },
  editor: { gap: 12, paddingBottom: 8 },
  fieldLabel: { fontSize: 12, fontWeight: "700", color: c.textMuted, textTransform: "uppercase" },
  presetGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  presetCell: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: "transparent",
  },
  presetCellActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  colorDot: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: "transparent" },
  colorDotActive: { borderColor: c.text },
}));
