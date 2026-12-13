import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AiMessageFeedback,
  type AiMessageMetaDTO,
  type ChatMessageDTO,
  type ConversationAiProgressEventDTO,
  PLUSHKIN_MEETING_QUICK_PROMPTS,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileApi } from "../api";
import { bindMobileSocketEvents, connectMobileSocket, joinMobileConversationRoom } from "../socket";
import { useAppTheme } from "../theme";
import { MobileMarkdownText } from "./MobileMarkdownText";
import { MobilePlushkinSlashMenu } from "./MobilePlushkinSlashMenu";
import {
  buildMeetingPlushkinProps,
  usePlushkinDialogueStyles,
} from "./mobilePlushkinDialogueStyles";
import {
  MobilePlushkinAiFooter,
  MobilePlushkinAiHeader,
  MobilePlushkinProgressCard,
} from "./PlushkinAiBlocks";

export { buildMeetingPlushkinProps };

const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;
const isPlushkinMsg = (m: ChatMessageDTO) =>
  !m.deletedAt &&
  (m.senderRole === "ai_agent" || m.type === "ai_summary" || PLUSHKIN_MENTION_RE.test(m.content));

interface PrivateEntry {
  id: string;
  prompt: string;
  answer: string;
  aiMeta?: AiMessageMetaDTO;
  createdAt: string;
}

export function MobilePlushkinMeetingDialogue({
  serverUrl,
  token,
  meetingId,
  conversationId,
  canManageInsights,
  onSendPublicUtterance,
  onRequestCatchUp,
}: {
  serverUrl?: string;
  token?: string | null;
  meetingId?: string | null;
  conversationId?: string | null;
  canManageInsights: boolean;
  onSendPublicUtterance: (text: string) => Promise<void>;
  onRequestCatchUp?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinDialogueStyles();
  const [mode, setMode] = useState<PlushkinResponseMode>("fast");
  const [privateMode, setPrivateMode] = useState(true);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [publicMsgs, setPublicMsgs] = useState<ChatMessageDTO[]>([]);
  const [privateEntries, setPrivateEntries] = useState<PrivateEntry[]>([]);
  const [aiProgress, setAiProgress] = useState<ConversationAiProgressEventDTO | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const privateSeqRef = useRef(0);

  const canAskPrivate = Boolean(serverUrl && token && meetingId && canManageInsights);
  const canUseChat = Boolean(serverUrl && token && conversationId && canManageInsights);

  const loadPublicDialogue = useCallback(async () => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      const res = await mobileApi.listMessages(serverUrl, token, conversationId, { limit: 40 });
      setPublicMsgs(res.messages.filter(isPlushkinMsg));
    } catch {
      /* ignore transient fetch error */
    }
  }, [serverUrl, token, conversationId]);

  useEffect(() => {
    void loadPublicDialogue();
  }, [loadPublicDialogue]);

  // Real-time Socket.IO subscription for meeting chat messages and live AI streaming progress
  useEffect(() => {
    if (!serverUrl || !token || !conversationId) return;
    const socket = connectMobileSocket(serverUrl, token);
    const leave = joinMobileConversationRoom(socket, conversationId);
    const unbind = bindMobileSocketEvents(socket, {
      "message:new": (msg) => {
        if (msg.conversationId !== conversationId || !isPlushkinMsg(msg)) return;
        setPublicMsgs((prev) => (prev.some((x) => x.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderRole === "ai_agent") setAiProgress(null);
      },
      "message:updated": (msg) => {
        if (msg.conversationId !== conversationId) return;
        setPublicMsgs((prev) => prev.map((x) => (x.id === msg.id ? msg : x)));
      },
      "conversation:ai_progress": (ev) => {
        if (ev.conversationId !== conversationId) return;
        if (ev.stage === "done" || ev.stage === "error") setAiProgress(null);
        else
          setAiProgress((prev) =>
            prev &&
            prev.requestId === ev.requestId &&
            typeof prev.seq === "number" &&
            typeof ev.seq === "number" &&
            ev.seq < prev.seq
              ? prev
              : ev,
          );
      },
    });
    return () => {
      unbind();
      leave();
      socket.disconnect();
    };
  }, [serverUrl, token, conversationId]);

  const timeline = useMemo(() => {
    const items: Array<
      | { kind: "public"; sortMs: number; msg: ChatMessageDTO }
      | { kind: "private"; sortMs: number; entry: PrivateEntry }
    > = [
      ...publicMsgs
        .slice(-24)
        .map((msg) => ({ kind: "public" as const, sortMs: Date.parse(msg.createdAt) || 0, msg })),
      ...privateEntries.map((entry) => ({
        kind: "private" as const,
        sortMs: Date.parse(entry.createdAt) || 0,
        entry,
      })),
    ];
    items.sort((a, b) => a.sortMs - b.sortMs);
    return items;
  }, [publicMsgs, privateEntries]);

  const latestAiId = useMemo(() => {
    for (let i = publicMsgs.length - 1; i >= 0; i -= 1) {
      const m = publicMsgs[i];
      if (m && (m.senderRole === "ai_agent" || m.type === "ai_summary")) return m.id;
    }
    return null;
  }, [publicMsgs]);

  const submit = async (raw: string, modeOverride?: PlushkinResponseMode) => {
    const text = raw.trim();
    if (!text || busy) return;
    const useMode = modeOverride ?? mode;
    setBusy(true);
    setInput("");
    try {
      if (privateMode && canAskPrivate && serverUrl && token && meetingId) {
        const reqSeq = ++privateSeqRef.current;
        const history = privateEntries.slice(-6).flatMap((e) => [
          { role: "user" as const, content: e.prompt },
          { role: "assistant" as const, content: e.answer },
        ]);
        const res = await mobileApi.askPlushkinPrivateInMeeting(
          serverUrl,
          token,
          meetingId,
          text,
          useMode,
          history,
        );
        if (privateSeqRef.current === reqSeq) {
          setPrivateEntries((prev) => [
            ...prev,
            {
              id: `p-${Date.now()}`,
              prompt: text,
              answer: res.answer,
              aiMeta: res.aiMeta,
              createdAt: res.createdAt,
            },
          ]);
        }
      } else if (canUseChat && serverUrl && token && conversationId) {
        const mention = PLUSHKIN_MENTION_RE.test(text) ? text : `@Плюшкин ${text}`;
        await mobileApi.sendMessage(serverUrl, token, conversationId, mention, { aiMode: useMode });
      } else {
        await onSendPublicUtterance(text);
      }
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось спросить Плюшкина");
    } finally {
      setBusy(false);
    }
  };

  const sharePrivateToChat = async (entry: PrivateEntry) => {
    if (!canUseChat || !serverUrl || !token || !conversationId) return;
    try {
      await mobileApi.sendMessage(
        serverUrl,
        token,
        conversationId,
        `**Из ответа Плюшкина («${entry.prompt.slice(0, 80)}»):**\n\n${entry.answer}`,
      );
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось отправить в чат");
    }
  };

  const handleFeedback = async (msg: ChatMessageDTO, fb: AiMessageFeedback | null) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      const res = await mobileApi.sendPlushkinFeedback(
        serverUrl,
        token,
        conversationId,
        msg.id,
        fb,
      );
      setPublicMsgs((prev) => prev.map((x) => (x.id === res.message.id ? res.message : x)));
    } catch {
      /* ignore */
    }
  };

  const handleRegenerate = async (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      await mobileApi.regeneratePlushkinMessage(serverUrl, token, conversationId, msg.id, {
        mode: opts?.mode ?? mode,
        refinement: opts?.refinement,
      });
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось повторить ответ");
    }
  };

  const handleSwitchVersion = async (msg: ChatMessageDTO, versionIndex: number) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      const res = await mobileApi.switchPlushkinVersion(
        serverUrl,
        token,
        conversationId,
        msg.id,
        versionIndex,
      );
      setPublicMsgs((prev) => prev.map((x) => (x.id === res.message.id ? res.message : x)));
    } catch {
      /* ignore */
    }
  };

  const handleStopPublic = () => {
    if (!serverUrl || !token || !conversationId) return;
    void mobileApi
      .stopPlushkinGeneration(serverUrl, token, conversationId, aiProgress?.requestId)
      .catch(() => {});
    setAiProgress(null);
  };

  const showSlash = /^\/[\p{L}\p{N}_-]*$/u.test(input.trim());

  return (
    <View style={s.root}>
      <View style={s.topBanner}>
        <View style={{ flex: 1 }}>
          <Text style={s.topBannerTitle}>Интерактивный диалог</Text>
          <Text style={s.topBannerSub}>Транскрипт учтён · realtime-синхронизация</Text>
        </View>
        {onRequestCatchUp ? (
          <Pressable style={s.catchBtn} onPress={onRequestCatchUp}>
            <Ionicons name="time-outline" size={13} color={colors.primary} />
            <Text style={s.catchTxt}>Сводка</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
      >
        {timeline.length === 0 && !busy && !aiProgress ? (
          <View style={s.empty}>
            <Ionicons name="sparkles" size={26} color={colors.primary} />
            <Text style={s.emptyTitle}>Интерактивный диалог по встрече</Text>
            <Text style={s.emptySub}>
              Спросите Плюшкина приватно (ответ видите только вы) или отправьте запрос в чат
              встречи.
            </Text>
            <View style={s.quickGrid}>
              {PLUSHKIN_MEETING_QUICK_PROMPTS.map((qp) => (
                <Pressable
                  key={qp.id}
                  style={s.quickBtn}
                  onPress={() => void submit(qp.prompt, qp.mode)}
                >
                  <Text style={s.quickTxt}>{qp.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          timeline.map((item) => {
            if (item.kind === "public") {
              const { msg } = item;
              const isAi = msg.senderRole === "ai_agent" || msg.type === "ai_summary";
              const text = isAi
                ? msg.content
                : msg.content.replace(PLUSHKIN_MENTION_RE, "$1").trim() || msg.content;
              return isAi ? (
                <View key={msg.id} style={s.aiBubble}>
                  <View style={s.aiHead}>
                    <Ionicons name="sparkles" size={12} color={colors.primary} />
                    <Text style={s.aiAuthor}>Плюшкин</Text>
                  </View>
                  <MobilePlushkinAiHeader aiMeta={msg.aiMeta} />
                  <MobileMarkdownText content={text} sources={msg.aiMeta?.sources} />
                  <MobilePlushkinAiFooter
                    content={msg.content}
                    aiMeta={msg.aiMeta}
                    canInteract={canManageInsights}
                    isLatestAi={msg.id === latestAiId}
                    onSendFollowUp={(fu) => void submit(fu)}
                    onRegenerate={(opts) => void handleRegenerate(msg, opts)}
                    onFeedback={(fb) => void handleFeedback(msg, fb)}
                    onSwitchVersion={(idx) => void handleSwitchVersion(msg, idx)}
                  />
                </View>
              ) : (
                <View key={msg.id} style={s.userBubble}>
                  <Text style={s.userMeta}>{msg.senderName} · в чат</Text>
                  <Text style={s.userText}>{text}</Text>
                </View>
              );
            }
            const e = item.entry;
            return (
              <View key={e.id} style={s.pair}>
                <View style={s.userBubble}>
                  <Text style={s.userMeta}>Вы · только вам</Text>
                  <Text style={s.userText}>{e.prompt}</Text>
                </View>
                <View style={[s.aiBubble, s.aiBubblePrivate]}>
                  <View style={s.aiHead}>
                    <Ionicons name="sparkles" size={12} color={colors.primary} />
                    <Text style={s.aiAuthor}>Плюшкин</Text>
                    <View style={s.privBadge}>
                      <Ionicons name="lock-closed" size={10} color={colors.violetText} />
                      <Text style={s.privBadgeTxt}>Только вам</Text>
                    </View>
                  </View>
                  <MobilePlushkinAiHeader aiMeta={e.aiMeta} />
                  <MobileMarkdownText content={e.answer} sources={e.aiMeta?.sources} />
                  <View style={s.actRow}>
                    <Pressable
                      style={s.copyBtn}
                      onPress={() => {
                        if (typeof Clipboard?.setString === "function") {
                          Clipboard.setString(e.answer);
                          setCopiedId(e.id);
                          setTimeout(() => setCopiedId((c) => (c === e.id ? null : c)), 1600);
                        }
                      }}
                    >
                      <Ionicons
                        name={copiedId === e.id ? "checkmark" : "copy-outline"}
                        size={12}
                        color={copiedId === e.id ? colors.success : colors.textMuted}
                      />
                      <Text style={s.copyTxt}>
                        {copiedId === e.id ? "Скопировано" : "Копировать"}
                      </Text>
                    </Pressable>
                    {canUseChat ? (
                      <Pressable style={s.copyBtn} onPress={() => void sharePrivateToChat(e)}>
                        <Ionicons name="share-social-outline" size={12} color={colors.violetText} />
                        <Text style={[s.copyTxt, { color: colors.violetText }]}>В чат встречи</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {e.aiMeta?.followUps?.length ? (
                    <View style={s.followRow}>
                      {e.aiMeta.followUps.slice(0, 3).map((fu) => (
                        <Pressable key={fu} style={s.followChip} onPress={() => void submit(fu)}>
                          <Text style={s.followTxt} numberOfLines={1}>
                            {fu}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })
        )}
        {aiProgress ? (
          <MobilePlushkinProgressCard progress={aiProgress} onStop={handleStopPublic} />
        ) : null}
        {busy && !aiProgress ? (
          <View style={s.pendingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={s.pendingTxt}>Плюшкин готовит ответ…</Text>
            <Pressable
              style={s.stopBtn}
              onPress={() => {
                privateSeqRef.current += 1;
                setBusy(false);
              }}
            >
              <Ionicons name="stop" size={11} color={colors.danger} />
              <Text style={s.stopTxt}>Стоп</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      {showSlash ? (
        <MobilePlushkinSlashMenu
          query={input.trim()}
          includeMeeting
          onSelect={(cmd) => {
            if (cmd.mode) setMode(cmd.mode);
            setInput(`${cmd.command} `);
          }}
        />
      ) : null}

      <View style={s.footer}>
        <View style={s.toolbar}>
          <View style={s.modeRow}>
            {PLUSHKIN_MODE_CATALOG.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => setMode(m.id)}
                style={[s.modeBtn, mode === m.id && s.modeBtnActive]}
              >
                <Text style={[s.modeTxt, mode === m.id && s.modeTxtActive]}>{m.shortLabel}</Text>
              </Pressable>
            ))}
          </View>
          <View style={s.modeRow}>
            <Pressable onPress={() => setInput("/")} style={s.scopeBtn}>
              <Text style={[s.scopeTxt, { color: colors.primary }]}>/</Text>
            </Pressable>
            {canAskPrivate ? (
              <Pressable
                onPress={() => setPrivateMode((p) => !p)}
                style={[s.scopeBtn, privateMode && s.scopeBtnPriv]}
              >
                <Ionicons
                  name={privateMode ? "lock-closed" : "people-outline"}
                  size={12}
                  color={privateMode ? colors.violetText : colors.textMuted}
                />
                <Text style={[s.scopeTxt, privateMode && { color: colors.violetText }]}>
                  {privateMode ? "Приватно" : "В чат"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={s.inputRow}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={
              privateMode && canAskPrivate ? "Приватный вопрос (только вам)..." : "Спросить (/...)"
            }
            placeholderTextColor={colors.textDim}
            style={s.input}
            onSubmitEditing={() => void submit(input)}
            returnKeyType="send"
          />
          <Pressable
            disabled={!input.trim() || busy}
            onPress={() => void submit(input)}
            style={[s.sendBtn, (!input.trim() || busy) && { opacity: 0.45 }]}
          >
            <Ionicons name="send" size={16} color="#fff" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
