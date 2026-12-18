import Ionicons from "@expo/vector-icons/Ionicons";
import {
  WHITEBOARD_FOLDER_COLORS,
  type WhiteboardFolderColor,
  type WhiteboardFolderDTO,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, FormField, ModalSheet } from "../../ui";

export const MOBILE_WB_FOLDER_COLOR_HEX: Record<WhiteboardFolderColor, string> = {
  sky: "#38bdf8",
  emerald: "#34d399",
  amber: "#fbbf24",
  violet: "#a78bfa",
  rose: "#fb7185",
  slate: "#94a3b8",
};

export function WhiteboardFolderEditSheet({
  visible,
  folder,
  saving,
  onClose,
  onSave,
  onDelete,
}: {
  visible: boolean;
  folder: WhiteboardFolderDTO | null;
  saving: boolean;
  onClose: () => void;
  onSave: (input: { name: string; color: WhiteboardFolderColor }) => void;
  onDelete?: (folder: WhiteboardFolderDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [name, setName] = useState("");
  const [color, setColor] = useState<WhiteboardFolderColor>("sky");

  useEffect(() => {
    if (!visible) return;
    setName(folder?.name ?? "");
    setColor(folder?.color ?? "sky");
  }, [visible, folder]);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title={folder ? "Редактировать папку" : "Новая папка"}
      maxHeight="65%"
    >
      <View style={s.body}>
        <FormField
          label="Название папки"
          value={name}
          onChangeText={setName}
          placeholder="Например: Проекты Q4"
        />
        <Text style={s.sectionLabel}>Цвет метки</Text>
        <View style={s.colorRow}>
          {WHITEBOARD_FOLDER_COLORS.map((c) => {
            const selected = color === c;
            const hex = MOBILE_WB_FOLDER_COLOR_HEX[c];
            return (
              <Pressable
                key={c}
                onPress={() => setColor(c)}
                style={[
                  s.colorChip,
                  {
                    borderColor: selected ? colors.text : colors.border,
                    backgroundColor: selected ? colors.surfaceHover : colors.surfaceSubtle,
                  },
                ]}
              >
                <View style={[s.colorDot, { backgroundColor: hex }]} />
              </Pressable>
            );
          })}
        </View>
        <Btn
          variant="primary"
          label={folder ? "Сохранить" : "Создать папку"}
          loading={saving}
          disabled={!name.trim()}
          onPress={() => onSave({ name: name.trim(), color })}
        />
        {folder && onDelete ? (
          <Btn
            variant="danger"
            icon="trash-outline"
            label="Удалить папку"
            onPress={() => onDelete(folder)}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

export function WhiteboardFolderPickerSheet({
  visible,
  board,
  folders,
  onClose,
  onPickFolder,
  onCreateFolder,
}: {
  visible: boolean;
  board: WhiteboardSummaryDTO | null;
  folders: WhiteboardFolderDTO[];
  onClose: () => void;
  onPickFolder: (boardId: string, folderId: string | null) => void;
  onCreateFolder: (boardId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (!board) return null;

  return (
    <ModalSheet visible={visible} onClose={onClose} title="Переместить в папку" maxHeight="65%">
      <View style={s.body}>
        <Text style={s.boardHint} numberOfLines={1}>
          Доска: {board.title}
        </Text>
        <Pressable
          onPress={() => {
            onPickFolder(board.id, null);
            onClose();
          }}
          style={[
            s.folderRow,
            {
              borderColor: !board.folderId ? colors.primary : colors.border,
              backgroundColor: !board.folderId ? colors.primarySurface : colors.surfaceSubtle,
            },
          ]}
        >
          <View style={s.folderRowLeft}>
            <Ionicons name="albums-outline" size={16} color={colors.textMuted} />
            <Text style={s.folderRowTxt}>Без папки</Text>
          </View>
          {!board.folderId ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
        </Pressable>

        {folders.map((f) => {
          const selected = board.folderId === f.id;
          const hex = MOBILE_WB_FOLDER_COLOR_HEX[f.color] ?? MOBILE_WB_FOLDER_COLOR_HEX.sky;
          return (
            <Pressable
              key={f.id}
              onPress={() => {
                onPickFolder(board.id, f.id);
                onClose();
              }}
              style={[
                s.folderRow,
                {
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected ? colors.primarySurface : colors.surfaceSubtle,
                },
              ]}
            >
              <View style={s.folderRowLeft}>
                <View style={[s.smallDot, { backgroundColor: hex }]} />
                <Text numberOfLines={1} style={s.folderRowTxt}>
                  {f.name}
                </Text>
              </View>
              {selected ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
            </Pressable>
          );
        })}

        <Btn
          variant="ghost"
          icon="folder-open-outline"
          label="Создать новую папку"
          onPress={() => {
            onClose();
            onCreateFolder(board.id);
          }}
        />
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 10, paddingBottom: 16 },
  sectionLabel: { fontSize: 13, fontWeight: "600", color: colors.text },
  colorRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  colorChip: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  colorDot: { width: 16, height: 16, borderRadius: 8 },
  smallDot: { width: 10, height: 10, borderRadius: 5 },
  boardHint: { fontSize: 12, color: colors.textMuted },
  folderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  folderRowLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  folderRowTxt: { fontSize: 14, fontWeight: "500", color: colors.text, flexShrink: 1 },
}));
