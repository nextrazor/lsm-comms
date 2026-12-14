import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import {
  type ActiveAgentSessionDTO,
  type AgentHeartbeatEventDTO,
  type AgentMode,
  type AgentToolExecutionDTO,
  type AgentToolProgressEventDTO,
  findMobileTtsVoicePreset,
  type MeetingCatchUpResponseDTO,
  type RegisteredAgentDTO,
  type TranscriptUtteranceDTO,
  type TtsEngine,
} from "../types";
import { Badge, Btn, EmptyState, ErrorBanner, TtsVoicePicker } from "../ui";
import { MobileMarkdownText } from "./MobileMarkdownText";
import { fmtTime, usePlushkinTabStyles } from "./plushkinMeetingUtils";
import { HEARTBEAT_DECISION_META, keyedStrings } from "./plushkinModalHelpers";

const PROVIDER_COLOR: Record<AgentToolExecutionDTO["provider"], string> = {
  jira: "#60a5fa",
  confluence: "#34d399",
  comms: "#c084fc",
  room: "#fbbf24",
  web: "#38bdf8",
};
const isSafeHttp = (url?: string | null): url is string =>
  Boolean(url && /^https?:\/\//i.test(url));

export function MobilePlushkinOverviewTab({
  isHost,
  canManageInsights,
  agents,
  effectiveAgentId,
  onSelectAgentId,
  activeAgent,
  busy,
  onInvite,
  onSwitchMode,
  onDisconnect,
  onStopSpeech,
  voiceMuted,
  onToggleVoiceMuted,
  recordingVoice,
  serverSttAvailable,
  sttStatusText,
  ttsEngine,
  ttsVoice,
  canChangeVoice,
  voiceChanging,
  voicePickerOpen,
  onToggleVoicePicker,
  onChangeVoice,
  toolProgress,
  catchUp,
  catchUpLoading,
  catchUpError,
  catchUpCollapsed,
  onToggleCatchUpCollapsed,
  onRequestCatchUp,
  latestHeartbeat,
  heartbeatExpanded,
  onToggleHeartbeatExpanded,
  segments,
  onOpenTranscript,
  toolLogs,
}: {
  isHost: boolean;
  canManageInsights: boolean;
  agents: RegisteredAgentDTO[];
  effectiveAgentId: string;
  onSelectAgentId: (id: string) => void;
  activeAgent: ActiveAgentSessionDTO | null;
  busy: boolean;
  onInvite: (mode: AgentMode, agentId?: string) => void;
  onSwitchMode: (mode: AgentMode) => void;
  onDisconnect: () => void;
  onStopSpeech: () => void;
  voiceMuted: boolean;
  onToggleVoiceMuted?: () => void;
  recordingVoice: boolean;
  serverSttAvailable: boolean;
  sttStatusText: string;
  ttsEngine?: string;
  ttsVoice?: string;
  canChangeVoice: boolean;
  voiceChanging: boolean;
  voicePickerOpen: boolean;
  onToggleVoicePicker: () => void;
  onChangeVoice?: (engine: string, voice: string) => Promise<void>;
  toolProgress: AgentToolProgressEventDTO | null;
  catchUp: MeetingCatchUpResponseDTO | null;
  catchUpLoading: boolean;
  catchUpError: string | null;
  catchUpCollapsed: boolean;
  onToggleCatchUpCollapsed: () => void;
  onRequestCatchUp?: (sinceMinutes?: number) => void;
  latestHeartbeat: AgentHeartbeatEventDTO | null;
  heartbeatExpanded: boolean;
  onToggleHeartbeatExpanded: () => void;
  segments: TranscriptUtteranceDTO[];
  onOpenTranscript: () => void;
  toolLogs: AgentToolExecutionDTO[];
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinTabStyles();
  const heartbeatMeta = latestHeartbeat ? HEARTBEAT_DECISION_META[latestHeartbeat.decision] : null;
  const miniSegments = segments.slice(-15);

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
    >
      <View style={s.card}>
        {!isHost && !activeAgent ? (
          <Text style={s.muted}>
            Подключать ИИ-агента может организатор встречи или участник звонка.
          </Text>
        ) : null}
        {isHost && !activeAgent ? (
          <View style={{ gap: 8 }}>
            {agents.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {agents.map((a) => (
                  <Pressable
                    key={a.id}
                    hitSlop={8}
                    onPress={() => onSelectAgentId(a.id)}
                    style={[s.chip, a.id === effectiveAgentId && s.chipActive]}
                  >
                    <Text style={[s.chipText, a.id === effectiveAgentId && s.chipTextActive]}>
                      {a.displayName}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            <View style={s.rowGap}>
              <Pressable
                disabled={busy || !effectiveAgentId}
                onPress={() => onInvite("active_voice", effectiveAgentId)}
                style={({ pressed }) => [s.modeBtn, s.modeBtnPrimary, pressed && { opacity: 0.72 }]}
              >
                <Text style={s.modeTitle}>Активный Плюшкин</Text>
                <Text style={s.modeDesc}>Голосовые ответы и команды</Text>
              </Pressable>
              <Pressable
                disabled={busy || !effectiveAgentId}
                onPress={() => onInvite("passive_notetaker", effectiveAgentId)}
                style={({ pressed }) => [s.modeBtn, pressed && { opacity: 0.72 }]}
              >
                <Text style={s.modeTitle}>Постобработка</Text>
                <Text style={s.modeDesc}>Запись → Саммари</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {activeAgent ? (
          <View style={s.wrap}>
            {isHost ? (
              <>
                <Pressable
                  disabled={busy}
                  onPress={() => onSwitchMode("active_voice")}
                  style={[s.chip, activeAgent.mode === "active_voice" && s.chipActive]}
                >
                  <Text
                    style={[s.chipText, activeAgent.mode === "active_voice" && s.chipTextActive]}
                  >
                    Активный
                  </Text>
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={() => onSwitchMode("passive_notetaker")}
                  style={[s.chip, activeAgent.mode === "passive_notetaker" && s.chipActive]}
                >
                  <Text
                    style={[
                      s.chipText,
                      activeAgent.mode === "passive_notetaker" && s.chipTextActive,
                    ]}
                  >
                    Постобработка
                  </Text>
                </Pressable>
              </>
            ) : (
              <Badge
                label={
                  activeAgent.mode === "active_voice" ? "Режим: Активный" : "Режим: Постобработка"
                }
                tone="violet"
              />
            )}
            {activeAgent.status === "speaking" ? (
              <Pressable onPress={onStopSpeech} style={s.warnChip}>
                <Text style={s.chipTextActive}>Прервать</Text>
              </Pressable>
            ) : null}
            {onToggleVoiceMuted ? (
              <Pressable onPress={onToggleVoiceMuted} style={[s.chip, voiceMuted && s.warnChip]}>
                <Text style={[s.chipText, voiceMuted && s.chipTextActive]}>
                  {voiceMuted ? "Без звука" : "Голос вкл"}
                </Text>
              </Pressable>
            ) : null}
            {isHost ? (
              <Pressable disabled={busy} onPress={onDisconnect} style={s.dangerChip}>
                <Text style={s.chipTextActive}>Отключить</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={s.sttBanner}>
          <Ionicons
            name={recordingVoice ? "radio-button-on" : "mic-outline"}
            size={15}
            color={
              recordingVoice
                ? colors.danger
                : serverSttAvailable
                  ? colors.success
                  : colors.textMuted
            }
          />
          <Text style={s.sttText} numberOfLines={2}>
            {sttStatusText}
          </Text>
        </View>

        <View style={s.voiceBox}>
          <View style={s.rowBetween}>
            <View style={s.rowGap}>
              <Ionicons name="volume-medium-outline" size={15} color={colors.violetText} />
              <Text style={s.sttText} numberOfLines={1}>
                Голос:{" "}
                {findMobileTtsVoicePreset(ttsVoice)?.shortLabel || ttsVoice || ttsEngine || "Авто"}
              </Text>
            </View>
            {canChangeVoice && onChangeVoice ? (
              <Pressable disabled={voiceChanging} onPress={onToggleVoicePicker} style={s.chip}>
                <Text style={s.chipText}>
                  {voiceChanging ? "Сохраняю..." : voicePickerOpen ? "Скрыть" : "Сменить"}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {voicePickerOpen && canChangeVoice && onChangeVoice ? (
            <TtsVoicePicker
              engine={(ttsEngine as TtsEngine) || "auto"}
              voice={ttsVoice || ""}
              showEngineTabs={false}
              compact
              disabled={voiceChanging}
              onSelect={(eng, v) => {
                void onChangeVoice(eng, v).then(onToggleVoicePicker);
              }}
            />
          ) : null}
        </View>
      </View>

      {toolProgress ? (
        <View
          style={[
            s.card,
            toolProgress.status === "done" && { borderColor: colors.success },
            toolProgress.status === "error" && { borderColor: colors.danger },
          ]}
        >
          <View style={s.rowGap}>
            {toolProgress.status === "running" ? (
              <ActivityIndicator size="small" color={colors.violetText} />
            ) : (
              <Ionicons
                name={toolProgress.status === "done" ? "checkmark-circle" : "alert-circle"}
                size={18}
                color={toolProgress.status === "done" ? colors.success : colors.danger}
              />
            )}
            <View style={{ flex: 1 }}>
              <Text style={s.toolProv}>
                {toolProgress.provider.toUpperCase()} · {toolProgress.toolName}
              </Text>
              <Text style={s.cardText}>{toolProgress.label}</Text>
            </View>
          </View>
        </View>
      ) : null}

      {onRequestCatchUp ? (
        <View style={s.card}>
          <View style={s.rowGap}>
            <Btn
              testID="plushkin-catchup-btn"
              label="Что я пропустил?"
              icon="time-outline"
              loading={catchUpLoading}
              disabled={!canManageInsights}
              onPress={() => onRequestCatchUp()}
              style={{ flex: 1 }}
            />
            <Btn
              label="10 мин"
              variant="secondary"
              disabled={!canManageInsights || catchUpLoading}
              onPress={() => onRequestCatchUp(10)}
            />
          </View>
          <ErrorBanner message={catchUpError} />
          {catchUp ? (
            <View style={s.catchUpCard}>
              <View style={s.rowBetween}>
                <Text style={s.catchUpTitle}>Личная сводка · {fmtTime(catchUp.generatedAt)}</Text>
                <Pressable onPress={onToggleCatchUpCollapsed}>
                  <Text style={s.linkText}>{catchUpCollapsed ? "Развернуть" : "Свернуть"}</Text>
                </Pressable>
              </View>
              {!catchUpCollapsed ? (
                <View style={{ gap: 6 }}>
                  <MobileMarkdownText content={catchUp.summary} />
                  {keyedStrings(catchUp.decisions).map((d) => (
                    <Text key={d.key} style={s.muted}>
                      ✓ {d.text}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {latestHeartbeat ? (
        <View style={s.card}>
          <View style={s.rowBetween}>
            <Text style={s.secTitle}>
              Текущая сводка • {Math.round(latestHeartbeat.confidence * 100)}%
            </Text>
            {heartbeatMeta ? <Badge label={heartbeatMeta.label} tone={heartbeatMeta.tone} /> : null}
          </View>
          <MobileMarkdownText
            content={
              latestHeartbeat.summary.length > 180 && !heartbeatExpanded
                ? `${latestHeartbeat.summary.slice(0, 180)}…`
                : latestHeartbeat.summary
            }
          />
          {latestHeartbeat.summary.length > 180 ? (
            <Pressable onPress={onToggleHeartbeatExpanded}>
              <Text style={s.linkText}>{heartbeatExpanded ? "Свернуть" : "Развернуть"}</Text>
            </Pressable>
          ) : null}
          {latestHeartbeat.reason ? <Text style={s.muted}>{latestHeartbeat.reason}</Text> : null}
        </View>
      ) : null}

      {miniSegments.length > 0 ? (
        <View style={s.card}>
          <View style={s.rowBetween}>
            <Text style={s.secTitle}>Транскрипт ({segments.length})</Text>
            <Pressable onPress={onOpenTranscript}>
              <Text style={s.linkText}>Весь и экспорт →</Text>
            </Pressable>
          </View>
          {miniSegments.map((seg) => (
            <Text key={seg.id} style={s.miniSeg} numberOfLines={2}>
              <Text style={{ fontWeight: "700", color: colors.primary }}>{seg.speakerName}: </Text>
              {seg.text}
            </Text>
          ))}
        </View>
      ) : null}

      {toolLogs.length > 0 ? (
        <View style={s.card}>
          <Text style={s.secTitle}>Действия</Text>
          {toolLogs.slice(0, 8).map((log) => (
            <View key={log.id} style={s.toolItem}>
              <View style={s.rowBetween}>
                <Text
                  style={[s.toolProv, { color: PROVIDER_COLOR[log.provider] ?? colors.primary }]}
                >
                  {log.provider.toUpperCase()} • {log.toolName}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "700",
                    color: log.status === "ok" ? colors.successText : colors.dangerText,
                  }}
                >
                  {log.status === "ok" ? "OK" : "ERR"}
                </Text>
              </View>
              <Text style={s.cardText}>{log.summary}</Text>
              {isSafeHttp(log.url) ? (
                <Pressable
                  onPress={() => {
                    if (log.url) void Linking.openURL(log.url).catch(() => {});
                  }}
                >
                  <Text style={s.linkText}>Открыть ссылку</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {!latestHeartbeat && toolLogs.length === 0 && !toolProgress && miniSegments.length === 0 ? (
        <EmptyState
          icon="sparkles-outline"
          title="Пока нет событий"
          subtitle="Отправьте команду Плюшкину ниже — здесь появятся сводка, транскрипт и действия."
        />
      ) : null}
    </ScrollView>
  );
}
