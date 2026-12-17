import { Ionicons } from "@expo/vector-icons";
import {
  type ChatBotDTO,
  type ConversationBotDTO,
  type ConversationSummaryDTO,
  type CreateChatBotInput,
  formatCommandsCountLabel,
} from "@lsm/shared/client";
import { type ComponentProps, useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { getBotCardActionState, isBotPrivacyModeOn } from "../../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  copyText,
  createThemedStyles,
  ErrorBanner,
  ModalSheet,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { MobileBotEditorForm } from "./MobileBotEditorForm";

interface MobileChatBotsModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  canManage: boolean;
  onClose: () => void;
  onError: (msg: string) => void;
  /** Opens a conversation (bot DM) in the workspace. */
  onOpenConversation?: (conv: ConversationSummaryDTO) => void;
}

type BotsTab = "connected" | "create";

/** One-time secrets returned by create / rotate-token / update / rotate-webhook-secret. */
interface IssuedSecrets {
  bot: ChatBotDTO;
  apiToken?: string;
  webhookSecret?: string | null;
}

/**
 * Group/channel bots: connect / disconnect / privacy mode, DM a bot, edit / delete own bots and
 * a create form that reveals the one-time API token and webhook signing secret.
 */
export function MobileChatBotsModal(p: MobileChatBotsModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [tab, setTab] = useState<BotsTab>("connected");
  const [allBots, setAllBots] = useState<ChatBotDTO[]>([]);
  const [connected, setConnected] = useState<ConversationBotDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<ChatBotDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [createDirty, setCreateDirty] = useState(false);
  const [issued, setIssued] = useState<IssuedSecrets | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [bots, conn] = await Promise.all([
        mobileApi.listChatBots(p.serverUrl, p.token),
        mobileApi.listConversationBots(p.serverUrl, p.token, p.conversation.id),
      ]);
      setAllBots(bots.bots);
      setConnected(conn.bots);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось загрузить ботов");
    } finally {
      setLoading(false);
    }
  }, [p.conversation.id, p.serverUrl, p.token]);

  useEffect(() => {
    if (!p.visible) return;
    setTab("connected");
    setCreateDirty(false);
    setIssued(null);
    setEditing(null);
    void reload();
  }, [p.visible, reload]);

  const connectedByBotId = useMemo(() => new Map(connected.map((b) => [b.botId, b])), [connected]);
  const catalogBots = useMemo(() => allBots.filter((b) => b.isEnabled || b.canManage), [allBots]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusyId(key);
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Не удалось выполнить действие";
      setErr(msg);
      p.onError(msg);
    } finally {
      setBusyId(null);
    }
  };

  const connect = (bot: ChatBotDTO) =>
    run(bot.id, async () => {
      const res = await mobileApi.attachBotToConversation(p.serverUrl, p.token, p.conversation.id, {
        botId: bot.id,
      });
      setConnected(res.bots);
    });

  const disconnect = (bot: ChatBotDTO) =>
    Alert.alert(`Отключить @${bot.username}?`, "Бот перестанет получать сообщения этого чата.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Отключить",
        style: "destructive",
        onPress: () =>
          void run(bot.id, async () => {
            await mobileApi.detachBotFromConversation(
              p.serverUrl,
              p.token,
              p.conversation.id,
              bot.id,
            );
            setConnected((prev) => prev.filter((b) => b.botId !== bot.id));
          }),
      },
    ]);

  const togglePrivacy = (link: ConversationBotDTO) =>
    run(link.botId, async () => {
      const res = await mobileApi.updateConversationBot(
        p.serverUrl,
        p.token,
        p.conversation.id,
        link.botId,
        { receiveAllMessages: isBotPrivacyModeOn(link) },
      );
      setConnected((prev) => prev.map((b) => (b.botId === link.botId ? res.bot : b)));
    });

  const toggleCanPost = (link: ConversationBotDTO) =>
    run(`post:${link.botId}`, async () => {
      const res = await mobileApi.updateConversationBot(
        p.serverUrl,
        p.token,
        p.conversation.id,
        link.botId,
        { canPost: !link.canPost },
      );
      setConnected((prev) => prev.map((b) => (b.botId === link.botId ? res.bot : b)));
    });

  const enableBot = (bot: ChatBotDTO) =>
    run(`enable:${bot.id}`, async () => {
      const res = await mobileApi.updateChatBot(p.serverUrl, p.token, bot.id, { isEnabled: true });
      setAllBots((prev) => prev.map((b) => (b.id === bot.id ? res.bot : b)));
      setConnected((prev) => prev.map((c) => (c.botId === bot.id ? { ...c, isEnabled: true } : c)));
    });

  const rotate = (bot: ChatBotDTO) =>
    Alert.alert("Перевыпустить токен?", "Старый токен перестанет работать.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Перевыпустить",
        style: "destructive",
        onPress: () =>
          void run(`rotate:${bot.id}`, async () => {
            const res = await mobileApi.rotateChatBotToken(p.serverUrl, p.token, bot.id);
            setIssued(res);
          }),
      },
    ]);

  const rotateWebhookSecret = (bot: ChatBotDTO) =>
    Alert.alert("Сбросить секрет вебхука?", "Подписи со старым секретом перестанут проходить.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Сбросить",
        style: "destructive",
        onPress: () =>
          void run(`secret:${bot.id}`, async () => {
            setIssued(await mobileApi.rotateChatBotWebhookSecret(p.serverUrl, p.token, bot.id));
          }),
      },
    ]);

  const save = async (input: CreateChatBotInput) => {
    setSaving(true);
    try {
      if (editing) {
        const { username: _fixed, ...update } = input;
        const res = await mobileApi.updateChatBot(p.serverUrl, p.token, editing.id, update);
        if (res.webhookSecret) setIssued({ bot: res.bot, webhookSecret: res.webhookSecret });
        setEditing(null);
      } else {
        setIssued(await mobileApi.createChatBot(p.serverUrl, p.token, input));
        setTab("connected");
      }
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось сохранить бота");
    } finally {
      setSaving(false);
    }
  };

  const openDm = (bot: ChatBotDTO) =>
    run(`dm:${bot.id}`, async () => {
      const res = await mobileApi.openBotDm(p.serverUrl, p.token, bot.id);
      p.onClose();
      p.onOpenConversation?.(res.conversation);
    });

  const remove = (bot: ChatBotDTO) =>
    Alert.alert(`Удалить бота @${bot.username}?`, "Бот будет отключён от всех чатов.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () =>
          void run(`delete:${bot.id}`, async () => {
            await mobileApi.deleteChatBot(p.serverUrl, p.token, bot.id);
            await reload();
          }),
      },
    ]);

  return (
    <ModalSheet
      visible={p.visible}
      onClose={p.onClose}
      dirty={Boolean(editing) || createDirty}
      title="Боты чата"
      scrollable
      maxHeight="92%"
    >
      <View style={s.body}>
        <ErrorBanner message={err} onDismiss={() => setErr(null)} />
        <SegmentedTabs<BotsTab>
          value={tab}
          onChange={setTab}
          options={[
            { id: "connected", label: "Боты" },
            { id: "create", label: "Создать бота" },
          ]}
        />

        {editing ? (
          <MobileBotEditorForm
            initial={editing}
            saving={saving}
            onSubmit={(input) => void save(input)}
            onCancel={() => setEditing(null)}
          />
        ) : tab === "connected" ? (
          <View style={s.list}>
            {catalogBots.length === 0 && !loading ? (
              <Text style={s.empty}>Доступных ботов пока нет.</Text>
            ) : null}
            {catalogBots.map((bot) => {
              const link = connectedByBotId.get(bot.id);
              const busy = busyId === bot.id;
              const cardState = getBotCardActionState(bot, Boolean(link));
              const editable = cardState.canEditOrDelete;
              return (
                <View key={bot.id} style={s.card}>
                  <View style={s.cardHead}>
                    <View style={[s.botIcon, { backgroundColor: colors.botBadgeBg }]}>
                      <Ionicons
                        name={bot.kind === "builtin_ai" ? "sparkles" : "hardware-chip-outline"}
                        size={18}
                        color={colors.botBadgeText}
                      />
                    </View>
                    <View style={s.cardText}>
                      <View style={s.nameRow}>
                        <Text style={s.botName} numberOfLines={1}>
                          {bot.displayName}
                        </Text>
                        {cardState.isPaused ? (
                          <Badge tone="warning" size="xs" label="Приостановлен" />
                        ) : null}
                      </View>
                      <Text style={s.botSub} numberOfLines={1}>
                        @{bot.username}
                        {bot.commands.length
                          ? ` · ${formatCommandsCountLabel(bot.commands.length)}`
                          : ""}
                      </Text>
                    </View>
                    {p.canManage ? (
                      <Btn
                        size="sm"
                        variant={link ? "outline" : "primary"}
                        label={link ? "Отключить" : "Подключить"}
                        loading={busy}
                        disabled={!cardState.canToggleAttachment}
                        onPress={() => (link ? disconnect(bot) : void connect(bot))}
                      />
                    ) : link ? (
                      <Text style={s.connectedTag}>Подключён</Text>
                    ) : null}
                  </View>
                  {cardState.canEnable ? (
                    <View style={s.pausedRow}>
                      <Text style={s.botSub}>
                        Бот приостановлен — включите его, чтобы подключать и принимать события.
                      </Text>
                      <Btn
                        size="xs"
                        variant="outline"
                        label="Включить"
                        loading={busyId === `enable:${bot.id}`}
                        onPress={() => void enableBot(bot)}
                      />
                    </View>
                  ) : null}
                  {bot.description ? (
                    <Text style={s.botSub} numberOfLines={2}>
                      {bot.description}
                    </Text>
                  ) : null}
                  {link && !p.canManage ? (
                    <Text style={s.botSub}>
                      {isBotPrivacyModeOn(link)
                        ? "Приватность: видит только команды и упоминания"
                        : "Видит все сообщения чата"}
                    </Text>
                  ) : null}
                  {link && p.canManage ? (
                    <>
                      <SwitchRow
                        label="Может писать в чат"
                        subtitle={
                          link.canPost
                            ? "Бот может отправлять сообщения в этот чат"
                            : "Бот только читает события и команды"
                        }
                        value={link.canPost}
                        disabled={busyId === `post:${bot.id}`}
                        onValueChange={() => void toggleCanPost(link)}
                      />
                      <SwitchRow
                        label="Режим приватности"
                        subtitle={
                          isBotPrivacyModeOn(link)
                            ? "Бот видит только команды и упоминания"
                            : "Бот видит все сообщения чата"
                        }
                        value={isBotPrivacyModeOn(link)}
                        disabled={busyId === bot.id}
                        onValueChange={() => void togglePrivacy(link)}
                      />
                    </>
                  ) : null}
                  <View style={s.actions}>
                    <BotAction
                      icon="chatbubble-outline"
                      label="Написать боту"
                      onPress={() => void openDm(bot)}
                    />
                    {editable ? (
                      <>
                        <BotAction
                          icon="create-outline"
                          label="Изменить"
                          onPress={() => setEditing(bot)}
                        />
                        <BotAction
                          icon="refresh-outline"
                          label="Токен"
                          onPress={() => rotate(bot)}
                        />
                        {bot.hasWebhook || bot.webhookUrl ? (
                          <BotAction
                            icon="key-outline"
                            label="Сбросить секрет"
                            onPress={() => rotateWebhookSecret(bot)}
                          />
                        ) : null}
                        <BotAction
                          icon="trash-outline"
                          label="Удалить"
                          danger
                          onPress={() => remove(bot)}
                        />
                      </>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <MobileBotEditorForm
            initial={null}
            saving={saving}
            onDirtyChange={setCreateDirty}
            onSubmit={(input) => void save(input)}
          />
        )}
      </View>

      <ModalSheet
        visible={Boolean(issued)}
        onClose={() => setIssued(null)}
        title={issued?.apiToken ? "Токен бота" : "Секрет вебхука"}
        subtitle="Показывается один раз — сохраните его сейчас"
      >
        <ScrollView contentContainerStyle={s.tokenBody}>
          <Text style={s.botName}>
            {issued?.bot.displayName} · @{issued?.bot.username}
          </Text>
          {issued?.apiToken ? (
            <SecretBlock label="Скопировать токен" value={issued.apiToken} />
          ) : null}
          {issued?.webhookSecret ? (
            <SecretBlock label="Скопировать секрет вебхука" value={issued.webhookSecret} />
          ) : null}
          {issued?.apiToken ? (
            <Btn
              label="Перевыпустить"
              variant="outline"
              icon="refresh-outline"
              fullWidth
              onPress={() => rotate(issued.bot)}
            />
          ) : null}
        </ScrollView>
      </ModalSheet>
    </ModalSheet>
  );
}

function SecretBlock(props: { label: string; value: string }) {
  const s = useStyles();
  return (
    <>
      <View style={s.tokenBox}>
        <Text selectable style={s.tokenTxt}>
          {props.value}
        </Text>
      </View>
      <Btn
        label={props.label}
        icon="copy-outline"
        fullWidth
        onPress={() => void copyText(props.value)}
      />
    </>
  );
}

function BotAction(props: {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const tint = props.danger ? colors.dangerText : colors.primaryText;
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={s.linkBtn} hitSlop={6}>
      <Ionicons name={props.icon} size={14} color={tint} />
      <Text style={[s.linkTxt, { color: tint }]}>{props.label}</Text>
    </Pressable>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: { gap: 12, paddingBottom: 12 },
  list: { gap: 10 },
  empty: { fontSize: 13, color: c.textMuted, textAlign: "center", paddingVertical: 16 },
  card: {
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  botIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  cardText: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  pausedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 2,
  },
  botName: { fontSize: 15, fontWeight: "700", color: c.text, flexShrink: 1 },
  botSub: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  connectedTag: { fontSize: 12, fontWeight: "700", color: c.successText },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  linkTxt: { fontSize: 12, fontWeight: "600", color: c.primaryText },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  tokenBody: { gap: 12, paddingBottom: 12 },
  tokenBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.codeBg,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  tokenTxt: { fontSize: 13, color: c.codeText, fontFamily: "monospace" },
}));
