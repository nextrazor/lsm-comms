import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatWhiteboardTrashCountdown,
  WHITEBOARD_TEMPLATES_META,
  WHITEBOARD_TRASH_RETENTION_DAYS,
  type WhiteboardFolderDTO,
  type WhiteboardListScope,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatShortDateTime, RADII, SPACING, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, SearchBar, SegmentedTabs } from "../../ui";
import { MOBILE_WB_FOLDER_COLOR_HEX } from "./WhiteboardFolderModals";

export function MobileWhiteboardsToolbar({
  isTrash,
  boardsCount,
  trashCount,
  search,
  scope,
  folders,
  selectedFolderId,
  onSearchChange,
  onScopeChange,
  onSelectFolder,
  onEditFolder,
  onCreateFolder,
  onOpenCreateBoard,
  onQuickCreateTemplate,
  onEmptyTrash,
}: {
  isTrash: boolean;
  boardsCount: number;
  trashCount: number;
  search: string;
  scope: WhiteboardListScope;
  folders: WhiteboardFolderDTO[];
  selectedFolderId: string | null;
  onSearchChange: (q: string) => void;
  onScopeChange: (s: WhiteboardListScope) => void;
  onSelectFolder: (folderId: string | null) => void;
  onEditFolder: (folder: WhiteboardFolderDTO) => void;
  onCreateFolder: () => void;
  onOpenCreateBoard: () => void;
  onQuickCreateTemplate: (tpl: WhiteboardTemplateId, title: string) => void;
  onEmptyTrash: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View style={s.toolbar}>
      <View style={s.topRow}>
        <Text style={s.heading}>{isTrash ? "Корзина досок" : "Доски"}</Text>
        <View style={s.topActions}>
          {isTrash ? (
            boardsCount > 0 ? (
              <Btn
                size="sm"
                variant="danger"
                icon="trash-outline"
                label="Очистить"
                onPress={onEmptyTrash}
              />
            ) : null
          ) : (
            <>
              <Pressable
                onPress={onCreateFolder}
                accessibilityLabel="Создать папку"
                style={[
                  s.iconActionBtn,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.border },
                ]}
              >
                <Ionicons name="folder-open-outline" size={16} color={colors.text} />
              </Pressable>
              <Btn
                size="sm"
                variant="primary"
                icon="add"
                label="Новая"
                onPress={onOpenCreateBoard}
              />
            </>
          )}
        </View>
      </View>
      <SearchBar
        value={search}
        onChangeText={onSearchChange}
        placeholder={isTrash ? "Поиск в корзине..." : "Поиск досок..."}
        onClear={() => onSearchChange("")}
      />
      <SegmentedTabs
        value={scope}
        onChange={onScopeChange}
        options={[
          { id: "all", label: "Все" },
          { id: "standalone", label: "Отдельные" },
          { id: "meeting", label: "Встречи" },
          { id: "trash", label: trashCount > 0 ? `Корзина (${trashCount})` : "Корзина" },
        ]}
      />
      {isTrash ? (
        <View style={[s.trashBanner, { backgroundColor: colors.dangerSurface }]}>
          <Ionicons name="time-outline" size={14} color={colors.dangerText} />
          <Text style={[s.trashBannerTxt, { color: colors.dangerText }]}>
            Доски удаляются автоматически через {WHITEBOARD_TRASH_RETENTION_DAYS} дней
          </Text>
        </View>
      ) : (
        <>
          <MobileWhiteboardFolderStrip
            folders={folders}
            selectedFolderId={selectedFolderId}
            onSelectFolder={onSelectFolder}
            onEditFolder={onEditFolder}
            onCreateFolder={onCreateFolder}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.chipRow}
          >
            {WHITEBOARD_TEMPLATES_META.map((tpl) => (
              <Pressable
                key={tpl.id}
                onPress={() => onQuickCreateTemplate(tpl.id, tpl.title)}
                style={[
                  s.tplChip,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.border },
                ]}
              >
                <Text style={s.chipTxt}>+ {tpl.title}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}
    </View>
  );
}

function MobileWhiteboardFolderStrip({
  folders,
  selectedFolderId,
  onSelectFolder,
  onEditFolder,
  onCreateFolder,
}: {
  folders: WhiteboardFolderDTO[];
  selectedFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onEditFolder: (folder: WhiteboardFolderDTO) => void;
  onCreateFolder: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
      <Pressable
        onPress={() => onSelectFolder(null)}
        style={[
          s.folderChip,
          {
            borderColor: selectedFolderId === null ? colors.primary : colors.border,
            backgroundColor:
              selectedFolderId === null ? colors.primarySurface : colors.surfaceSubtle,
          },
        ]}
      >
        <Text style={[s.chipTxt, selectedFolderId === null && { color: colors.primary }]}>
          Все папки
        </Text>
      </Pressable>

      {folders.length > 0 ? (
        <Pressable
          onPress={() => onSelectFolder("unfiled")}
          style={[
            s.folderChip,
            {
              borderColor: selectedFolderId === "unfiled" ? colors.primary : colors.border,
              backgroundColor:
                selectedFolderId === "unfiled" ? colors.primarySurface : colors.surfaceSubtle,
            },
          ]}
        >
          <Text style={[s.chipTxt, selectedFolderId === "unfiled" && { color: colors.primary }]}>
            Без папки
          </Text>
        </Pressable>
      ) : null}

      {folders.map((f) => {
        const active = selectedFolderId === f.id;
        const dotHex = MOBILE_WB_FOLDER_COLOR_HEX[f.color] ?? MOBILE_WB_FOLDER_COLOR_HEX.sky;
        return (
          <Pressable
            key={f.id}
            onPress={() => onSelectFolder(f.id)}
            onLongPress={() => onEditFolder(f)}
            style={[
              s.folderChip,
              {
                borderColor: active ? colors.primary : colors.border,
                backgroundColor: active ? colors.primarySurface : colors.surfaceSubtle,
              },
            ]}
          >
            <View style={[s.folderDot, { backgroundColor: dotHex }]} />
            <Text style={[s.chipTxt, active && { color: colors.primary }]}>
              {f.name} ({f.boardCount})
            </Text>
            {active ? (
              <Pressable onPress={() => onEditFolder(f)} hitSlop={6}>
                <Ionicons name="pencil-outline" size={12} color={colors.primary} />
              </Pressable>
            ) : null}
          </Pressable>
        );
      })}

      <Pressable
        onPress={onCreateFolder}
        style={[
          s.folderChip,
          { borderColor: colors.border, backgroundColor: colors.surfaceSubtle },
        ]}
      >
        <Text style={s.chipTxt}>+ Папка</Text>
      </Pressable>
    </ScrollView>
  );
}

export function MobileWhiteboardCard({
  item,
  isTrash,
  onOpen,
  onMoveFolder,
  onDelete,
  onRestore,
  onPermanentDelete,
}: {
  item: WhiteboardSummaryDTO;
  isTrash: boolean;
  onOpen: (board: WhiteboardSummaryDTO) => void;
  onMoveFolder: (board: WhiteboardSummaryDTO) => void;
  onDelete: (board: WhiteboardSummaryDTO) => void;
  onRestore: (board: WhiteboardSummaryDTO) => void;
  onPermanentDelete: (board: WhiteboardSummaryDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (isTrash) {
    return (
      <View style={s.card}>
        <View style={s.cardTop}>
          <Text numberOfLines={1} style={[s.cardTitle, { color: colors.textSecondary }]}>
            {item.title}
          </Text>
          <Badge tone="danger" label={formatWhiteboardTrashCountdown(item.daysUntilPurge ?? 0)} />
        </View>
        <Text style={s.metaTxt}>
          {item.elementCount} эл.
          {item.deletedAt ? ` · Удалена ${formatShortDateTime(item.deletedAt)}` : ""}
        </Text>
        <View style={s.trashCardActions}>
          <Btn
            size="sm"
            variant="primary"
            icon="refresh-outline"
            label="Восстановить"
            onPress={() => onRestore(item)}
          />
          <Btn
            size="sm"
            variant="danger"
            icon="trash-outline"
            label="Удалить сейчас"
            onPress={() => onPermanentDelete(item)}
          />
        </View>
      </View>
    );
  }

  return (
    <Pressable
      onPress={() => onOpen(item)}
      style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }]}
    >
      <View style={s.cardTop}>
        <Text numberOfLines={1} style={s.cardTitle}>
          {item.title}
        </Text>
        <Badge
          tone={item.scope === "meeting" ? "accent" : "neutral"}
          label={item.scope === "meeting" ? "Встреча" : "Доска"}
        />
      </View>
      {item.folderName ? (
        <View style={s.cardFolderTag}>
          <View
            style={[
              s.folderDot,
              {
                backgroundColor:
                  MOBILE_WB_FOLDER_COLOR_HEX[item.folderColor ?? "sky"] ??
                  MOBILE_WB_FOLDER_COLOR_HEX.sky,
              },
            ]}
          />
          <Text numberOfLines={1} style={s.cardFolderTxt}>
            {item.folderName}
          </Text>
        </View>
      ) : null}
      <View style={s.cardBottom}>
        <Text style={s.metaTxt}>
          {item.elementCount} эл. · {formatShortDateTime(item.updatedAt)}
        </Text>
        <View style={s.cardIcons}>
          <Pressable onPress={() => onMoveFolder(item)} hitSlop={8}>
            <Ionicons name="folder-outline" size={16} color={colors.textDim} />
          </Pressable>
          {item.permissions.canDelete ? (
            <Pressable onPress={() => onDelete(item)} hitSlop={8}>
              <Ionicons name="trash-outline" size={16} color={colors.textDim} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  toolbar: {
    padding: SPACING.md,
    gap: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  topActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: { fontSize: 18, fontWeight: "700", color: colors.text },
  chipRow: { flexDirection: "row", gap: 6, paddingTop: 4 },
  tplChip: { borderWidth: 1, borderRadius: RADII.md, paddingHorizontal: 10, paddingVertical: 5 },
  trashBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: RADII.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  trashBannerTxt: { fontSize: 11, fontWeight: "500", flex: 1 },
  folderChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  folderDot: { width: 8, height: 8, borderRadius: 4 },
  chipTxt: { fontSize: 11, fontWeight: "600", color: colors.textSecondary },
  card: {
    backgroundColor: colors.surface,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 8,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.text },
  cardFolderTag: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardFolderTxt: { fontSize: 11, fontWeight: "600", color: colors.textSecondary },
  cardBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardIcons: { flexDirection: "row", alignItems: "center", gap: 14 },
  trashCardActions: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 },
  metaTxt: { fontSize: 12, color: colors.textMuted },
}));
