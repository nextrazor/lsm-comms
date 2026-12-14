import Ionicons from "@expo/vector-icons/Ionicons";
import {
  PLUSHKIN_MEETING_QUICK_PROMPTS,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileApi } from "../api";
import type { MobileSocket } from "../socket";
import { formatShortTime, useAppTheme } from "../theme";
import type { ChatMessageDTO } from "../types";
import { canSubmitInputText, copyText } from "../ui";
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
import {
  cancelPendingPrivateQuestion,
  getCachedPrivateEntries,
  getPendingPrivatePrompt,
  hasPlushkinMention,
  type PrivateDialogueEntry,
  stripPlushkinMention,
  submitPrivateMeetingQuestion,
  subscribePrivateDialogue,
  useMeetingPublicDialogue,
} from "./plushkinMeetingUtils";

export { buildMeetingPlushkinProps };

export function MobilePlushkinMeetingDialogue({
  serverUrl,
  token,
  meetingId,
  conversationId,
  socket: existingSocket,
  canManageInsights,
  hideComposer = false,
  onSendPublicUtterance,
  onRequestCatchUp,
  onError,
}: {
  serverUrl?: string;
  token?: string | null;
  meetingId?: string | null;
  conversationId?: string | null;
  socket?: MobileSocket | null;
  canManageInsights: boolean;
  hideComposer?: boolean;
  onSendPublicUtterance: (text: string) => Promise<void>;
  onRequestCatchUp?: () => void;
  onError?: (msg: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinDialogueStyles();
  const scrollRef = useRef<ScrollView | null>(null);
  const [mode, setMode] = useState<PlushkinResponseMode>("fast");
  const [privateMode, setPrivateMode] = useState(true);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [, setSyncTick] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!meetingId) return undefined;
    return subscribePrivateDialogue(meetingId, () => setSyncTick((n) => n + 1));
  }, [meetingId]);

  const {
    publicMsgs,
    aiProgress,
    handleFeedback,
    handleRegenerate,
    handleSwitchVersion,
    handleStopPublic,
  } = useMeetingPublicDialogue({ serverUrl, token, conversationId, existingSocket, mode, onError });

  const privateEntries = getCachedPrivateEntries(meetingId);
  const pendingPrivate = getPendingPrivatePrompt(meetingId);
  const canAskPrivate = Boolean(serverUrl && token && meetingId && canManageInsights);
  const canUseChat = Boolean(serverUrl && token && conversationId && canManageInsights);

  const timeline = useMemo(() => {
    const items: Array<
      | { kind: "public"; sortMs: number; msg: ChatMessageDTO }
      | { kind: "private"; sortMs: number; entry: PrivateDialogueEntry }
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

  useEffect(() => {
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(id);
  }, []);

  const latestAiId = useMemo(() => {
    for (let i = publicMsgs.length - 1; i >= 0; i -= 1) {
      const m = publicMsgs[i];
      if (m && (m.senderRole === "ai_agent" || m.type === "ai_summary")) return m.id;
    }
    return null;
  }, [publicMsgs]);

  const submit = async (raw: string, modeOverride?: PlushkinResponseMode) => {
    const text = raw.trim();
    if (!text || busy || pendingPrivate) return;
    const useMode = modeOverride ?? mode;
    setBusy(true);
    setInput("");
    try {
      if (privateMode && canAskPrivate && serverUrl && token && meetingId) {
        await submitPrivateMeetingQuestion({
          serverUrl,
          token,
          meetingId,
          prompt: text,
          mode: useMode,
        });
      } else if (canUseChat && serverUrl && token && conversationId) {
        const mention = hasPlushkinMention(text) ? text : `@Плюшкин ${text}`;
        await mobileApi.sendMessage(serverUrl, token, conversationId, mention, { aiMode: useMode });
      } else {
        await onSendPublicUtterance(text);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось спросить Плюшкина";
      if (onError) onError(msg);
      else Alert.alert("Ошибка", msg);
    } finally {
      setBusy(false);
    }
  };

  const sharePrivateToChat = async (entry: PrivateDialogueEntry) => {
    if (!canUseChat || !serverUrl || !token || !conversationId || sharingId) return;
    setSharingId(entry.id);
    try {
      await mobileApi.sendMessage(
        serverUrl,
        token,
        conversationId,
        `**Из ответа Плюшкина («${entry.prompt.slice(0, 80)}»):**\n\n${entry.answer}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось отправить в чат";
      if (onError) onError(msg);
      else Alert.alert("Ошибка", msg);
    } finally {
      setSharingId(null);
    }
  };

  const showSlash = !hideComposer && /^\/[\p{L}\p{N}_-]*$/u.test(input.trim());

  return (
    <View style={s.root}>
      <View style={s.topBanner}>
        <View style={{ flex: 1 }}>
          <Text style={s.topBannerTitle}>Интерактивный диалог</Text>
          <Text style={s.topBannerSub}>Транскрипт учтён · приватные заметки сохраняются</Text>
        </View>
        {onRequestCatchUp ? (
          <Pressable style={s.catchBtn} onPress={onRequestCatchUp}>
            <Ionicons name="time-outline" size={13} color={colors.primary} />
            <Text style={s.catchTxt}>Сводка</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
      >
        {timeline.length === 0 && !busy && !pendingPrivate && !aiProgress ? (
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
                  onPress={() => {
                    void submit(qp.prompt, qp.mode);
                  }}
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
              const text = isAi ? msg.content : stripPlushkinMention(msg.content);
              return isAi ? (
                <View key={msg.id} style={s.aiBubble}>
                  <View style={s.aiHead}>
                    <Ionicons name="sparkles" size={12} color={colors.primary} />
                    <Text style={s.aiAuthor}>Плюшкин</Text>
                    <Text style={s.msgTime}>{formatShortTime(msg.createdAt)}</Text>
                  </View>
                  <MobilePlushkinAiHeader aiMeta={msg.aiMeta} />
                  <MobileMarkdownText content={text} sources={msg.aiMeta?.sources} />
                  <MobilePlushkinAiFooter
                    content={msg.content}
                    aiMeta={msg.aiMeta}
                    serverUrl={serverUrl}
                    token={token ?? undefined}
                    canInteract={canManageInsights}
                    isLatestAi={msg.id === latestAiId}
                    onSendFollowUp={(fu) => {
                      void submit(fu);
                    }}
                    onRegenerate={(opts) => {
                      void handleRegenerate(msg, opts);
                    }}
                    onFeedback={(fb) => {
                      void handleFeedback(msg, fb);
                    }}
                    onSwitchVersion={(idx) => {
                      void handleSwitchVersion(msg, idx);
                    }}
                  />
                </View>
              ) : (
                <View key={msg.id} style={s.userBubble}>
                  <Text style={s.userMeta}>
                    {msg.senderName} · в чат · {formatShortTime(msg.createdAt)}
                  </Text>
                  <Text style={s.userText}>{text}</Text>
                </View>
              );
            }
            const e = item.entry;
            return (
              <View key={e.id} style={s.pair}>
                <View style={s.userBubble}>
                  <Text style={s.userMeta}>Вы · только вам · {formatShortTime(e.createdAt)}</Text>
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
                    <Text style={s.msgTime}>{formatShortTime(e.createdAt)}</Text>
                  </View>
                  <MobilePlushkinAiHeader aiMeta={e.aiMeta} />
                  <MobileMarkdownText content={e.answer} sources={e.aiMeta?.sources} />
                  <View style={s.actRow}>
                    <Pressable
                      style={s.copyBtn}
                      onPress={() => {
                        void copyText(e.answer).then((ok) => {
                          if (!ok) return;
                          setCopiedId(e.id);
                          setTimeout(() => setCopiedId((c) => (c === e.id ? null : c)), 1600);
                        });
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
                      <Pressable
                        disabled={sharingId === e.id}
                        style={s.copyBtn}
                        onPress={() => {
                          void sharePrivateToChat(e);
                        }}
                      >
                        {sharingId === e.id ? (
                          <ActivityIndicator size="small" color={colors.violetText} />
                        ) : (
                          <Ionicons
                            name="share-social-outline"
                            size={12}
                            color={colors.violetText}
                          />
                        )}
                        <Text style={[s.copyTxt, { color: colors.violetText }]}>
                          {sharingId === e.id ? "Отправка..." : "В чат встречи"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {e.aiMeta?.followUps?.length ? (
                    <View style={s.followRow}>
                      {e.aiMeta.followUps.slice(0, 3).map((fu) => (
                        <Pressable
                          key={fu}
                          style={s.followChip}
                          onPress={() => {
                            void submit(fu);
                          }}
                        >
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

        {pendingPrivate?.prompt ? (
          <View style={s.userBubble}>
            <Text style={s.userMeta}>Вы · только вам</Text>
            <Text style={s.userText}>{pendingPrivate.prompt}</Text>
          </View>
        ) : null}
        {aiProgress ? (
          <MobilePlushkinProgressCard progress={aiProgress} onStop={handleStopPublic} />
        ) : null}
        {(busy || Boolean(pendingPrivate)) && !aiProgress ? (
          <View style={s.pendingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={s.pendingTxt}>Плюшкин готовит ответ…</Text>
            <Pressable
              style={s.stopBtn}
              onPress={() => {
                if (meetingId) cancelPendingPrivateQuestion(meetingId);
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

      {!hideComposer ? (
        <View style={s.composer}>
          <View style={s.modeRow}>
            {PLUSHKIN_MODE_CATALOG.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => setMode(m.id)}
                style={[s.modePill, mode === m.id && s.modePillActive]}
              >
                <Text style={[s.modeTxt, mode === m.id && s.modeTxtActive]}>{m.shortLabel}</Text>
              </Pressable>
            ))}
            {canAskPrivate ? (
              <Pressable
                onPress={() => setPrivateMode((p) => !p)}
                style={[s.privPill, privateMode && s.privPillActive]}
              >
                <Ionicons
                  name={privateMode ? "lock-closed" : "chatbubble-ellipses-outline"}
                  size={11}
                  color={privateMode ? colors.violetText : colors.textMuted}
                />
                <Text style={[s.privTxt, privateMode && s.privTxtActive]}>
                  {privateMode ? "Приватно" : "В чат"}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={s.inputRow}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={
                privateMode && canAskPrivate
                  ? "Спросить Плюшкина приватно или /команда..."
                  : "Спросить Плюшкина (увидят все)..."
              }
              placeholderTextColor={colors.textDim}
              multiline
              maxLength={600}
              returnKeyType="send"
              submitBehavior="submit"
              enablesReturnKeyAutomatically
              onSubmitEditing={() => {
                if (canSubmitInputText(input, busy || Boolean(pendingPrivate))) {
                  void submit(input);
                }
              }}
              style={s.input}
            />
            <Pressable
              disabled={!input.trim() || busy || Boolean(pendingPrivate)}
              onPress={() => {
                void submit(input);
              }}
              style={[
                s.sendBtn,
                (!input.trim() || busy || Boolean(pendingPrivate)) && { opacity: 0.45 },
              ]}
            >
              <Ionicons name="send" size={16} color="#fff" />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}
