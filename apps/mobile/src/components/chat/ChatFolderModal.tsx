import { Ionicons } from "@expo/vector-icons";
import {
  CHAT_FOLDER_CONVERSATION_TYPES,
  CHAT_FOLDER_ICONS,
  type ChatFolderConversationType,
  type ChatFolderDTO,
  type ChatFolderIcon,
  type ConversationSummaryDTO,
  isPlushkinDm,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { getConversationDisplayTitle } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ErrorBanner, FormField, ModalSheet, SearchBar } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";
import { getFolderIoniconName } from "./ChatFoldersBar";

const TYPE_LABELS: Record<ChatFolderConversationType, string> = {
  dm: "Личные",
  group: "Группы",
  channel: "Каналы",
};

interface ChatFolderModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  folder: ChatFolderDTO | null;
  conversations: ConversationSummaryDTO[];
  onClose: () => void;
  onSaved: (folders: ChatFolderDTO[], activeFolderId?: string | null) => void;
}

export function ChatFolderModal({
  visible,
  serverUrl,
  token,
  folder,
  conversations,
  onClose,
  onSaved,
}: ChatFolderModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [name, setName] = useState("");
  const [icon, setIcon] = useState<ChatFolderIcon>("folder");
  const [includeTypes, setIncludeTypes] = useState<ChatFolderConversationType[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [chatSearch, setChatSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName(folder?.name ?? "");
    setIcon(folder?.icon ?? "folder");
    setIncludeTypes(folder?.includeTypes ? [...folder.includeTypes] : []);
    setSelectedIds(folder?.conversationIds ? [...folder.conversationIds] : []);
    setChatSearch("");
    setErr(null);
  }, [folder, visible]);

  const filteredConversations = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    const pool = conversations.filter((c) => !c.isArchived);
    if (!q) return pool;
    return pool.filter((c) => getConversationDisplayTitle(c).toLowerCase().includes(q));
  }, [chatSearch, conversations]);

  const toggleType = (type: ChatFolderConversationType) => {
    setIncludeTypes((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type],
    );
  };

  const toggleConv = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setErr("Введите название папки");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const payload = {
        name: trimmed,
        icon,
        includeTypes,
        conversationIds: selectedIds,
      };
      const res = folder
        ? await mobileApi.updateChatFolder(serverUrl, token, folder.id, payload)
        : await mobileApi.createChatFolder(serverUrl, token, payload);
      const nextActive = folder ? folder.id : (res.folder?.id ?? null);
      onSaved(res.folders, nextActive);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось сохранить папку");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirm = () => {
    if (!folder) return;
    Alert.alert(
      "Удалить папку?",
      `Папка «${folder.name}» будет удалена. Чаты останутся на месте.`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setDeleting(true);
              setErr(null);
              try {
                const res = await mobileApi.deleteChatFolder(serverUrl, token, folder.id);
                onSaved(res.folders, null);
                onClose();
              } catch (e) {
                setErr(e instanceof Error ? e.message : "Не удалось удалить папку");
              } finally {
                setDeleting(false);
              }
            })();
          },
        },
      ],
    );
  };

  const isDirty = useMemo(() => {
    const initIds = folder?.conversationIds ?? [];
    const initTypes = folder?.includeTypes ?? [];
    const sameIds =
      initIds.length === selectedIds.length && selectedIds.every((id) => initIds.includes(id));
    const sameTypes =
      initTypes.length === includeTypes.length && includeTypes.every((t) => initTypes.includes(t));
    return (
      name !== (folder?.name ?? "") || icon !== (folder?.icon ?? "folder") || !sameIds || !sameTypes
    );
  }, [folder, name, icon, selectedIds, includeTypes]);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title={folder ? "Редактировать папку" : "Новая папка"}
      maxHeight="90%"
      footer={({ requestClose }) => (
        <View style={s.footerRow}>
          {folder ? (
            <Btn
              label="Удалить"
              variant="danger"
              size="sm"
              loading={deleting}
              onPress={handleDeleteConfirm}
            />
          ) : null}
          <View style={s.footerSpacer} />
          <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
          <Btn
            label={folder ? "Сохранить" : "Создать"}
            variant="primary"
            size="sm"
            loading={saving}
            onPress={() => {
              void handleSave();
            }}
          />
        </View>
      )}
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

        <FormField
          label="Название папки"
          value={name}
          onChangeText={setName}
          placeholder="Например: Работа, Проекты"
          maxLength={32}
          autoFocus={!folder}
        />

        <Text style={s.sectionLabel}>Иконка</Text>
        <View style={s.iconGrid}>
          {CHAT_FOLDER_ICONS.map((ic) => {
            const active = icon === ic;
            return (
              <Pressable
                key={ic}
                accessibilityRole="button"
                accessibilityLabel={`Иконка ${ic}`}
                onPress={() => setIcon(ic)}
                style={[s.iconChip, active && s.iconChipActive]}
              >
                <Ionicons
                  name={getFolderIoniconName(ic)}
                  size={18}
                  color={active ? "#ffffff" : colors.textSecondary}
                />
              </Pressable>
            );
          })}
        </View>

        <Text style={s.sectionLabel}>Автоматически включать по типу</Text>
        <View style={s.typesRow}>
          {CHAT_FOLDER_CONVERSATION_TYPES.map((type) => {
            const active = includeTypes.includes(type);
            return (
              <Pressable
                key={type}
                accessibilityRole="button"
                onPress={() => toggleType(type)}
                style={[s.typeChip, active && s.typeChipActive]}
              >
                <Ionicons
                  name={active ? "checkmark-circle" : "ellipse-outline"}
                  size={15}
                  color={active ? "#ffffff" : colors.textMuted}
                />
                <Text style={[s.typeChipTxt, active && s.typeChipTxtActive]}>
                  {TYPE_LABELS[type]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={s.sectionLabel}>Чаты в папке ({selectedIds.length})</Text>
        <SearchBar
          value={chatSearch}
          onChangeText={setChatSearch}
          placeholder="Поиск чата..."
          style={s.searchBar}
        />

        <View style={s.chatList}>
          {filteredConversations.map((conv) => {
            const explicit = selectedIds.includes(conv.id);
            const autoByType = conv.type !== "meeting" && includeTypes.includes(conv.type);
            const checked = explicit || autoByType;
            const title = getConversationDisplayTitle(conv);
            return (
              <Pressable
                key={conv.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                onPress={() => toggleConv(conv.id)}
                style={[s.chatItem, checked && s.chatItemSelected]}
              >
                {isPlushkinDm(conv) ? (
                  <View style={[s.chatIconBox, { backgroundColor: colors.accentSoft }]}>
                    <Ionicons name="sparkles" size={16} color={colors.accent} />
                  </View>
                ) : conv.type === "dm" ? (
                  <MobileUserAvatar
                    serverUrl={serverUrl}
                    displayName={title}
                    avatarUrl={conv.peerUser?.avatarUrl}
                    size={32}
                  />
                ) : (
                  <View style={[s.chatIconBox, { backgroundColor: colors.primarySurface }]}>
                    <Ionicons
                      name={conv.type === "channel" ? "megaphone-outline" : "people-outline"}
                      size={16}
                      color={colors.primary}
                    />
                  </View>
                )}

                <View style={s.chatItemText}>
                  <Text style={s.chatTitle} numberOfLines={1}>
                    {title}
                  </Text>
                  {autoByType && conv.type !== "meeting" ? (
                    <Text style={s.autoHint}>Включён автопоиском ({TYPE_LABELS[conv.type]})</Text>
                  ) : null}
                </View>

                <Ionicons
                  name={
                    explicit
                      ? "checkbox"
                      : autoByType
                        ? "checkmark-circle-outline"
                        : "square-outline"
                  }
                  size={20}
                  color={checked ? colors.primary : colors.textMuted}
                />
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 12,
    marginBottom: 8,
  },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  iconChip: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  iconChipActive: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  typesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  typeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  typeChipActive: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  typeChipTxt: {
    fontSize: 13,
    fontWeight: "600",
    color: c.textSecondary,
  },
  typeChipTxtActive: {
    color: "#ffffff",
  },
  searchBar: {
    marginBottom: 8,
  },
  chatList: {
    gap: 6,
    paddingBottom: 16,
  },
  chatItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  chatItemSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  chatIconBox: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  chatItemText: {
    flex: 1,
    minWidth: 0,
  },
  chatTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: c.text,
  },
  autoHint: {
    fontSize: 11,
    color: c.primary,
    marginTop: 1,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  footerSpacer: {
    flex: 1,
  },
}));
