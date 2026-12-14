import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  PRESET_MAIL_CATEGORIES,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  copyText,
  createThemedStyles,
  ModalSheet,
} from "../../ui";

export function MailReaderOverlays({
  serverUrl,
  token,
  focusedMessage,
  folders,
  headerMenuOpen,
  onCloseHeaderMenu,
  cardMenuMsg,
  onCloseCardMenu,
  onReply,
  onToggleRead,
  onMoveMessage,
  onCreateMeeting,
  onSetCategories,
  onDownloadEml,
}: {
  serverUrl: string;
  token: string;
  focusedMessage: ExchangeMailMessageDTO;
  folders: ExchangeMailFolderDTO[];
  headerMenuOpen: boolean;
  onCloseHeaderMenu: () => void;
  cardMenuMsg: ExchangeMailMessageDTO | null;
  onCloseCardMenu: () => void;
  onReply: (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => void;
  onToggleRead: (msg: ExchangeMailMessageDTO, nextRead?: boolean) => Promise<void>;
  onMoveMessage: (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => Promise<void>;
  onCreateMeeting: (msg: ExchangeMailMessageDTO) => void;
  onSetCategories: (messageId: string, categories: string[]) => Promise<void>;
  onDownloadEml: (messageId: string, subject: string) => Promise<void>;
}) {
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);
  const [categoriesMsg, setCategoriesMsg] = useState<ExchangeMailMessageDTO | null>(null);
  const [headersMsg, setHeadersMsg] = useState<ExchangeMailMessageDTO | null>(null);

  const headerActions: ActionSheetItem[] = [
    {
      label: "Создать встречу из письма",
      icon: "calendar-outline",
      onPress: () => onCreateMeeting(focusedMessage),
    },
    {
      label: focusedMessage.isRead ? "Отметить непрочитанным" : "Отметить прочитанным",
      icon: focusedMessage.isRead ? "mail-unread-outline" : "mail-open-outline",
      onPress: () => {
        void onToggleRead(focusedMessage, !focusedMessage.isRead);
      },
    },
    {
      label: focusedMessage.folder === "junkemail" ? "Не спам (во Входящие)" : "В спам",
      icon: "shield-outline",
      onPress: () => {
        void onMoveMessage(
          focusedMessage,
          focusedMessage.folder === "junkemail" ? "inbox" : "junkemail",
        );
      },
    },
    {
      label: "Категории Exchange",
      icon: "pricetag-outline",
      onPress: () => setCategoriesMsg(focusedMessage),
    },
    {
      label: "Переместить в папку...",
      icon: "folder-open-outline",
      onPress: () => setMoveSheetOpen(true),
    },
    {
      label: "Заголовки письма",
      icon: "code-slash-outline",
      onPress: () => setHeadersMsg(focusedMessage),
    },
    {
      label: "Скачать .eml",
      icon: "download-outline",
      onPress: () => {
        void onDownloadEml(focusedMessage.id, focusedMessage.subject);
      },
    },
  ];

  const moveItems: ActionSheetItem[] = folders
    .filter((f) => f.id !== focusedMessage.folder)
    .map((f) => ({
      label: f.name,
      icon: "folder-outline",
      onPress: () => {
        void onMoveMessage(focusedMessage, f.id);
      },
    }));

  return (
    <>
      <ActionSheet
        visible={headerMenuOpen}
        onClose={onCloseHeaderMenu}
        title="Действия с письмом"
        items={headerActions}
        asModal
      />
      <ActionSheet
        visible={moveSheetOpen}
        onClose={() => setMoveSheetOpen(false)}
        title="Переместить в папку"
        items={moveItems}
        asModal
      />
      <ActionSheet
        visible={Boolean(cardMenuMsg)}
        onClose={onCloseCardMenu}
        title={cardMenuMsg?.fromName || cardMenuMsg?.fromEmail || "Сообщение"}
        asModal
        items={
          cardMenuMsg
            ? [
                {
                  label: "Ответить",
                  icon: "arrow-undo-outline",
                  onPress: () => onReply(cardMenuMsg, "reply"),
                },
                {
                  label: "Ответить всем",
                  icon: "people-outline",
                  onPress: () => onReply(cardMenuMsg, "reply_all"),
                },
                {
                  label: "Переслать",
                  icon: "arrow-redo-outline",
                  onPress: () => onReply(cardMenuMsg, "forward"),
                },
                {
                  label: "Заголовки письма",
                  icon: "code-slash-outline",
                  onPress: () => setHeadersMsg(cardMenuMsg),
                },
                {
                  label: "Скачать .eml",
                  icon: "download-outline",
                  onPress: () => {
                    void onDownloadEml(cardMenuMsg.id, cardMenuMsg.subject);
                  },
                },
              ]
            : []
        }
      />
      <MailCategoriesModal
        message={categoriesMsg}
        onClose={() => setCategoriesMsg(null)}
        onSetCategories={onSetCategories}
      />
      <MailHeadersModal
        visible={Boolean(headersMsg)}
        message={headersMsg}
        serverUrl={serverUrl}
        token={token}
        onClose={() => setHeadersMsg(null)}
      />
    </>
  );
}

function MailCategoriesModal({
  message,
  onClose,
  onSetCategories,
}: {
  message: ExchangeMailMessageDTO | null;
  onClose: () => void;
  onSetCategories: (messageId: string, categories: string[]) => Promise<void>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [localCats, setLocalCats] = useState<string[]>([]);

  useEffect(() => {
    setLocalCats(message?.categories ?? []);
  }, [message?.categories]);

  if (!message) return null;

  return (
    <ModalSheet visible onClose={onClose} title="Категории Exchange" subtitle={message.subject}>
      <View style={s.catsPicker}>
        {PRESET_MAIL_CATEGORIES.map((cat) => {
          const active = localCats.includes(cat);
          return (
            <Pressable
              key={cat}
              onPress={() => {
                const next = active ? localCats.filter((c) => c !== cat) : [...localCats, cat];
                setLocalCats(next);
                void onSetCategories(message.id, next);
              }}
              style={[s.catOption, active && s.catOptionActive]}
            >
              <Ionicons
                name={active ? "checkbox" : "square-outline"}
                size={18}
                color={active ? colors.accent : colors.textDim}
              />
              <Text style={s.catName}>{cat}</Text>
            </Pressable>
          );
        })}
      </View>
    </ModalSheet>
  );
}

interface MailHeadersModalProps {
  visible: boolean;
  message: ExchangeMailMessageDTO | null;
  serverUrl: string;
  token: string;
  onClose: () => void;
}

function MailHeadersModal({ visible, message, serverUrl, token, onClose }: MailHeadersModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [headers, setHeaders] = useState<Array<{ name: string; value: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!visible || !message || !token) return;
    setCopied(false);
    if (message.internetHeaders && message.internetHeaders.length > 0) {
      setHeaders(message.internetHeaders);
      return;
    }
    let active = true;
    setLoading(true);
    void mobileApi
      .getExchangeMailHeaders(serverUrl, token, message.id)
      .then((res) => {
        if (active) setHeaders(res.headers);
      })
      .catch(() => {
        if (active) setHeaders([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [message, serverUrl, token, visible]);

  if (!message) return null;

  const fallbackMeta = [
    { name: "Subject", value: message.subject },
    { name: "From", value: message.fromEmail || message.fromName || "" },
    { name: "Date", value: new Date(message.receivedAt).toUTCString() },
    { name: "Message-ID", value: message.internetMessageId || message.id },
    ...(message.inReplyTo ? [{ name: "In-Reply-To", value: message.inReplyTo }] : []),
    ...(message.conversationId ? [{ name: "Thread-Topic", value: message.conversationId }] : []),
  ].filter((h) => h.value);

  const rows = headers.length > 0 ? headers : fallbackMeta;
  const rawText = rows.map((h) => `${h.name}: ${h.value}`).join("\n");

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Заголовки письма"
      subtitle={message.subject}
      testID="mail-headers-modal"
      footer={
        <View style={s.footer}>
          <Btn
            label={copied ? "Скопировано" : "Копировать все"}
            icon={copied ? "checkmark" : "copy-outline"}
            variant="outline"
            onPress={() => {
              void copyText(rawText).then((ok) => {
                if (ok) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }
              });
            }}
            style={s.flex1}
          />
          <Btn label="Закрыть" onPress={onClose} style={s.flex1} />
        </View>
      }
    >
      {loading ? (
        <View style={s.loadingBox}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={s.loadingText}>Загружаем заголовки...</Text>
        </View>
      ) : (
        <View style={s.list}>
          {rows.map((h, i) => (
            <View key={`${h.name}:${h.value.slice(0, 20)}:${String(i).length}`} style={s.row}>
              <Text style={s.name}>{h.name}</Text>
              <Text style={[s.val, TABULAR_NUMS]} selectable>
                {h.value}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1 },
  footer: { flexDirection: "row", gap: 10 },
  loadingBox: { alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 24 },
  loadingText: { color: colors.textMuted, fontSize: 12.5 },
  list: { gap: 8 },
  row: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    padding: 9,
    gap: 3,
  },
  name: { color: colors.accent, fontSize: 11, fontWeight: "800" },
  val: { color: colors.text, fontSize: 12, lineHeight: 16 },
  catsPicker: { gap: 8 },
  catOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  catOptionActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  catName: { color: colors.text, fontSize: 14, fontWeight: "600" },
}));
