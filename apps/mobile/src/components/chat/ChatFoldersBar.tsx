import { Ionicons } from "@expo/vector-icons";
import type { ChatFolderDTO, ConversationSummaryDTO } from "@lsm/shared/client";
import { type ComponentProps, memo, useEffect, useMemo, useRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { computeChipScrollX } from "../../lib/mobileChatTelegramHelpers";
import { doesConversationMatchFolder } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

export function getFolderIoniconName(icon: string | null | undefined): IoniconName {
  switch (icon) {
    case "briefcase":
      return "briefcase-outline";
    case "megaphone":
      return "megaphone-outline";
    case "users":
      return "people-outline";
    case "star":
      return "star-outline";
    case "bookmark":
      return "bookmark-outline";
    case "code":
      return "code-slash-outline";
    case "flame":
      return "flame-outline";
    default:
      return "folder-outline";
  }
}

interface ChatFoldersBarProps {
  folders: ChatFolderDTO[];
  conversations: ConversationSummaryDTO[];
  activeFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: () => void;
  onEditFolder: (folder: ChatFolderDTO) => void;
}

export const ChatFoldersBar = memo(function ChatFoldersBar({
  folders,
  conversations,
  activeFolderId,
  onSelectFolder,
  onCreateFolder,
  onEditFolder,
}: ChatFoldersBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const scrollRef = useRef<ScrollView>(null);
  const viewportW = useRef(0);
  const chipLayouts = useRef(new Map<string, { x: number; width: number }>());

  useEffect(() => {
    const chip = chipLayouts.current.get(activeFolderId ?? "__all__");
    if (!chip) return;
    scrollRef.current?.scrollTo({
      x: computeChipScrollX(chip.x, chip.width, viewportW.current),
      animated: true,
    });
  }, [activeFolderId]);

  const stats = useMemo(() => {
    const activeConvs = conversations.filter((c) => !c.isArchived);
    const hasUnread = (c: ConversationSummaryDTO) => c.unreadCount > 0 || Boolean(c.markedUnread);
    const totalUnread = activeConvs.reduce((acc, c) => acc + (hasUnread(c) ? 1 : 0), 0);
    const byFolder = new Map<string, { count: number; unread: number }>();
    for (const folder of folders) {
      let count = 0;
      let unread = 0;
      for (const conv of activeConvs) {
        if (doesConversationMatchFolder(conv, folder)) {
          count += 1;
          if (hasUnread(conv)) unread += 1;
        }
      }
      byFolder.set(folder.id, { count, unread });
    }
    return { totalCount: activeConvs.length, totalUnread, byFolder };
  }, [conversations, folders]);

  if (folders.length === 0) return null;

  return (
    <View style={s.wrap}>
      <ScrollView
        ref={scrollRef}
        onLayout={(e) => {
          viewportW.current = e.nativeEvent.layout.width;
        }}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.scrollContent}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Все чаты"
          onPress={() => onSelectFolder(null)}
          onLayout={(e) => chipLayouts.current.set("__all__", e.nativeEvent.layout)}
          style={[s.tab, activeFolderId === null && s.tabActive]}
        >
          <Ionicons
            name="chatbubbles-outline"
            size={14}
            color={activeFolderId === null ? colors.primaryText : colors.textSecondary}
          />
          <Text style={[s.tabLabel, activeFolderId === null && s.tabLabelActive]}>Все</Text>
          {stats.totalUnread > 0 ? (
            <View style={[s.badge, activeFolderId === null ? s.badgeActive : s.badgeUnread]}>
              <Text style={[s.badgeTxt, activeFolderId === null && s.badgeTxtActive]}>
                {stats.totalUnread > 99 ? "99+" : stats.totalUnread}
              </Text>
            </View>
          ) : stats.totalCount > 0 ? (
            <Text style={[s.countTxt, activeFolderId === null && s.countTxtActive]}>
              {stats.totalCount}
            </Text>
          ) : null}
        </Pressable>

        {folders.map((folder) => {
          const isActive = activeFolderId === folder.id;
          const info = stats.byFolder.get(folder.id) ?? { count: 0, unread: 0 };
          return (
            <View
              key={folder.id}
              onLayout={(e) => chipLayouts.current.set(folder.id, e.nativeEvent.layout)}
              style={[s.tab, isActive && s.tabActive]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Папка ${folder.name}`}
                onPress={() => onSelectFolder(folder.id)}
                onLongPress={() => onEditFolder(folder)}
                style={s.tabMainPress}
              >
                <Ionicons
                  name={getFolderIoniconName(folder.icon)}
                  size={14}
                  color={isActive ? colors.primaryText : colors.textSecondary}
                />
                <Text style={[s.tabLabel, isActive && s.tabLabelActive]} numberOfLines={1}>
                  {folder.name}
                </Text>
                {info.unread > 0 ? (
                  <View style={[s.badge, isActive ? s.badgeActive : s.badgeUnread]}>
                    <Text style={[s.badgeTxt, isActive && s.badgeTxtActive]}>
                      {info.unread > 99 ? "99+" : info.unread}
                    </Text>
                  </View>
                ) : info.count > 0 ? (
                  <Text style={[s.countTxt, isActive && s.countTxtActive]}>{info.count}</Text>
                ) : null}
              </Pressable>
              {isActive ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Редактировать папку ${folder.name}`}
                  hitSlop={6}
                  onPress={() => onEditFolder(folder)}
                  style={s.editPencilBtn}
                >
                  <Ionicons name="pencil" size={12} color={colors.primaryText} />
                </Pressable>
              ) : null}
            </View>
          );
        })}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Создать папку"
          onPress={onCreateFolder}
          style={s.addTab}
        >
          <Ionicons name="add" size={15} color={colors.primary} />
          <Text style={s.addLabel}>Папка</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  wrap: {
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    backgroundColor: c.bg,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    alignItems: "center",
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    maxWidth: 200,
  },
  tabActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accent,
  },
  tabMainPress: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: c.textSecondary,
    flexShrink: 1,
  },
  tabLabelActive: {
    color: c.primaryText,
  },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeUnread: {
    backgroundColor: c.accentFill,
  },
  badgeActive: {
    backgroundColor: c.accentFill,
  },
  badgeTxt: {
    fontSize: 10,
    fontWeight: "700",
    color: "#ffffff",
  },
  badgeTxtActive: {
    color: "#ffffff",
  },
  countTxt: {
    fontSize: 11,
    fontWeight: "600",
    color: c.textMuted,
  },
  countTxtActive: {
    color: c.primaryText,
  },
  editPencilBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: c.accentSoft,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 2,
  },
  addTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  addLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: c.primary,
  },
}));
