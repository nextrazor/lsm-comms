import { Ionicons } from "@expo/vector-icons";
import type { ChatFolderDTO, ConversationSummaryDTO } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { getConversationDisplayTitle } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, EmptyState, ErrorBanner, ModalSheet } from "../../ui";
import { getFolderIoniconName } from "./ChatFoldersBar";

interface AssignFoldersModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO | null;
  folders: ChatFolderDTO[];
  onClose: () => void;
  onSaved: (folders: ChatFolderDTO[]) => void;
  onCreateFolder: () => void;
}

export function AssignFoldersModal({
  visible,
  serverUrl,
  token,
  conversation,
  folders,
  onClose,
  onSaved,
  onCreateFolder,
}: AssignFoldersModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !conversation) return;
    setSelectedIds(
      folders.filter((f) => f.conversationIds.includes(conversation.id)).map((f) => f.id),
    );
    setErr(null);
  }, [conversation, folders, visible]);

  if (!conversation) return null;

  const toggle = (folderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId],
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    try {
      const res = await mobileApi.setConversationFolders(
        serverUrl,
        token,
        conversation.id,
        selectedIds,
      );
      onSaved(res.folders);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось обновить папки");
    } finally {
      setSaving(false);
    }
  };

  const title = getConversationDisplayTitle(conversation);
  const initialIds = folders
    .filter((f) => f.conversationIds.includes(conversation.id))
    .map((f) => f.id);
  const isDirty =
    initialIds.length !== selectedIds.length || selectedIds.some((id) => !initialIds.includes(id));

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title="Папки чата"
      subtitle={title}
      maxHeight="75%"
      footer={({ requestClose }) =>
        folders.length > 0 ? (
          <View style={s.footer}>
            <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
            <Btn
              label="Сохранить"
              variant="primary"
              size="sm"
              loading={saving}
              onPress={() => {
                void handleSave();
              }}
            />
          </View>
        ) : undefined
      }
    >
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}
      {folders.length === 0 ? (
        <EmptyState
          icon="folder-open-outline"
          title="Нет папок"
          description="Создайте первую папку, чтобы раскладывать чаты по темам и проектам."
          actionLabel="Создать папку"
          onAction={() => {
            onClose();
            onCreateFolder();
          }}
        />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.list}>
          {folders.map((folder) => {
            const explicit = selectedIds.includes(folder.id);
            const autoIncluded =
              conversation.type !== "meeting" &&
              Boolean(folder.includeTypes?.includes(conversation.type));
            const active = explicit || autoIncluded;
            return (
              <Pressable
                key={folder.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                onPress={() => toggle(folder.id)}
                style={[s.row, active && s.rowActive]}
              >
                <View style={s.iconBox}>
                  <Ionicons
                    name={getFolderIoniconName(folder.icon)}
                    size={18}
                    color={active ? colors.primary : colors.textSecondary}
                  />
                </View>
                <View style={s.rowText}>
                  <Text style={s.rowTitle} numberOfLines={1}>
                    {folder.name}
                  </Text>
                  {autoIncluded ? (
                    <Text style={s.rowHint}>Включается автоматически по типу чата</Text>
                  ) : null}
                </View>
                <Ionicons
                  name={
                    explicit
                      ? "checkbox"
                      : autoIncluded
                        ? "checkmark-circle-outline"
                        : "square-outline"
                  }
                  size={21}
                  color={active ? colors.primary : colors.textMuted}
                />
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  list: {
    gap: 8,
    paddingBottom: 12,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  rowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
  },
  rowHint: {
    fontSize: 12,
    color: c.primary,
    marginTop: 2,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
}));
