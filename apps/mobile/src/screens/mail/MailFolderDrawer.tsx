import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeAccountDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeScheduledMailDTO,
  SYSTEM_MAIL_FOLDERS,
} from "@lsm/shared/client";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, ModalSheet } from "../../ui";

const SYSTEM_META: Record<string, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  inbox: { label: "Входящие", icon: "mail-outline" },
  sentitems: { label: "Отправленные", icon: "send-outline" },
  drafts: { label: "Черновики", icon: "document-text-outline" },
  archive: { label: "Архив", icon: "archive-outline" },
  junkemail: { label: "Спам", icon: "shield-outline" },
  deleteditems: { label: "Корзина", icon: "trash-outline" },
};

export interface MailFolderDrawerProps {
  visible: boolean;
  account: ExchangeAccountDTO;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  flaggedCount: number;
  scheduledMail: ExchangeScheduledMailDTO[];
  syncing: boolean;
  onClose: () => void;
  onSelectFolder: (folder: ExchangeMailFolder) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderKey: string, name: string) => Promise<void>;
  onDeleteFolder: (folderKey: string) => Promise<void>;
  onCancelScheduled: (id: string) => Promise<void>;
  onSyncMail: () => void;
  onOpenMailSettings: () => void;
  onOpenExchangeSettings?: () => void;
}

export function MailFolderDrawer({
  visible,
  account,
  folder,
  folders,
  flaggedCount,
  scheduledMail,
  syncing,
  onClose,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCancelScheduled,
  onSyncMail,
  onOpenMailSettings,
  onOpenExchangeSettings,
}: MailFolderDrawerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const systemList: ExchangeMailFolderDTO[] =
    folders.filter((f) => f.kind === "system").length > 0
      ? folders.filter((f) => f.kind === "system")
      : SYSTEM_MAIL_FOLDERS.map((sys) => ({
          id: sys,
          ewsFolderId: null,
          name: SYSTEM_META[sys]?.label ?? sys,
          kind: "system",
          systemType: sys,
          unreadCount: 0,
          totalCount: 0,
        }));
  const customList = folders.filter((f) => f.kind === "custom");

  const syncTimeLabel = account.lastMailSyncAt
    ? new Date(account.lastMailSyncAt).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "не выполнялась";

  const pick = (id: ExchangeMailFolder) => {
    onSelectFolder(id);
    onClose();
  };

  const renderFolderRow = (
    id: string,
    name: string,
    icon: keyof typeof Ionicons.glyphMap,
    unreadCount: number,
    totalCount: number,
    isCustom: boolean,
  ) => {
    const active = folder === id;
    if (isCustom && renamingId === id) {
      return (
        <View key={id} style={s.editRow}>
          <TextInput
            value={renameText}
            onChangeText={setRenameText}
            placeholder="Название папки"
            placeholderTextColor={colors.textDim}
            style={s.input}
            autoFocus
          />
          <Btn
            label="OK"
            size="xs"
            loading={busy}
            onPress={() => {
              const trimmed = renameText.trim();
              if (!trimmed) return;
              setBusy(true);
              void onRenameFolder(id, trimmed)
                .then(() => setRenamingId(null))
                .finally(() => setBusy(false));
            }}
          />
          <Btn label="Отм." size="xs" variant="ghost" onPress={() => setRenamingId(null)} />
        </View>
      );
    }

    return (
      <View key={id} style={s.folderWrap}>
        <Pressable onPress={() => pick(id)} style={[s.folderRow, active && s.folderRowActive]}>
          <Ionicons name={icon} size={18} color={active ? colors.accent : colors.textMuted} />
          <Text style={[s.folderName, active && s.folderNameActive]} numberOfLines={1}>
            {name}
          </Text>
          {unreadCount > 0 ? (
            <Badge size="xs" tone="accent" label={String(unreadCount)} />
          ) : totalCount > 0 ? (
            <Text style={[s.totalCount, TABULAR_NUMS]}>{totalCount}</Text>
          ) : null}
          {isCustom ? (
            <View style={s.customActions}>
              <Pressable
                hitSlop={6}
                onPress={() => {
                  setRenamingId(id);
                  setRenameText(name);
                  setConfirmDeleteId(null);
                }}
              >
                <Ionicons name="pencil-outline" size={14} color={colors.textDim} />
              </Pressable>
              <Pressable
                hitSlop={6}
                onPress={() => setConfirmDeleteId((cur) => (cur === id ? null : id))}
              >
                <Ionicons name="trash-outline" size={14} color={colors.danger} />
              </Pressable>
            </View>
          ) : null}
        </Pressable>
        {confirmDeleteId === id ? (
          <View style={s.confirmRow}>
            <Text style={s.confirmText}>Удалить папку?</Text>
            <Btn
              label="Удалить"
              size="xs"
              variant="danger"
              loading={busy}
              onPress={() => {
                setBusy(true);
                void onDeleteFolder(id)
                  .then(() => setConfirmDeleteId(null))
                  .finally(() => setBusy(false));
              }}
            />
            <Btn label="Нет" size="xs" variant="ghost" onPress={() => setConfirmDeleteId(null)} />
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Почтовые папки"
      subtitle={account.email}
      testID="mail-folder-drawer"
    >
      <View style={s.body}>
        <View style={s.syncCard}>
          <View style={s.flex1}>
            <Text style={s.syncEmail} numberOfLines={1}>
              {account.email}
            </Text>
            <Text style={s.syncTime}>Синхронизация: {syncTimeLabel}</Text>
          </View>
          <Btn
            label={syncing ? "..." : "Синхр."}
            icon="refresh-outline"
            variant="outline"
            size="xs"
            loading={syncing}
            onPress={onSyncMail}
          />
        </View>

        <View style={s.listSection}>
          {systemList.slice(0, 1).map((f) => {
            const meta = SYSTEM_META[f.systemType ?? f.id];
            return renderFolderRow(
              f.id,
              meta?.label ?? f.name,
              meta?.icon ?? "folder-outline",
              f.unreadCount,
              f.totalCount,
              false,
            );
          })}

          <Pressable
            onPress={() => pick("flagged")}
            style={[s.folderRow, folder === "flagged" && s.folderRowActive]}
          >
            <Ionicons
              name={flaggedCount > 0 ? "flag" : "flag-outline"}
              size={18}
              color={folder === "flagged" ? colors.accent : colors.warning}
            />
            <Text style={[s.folderName, folder === "flagged" && s.folderNameActive]}>
              С флажком
            </Text>
            {flaggedCount > 0 ? (
              <Badge size="xs" tone="warning" label={String(flaggedCount)} />
            ) : null}
          </Pressable>

          {systemList.slice(1).map((f) => {
            const meta = SYSTEM_META[f.systemType ?? f.id];
            return renderFolderRow(
              f.id,
              meta?.label ?? f.name,
              meta?.icon ?? "folder-outline",
              f.unreadCount,
              f.totalCount,
              false,
            );
          })}
        </View>

        <View style={s.listSection}>
          <View style={s.sectionHead}>
            <Text style={s.sectionTitle}>Мои папки</Text>
            <Pressable hitSlop={8} onPress={() => setAdding((v) => !v)}>
              <Ionicons
                name={adding ? "close" : "add-circle-outline"}
                size={18}
                color={colors.accent}
              />
            </Pressable>
          </View>

          {adding ? (
            <View style={s.editRow}>
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="Имя новой папки"
                placeholderTextColor={colors.textDim}
                style={s.input}
                autoFocus
              />
              <Btn
                label="Создать"
                size="xs"
                loading={busy}
                disabled={!newName.trim()}
                onPress={() => {
                  const trimmed = newName.trim();
                  if (!trimmed) return;
                  setBusy(true);
                  void onCreateFolder(trimmed)
                    .then(() => {
                      setNewName("");
                      setAdding(false);
                    })
                    .finally(() => setBusy(false));
                }}
              />
            </View>
          ) : null}

          {customList.length === 0 && !adding ? (
            <Text style={s.emptySub}>Нет пользовательских папок</Text>
          ) : (
            customList.map((f) =>
              renderFolderRow(f.id, f.name, "folder-outline", f.unreadCount, f.totalCount, true),
            )
          )}
        </View>

        {scheduledMail.length > 0 ? (
          <View style={s.listSection}>
            <Text style={s.sectionTitle}>Запланированная отправка ({scheduledMail.length})</Text>
            {scheduledMail.map((item) => (
              <View key={item.id} style={s.schedRow}>
                <View style={s.flex1}>
                  <Text style={s.schedSubject} numberOfLines={1}>
                    {item.subject || "(Без темы)"}
                  </Text>
                  <Text style={s.schedMeta}>
                    {new Date(item.scheduledAt).toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {" · "}
                    {item.to.join(", ")}
                  </Text>
                </View>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Btn
                    label="Отменить"
                    size="xs"
                    variant="outline"
                    onPress={() => {
                      setBusy(true);
                      void onCancelScheduled(item.id).finally(() => setBusy(false));
                    }}
                  />
                )}
              </View>
            ))}
          </View>
        ) : null}

        <View style={s.settingsActions}>
          <Btn
            label="Настройки почты"
            icon="options-outline"
            variant="outline"
            size="sm"
            onPress={() => {
              onClose();
              onOpenMailSettings();
            }}
            style={s.flex1}
          />
          {onOpenExchangeSettings ? (
            <Btn
              label="Exchange"
              icon="server-outline"
              variant="outline"
              size="sm"
              onPress={() => {
                onClose();
                onOpenExchangeSettings();
              }}
            />
          ) : null}
        </View>
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 14 },
  flex1: { flex: 1, minWidth: 0 },
  syncCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 10,
  },
  syncEmail: { color: colors.text, fontSize: 13, fontWeight: "700" },
  syncTime: { color: colors.textDim, fontSize: 11.5 },
  listSection: { gap: 4 },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  sectionTitle: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  emptySub: { color: colors.textDim, fontSize: 12, paddingVertical: 4 },
  folderWrap: { gap: 4 },
  folderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  folderRowActive: { backgroundColor: colors.accentSoft },
  folderName: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "600" },
  folderNameActive: { color: colors.accent, fontWeight: "800" },
  totalCount: { color: colors.textDim, fontSize: 12 },
  customActions: { flexDirection: "row", alignItems: "center", gap: 10, marginLeft: 4 },
  editRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  input: {
    flex: 1,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13.5,
  },
  confirmRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.dangerSurface,
  },
  confirmText: { flex: 1, color: colors.dangerText, fontSize: 12, fontWeight: "700" },
  schedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 9,
  },
  schedSubject: { color: colors.text, fontSize: 13, fontWeight: "700" },
  schedMeta: { color: colors.textDim, fontSize: 11.5 },
  settingsActions: { flexDirection: "row", gap: 8, paddingTop: 4 },
}));
