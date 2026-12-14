import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type BulkExchangeMailAction,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSort,
  groupMailMessagesIntoThreads,
  type MailThreadGroup,
} from "@lsm/shared/client";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { MobileMailDensity } from "../../storage";
import { useAppTheme } from "../../theme";
import { ActionSheet, type ActionSheetItem, Btn, createThemedStyles, SearchBar } from "../../ui";

export function buildMailThreadList(
  messages: ExchangeMailMessageDTO[],
  groupByConversation: boolean,
  sort: ExchangeMailSort,
): MailThreadGroup[] {
  if (groupByConversation) {
    return groupMailMessagesIntoThreads(messages, sort);
  }
  const ordered = [...messages].sort((a, b) => {
    const diff = Date.parse(a.receivedAt) - Date.parse(b.receivedAt);
    return sort === "oldest" ? diff : -diff;
  });
  return ordered.map((m) => {
    const label = m.fromName || m.fromEmail || "";
    return {
      threadKey: `msg:${m.id}`,
      messages: [m],
      latest: m,
      unreadCount: m.isRead ? 0 : 1,
      isFlagged: m.isFlagged,
      hasAttachments: m.hasAttachments,
      hasHighImportance: m.importance === "high",
      participants: label ? [label] : [],
      participantsSummary: label,
    };
  });
}

export function MailListActionSheets({
  folder,
  folderTitle,
  folders,
  selectedCount,
  folderMenuOpen,
  bulkMoveOpen,
  confirmEmptyOpen,
  confirmBulkHardDelete,
  onCloseFolderMenu,
  onCloseBulkMove,
  onOpenConfirmEmpty,
  onCloseConfirmEmpty,
  onCloseBulkHardDelete,
  onMarkFolderReadAll,
  onEmptyFolder,
  onRunBulk,
}: {
  folder: ExchangeMailFolder;
  folderTitle: string;
  folders: ExchangeMailFolderDTO[];
  selectedCount: number;
  folderMenuOpen: boolean;
  bulkMoveOpen: boolean;
  confirmEmptyOpen: boolean;
  confirmBulkHardDelete: boolean;
  onCloseFolderMenu: () => void;
  onCloseBulkMove: () => void;
  onOpenConfirmEmpty: () => void;
  onCloseConfirmEmpty: () => void;
  onCloseBulkHardDelete: () => void;
  onMarkFolderReadAll: () => Promise<void>;
  onEmptyFolder: (target: "deleteditems" | "junkemail") => Promise<void>;
  onRunBulk: (action: BulkExchangeMailAction, targetFolder?: ExchangeMailFolder) => void;
}) {
  const folderActions: ActionSheetItem[] = [
    {
      label: "Отметить все прочитанными",
      icon: "checkmark-done-outline",
      onPress: () => {
        void onMarkFolderReadAll();
      },
    },
    ...(folder === "deleteditems" || folder === "junkemail"
      ? [
          {
            label: folder === "deleteditems" ? "Очистить корзину" : "Очистить спам",
            icon: "trash-outline" as const,
            tone: "danger" as const,
            onPress: onOpenConfirmEmpty,
          },
        ]
      : []),
  ];

  const moveItems: ActionSheetItem[] = folders
    .filter((f) => f.id !== folder)
    .map((f) => ({
      label: f.name,
      icon: "folder-outline",
      onPress: () => onRunBulk("move", f.id),
    }));

  return (
    <>
      <ActionSheet
        visible={folderMenuOpen}
        onClose={onCloseFolderMenu}
        title={`Папка: ${folderTitle}`}
        items={folderActions}
        asModal
      />
      <ActionSheet
        visible={bulkMoveOpen}
        onClose={onCloseBulkMove}
        title={`Переместить (${selectedCount}) в папку`}
        items={moveItems}
        asModal
      />
      <ActionSheet
        visible={confirmEmptyOpen}
        onClose={onCloseConfirmEmpty}
        title={folder === "deleteditems" ? "Очистить корзину?" : "Очистить спам?"}
        subtitle="Все письма в папке будут удалены безвозвратно."
        asModal
        items={[
          {
            label: "Удалить все безвозвратно",
            icon: "trash",
            tone: "danger",
            onPress: () => {
              if (folder === "deleteditems" || folder === "junkemail") {
                void onEmptyFolder(folder);
              }
            },
          },
        ]}
      />
      <ActionSheet
        visible={confirmBulkHardDelete}
        onClose={onCloseBulkHardDelete}
        title={`Удалить навсегда (${selectedCount})?`}
        subtitle="Выбранные письма в корзине нельзя будет восстановить."
        asModal
        items={[
          {
            label: "Удалить безвозвратно",
            icon: "trash",
            tone: "danger",
            onPress: () => onRunBulk("delete"),
          },
        ]}
      />
    </>
  );
}

const SEARCH_OPERATORS = [
  "from:",
  "to:",
  "subject:",
  "has:attachment",
  "is:unread",
  "is:flagged",
] as const;

const FILTER_PILLS: ReadonlyArray<{ value: ExchangeMailFilter; label: string }> = [
  { value: "all", label: "Все" },
  { value: "unread", label: "Непрочитанные" },
  { value: "flagged", label: "С флажком" },
  { value: "attachments", label: "С вложениями" },
];

export interface MailSearchBarProps {
  search: string;
  onChangeSearch: (q: string) => void;
  searchAllFolders: boolean;
  onToggleSearchAllFolders: () => void;
  onSearchServer: () => void;
  serverSearching: boolean;
  filter: ExchangeMailFilter;
  onChangeFilter: (f: ExchangeMailFilter) => void;
  sort: ExchangeMailSort;
  onToggleSort: () => void;
  groupByConversation: boolean;
  onToggleThreading: () => void;
  density: MobileMailDensity;
  onToggleDensity: () => void;
  onOpenFolderActions: () => void;
}

export function MailSearchBar({
  search,
  onChangeSearch,
  searchAllFolders,
  onToggleSearchAllFolders,
  onSearchServer,
  serverSearching,
  filter,
  onChangeFilter,
  sort,
  onToggleSort,
  groupByConversation,
  onToggleThreading,
  density,
  onToggleDensity,
  onOpenFolderActions,
}: MailSearchBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const appendOperator = (op: string) => {
    const trimmed = search.trimEnd();
    if (trimmed.toLowerCase().includes(op)) return;
    onChangeSearch(trimmed ? `${trimmed} ${op}` : op);
  };

  return (
    <View style={s.root}>
      <View style={s.searchRow}>
        <SearchBar
          value={search}
          onChangeText={onChangeSearch}
          placeholder="Поиск писем (from:, subject:, has:attachment)..."
          style={s.flex1}
          testID="mail-search-input"
        />
        <Pressable
          onPress={onToggleSearchAllFolders}
          style={[s.scopeChip, searchAllFolders && s.chipActive]}
          accessibilityLabel="Искать во всех папках"
        >
          <Text style={[s.scopeText, searchAllFolders && s.chipTextActive]}>Везде</Text>
        </Pressable>
      </View>

      {search.trim().length > 0 ? (
        <View style={s.serverRow}>
          <Btn
            label="Искать на сервере Exchange"
            icon="cloud-outline"
            size="xs"
            variant="secondary"
            loading={serverSearching}
            onPress={onSearchServer}
            fullWidth
          />
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.chipsRow}
      >
        {SEARCH_OPERATORS.map((op) => (
          <Pressable key={op} onPress={() => appendOperator(op)} style={s.opChip}>
            <Text style={s.opChipText}>{op}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={s.controlsBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.pillsRow}
        >
          {FILTER_PILLS.map((p) => {
            const active = filter === p.value;
            return (
              <Pressable
                key={p.value}
                onPress={() => onChangeFilter(p.value)}
                style={[s.filterPill, active && s.chipActive]}
              >
                <Text style={[s.filterText, active && s.chipTextActive]}>{p.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={s.toolsRow}>
          <Pressable onPress={onToggleSort} style={s.toolBtn} accessibilityLabel="Сортировка">
            <Ionicons
              name={sort === "newest" ? "arrow-down" : "arrow-up"}
              size={14}
              color={colors.textMuted}
            />
          </Pressable>
          <Pressable
            onPress={onToggleThreading}
            style={[s.toolBtn, groupByConversation && s.chipActive]}
            accessibilityLabel="Группировать в цепочки"
          >
            <Ionicons
              name="git-branch-outline"
              size={14}
              color={groupByConversation ? colors.accent : colors.textMuted}
            />
          </Pressable>
          <Pressable
            onPress={onToggleDensity}
            style={s.toolBtn}
            accessibilityLabel="Плотность списка"
          >
            <Ionicons
              name={density === "compact" ? "reorder-four-outline" : "reorder-three-outline"}
              size={15}
              color={colors.textMuted}
            />
          </Pressable>
          <Pressable
            onPress={onOpenFolderActions}
            style={s.toolBtn}
            accessibilityLabel="Действия с папкой"
          >
            <Ionicons name="ellipsis-horizontal" size={15} color={colors.textMuted} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
    gap: 7,
  },
  flex1: { flex: 1 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  serverRow: { flexDirection: "row" },
  scopeChip: {
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  scopeText: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  chipsRow: { flexDirection: "row", gap: 6 },
  opChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  opChipText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  controlsBar: { flexDirection: "row", alignItems: "center", gap: 6 },
  pillsRow: { flexDirection: "row", gap: 6, flexGrow: 1 },
  filterPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  filterText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  chipTextActive: { color: colors.accent, fontWeight: "700" },
  toolsRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  toolBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
}));
