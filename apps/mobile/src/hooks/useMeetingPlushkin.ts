import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import {
  MobileAgentAudioPlayer,
  MobileFloorBargeInTracker,
  type MobileFloorSpeakerSample,
} from "../agentAudio";
import { mobileApi } from "../api";
import type { MobileAudioChunkInput } from "../components/PlushkinModal";
import type {
  ActiveAgentSessionDTO,
  AgentHeartbeatEventDTO,
  AgentMode,
  AgentSpeechEventDTO,
  AgentToolExecutionDTO,
  AgentToolProgressEventDTO,
  MeetingActionItemDTO,
  MeetingActionItemStatus,
  MeetingAiInsightsDTO,
  MeetingCatchUpResponseDTO,
  RegisteredAgentDTO,
  ServerToClientEvents,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
  TtsEngine,
  UserRole,
} from "../types";

export function useMeetingPlushkin({
  serverUrl,
  token,
  callSessionId,
  currentUserRole,
  initialActiveAgent,
  activeBreakoutRoomIdRef,
}: {
  serverUrl: string;
  token: string;
  callSessionId: string;
  currentUserRole?: UserRole;
  initialActiveAgent: ActiveAgentSessionDTO | null;
  activeBreakoutRoomIdRef: { current: string | null };
}) {
  const [agents, setAgents] = useState<RegisteredAgentDTO[]>([]);
  const [activeAgent, setActiveAgent] = useState<ActiveAgentSessionDTO | null>(initialActiveAgent);
  const activeAgentRef = useRef(activeAgent);
  activeAgentRef.current = activeAgent;

  const [agentBusy, setAgentBusy] = useState(false);
  const [agentAudioSpeaking, setAgentAudioSpeaking] = useState(false);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptUtteranceDTO[]>([]);
  const [latestHeartbeat, setLatestHeartbeat] = useState<AgentHeartbeatEventDTO | null>(null);
  const [toolLogs, setToolLogs] = useState<AgentToolExecutionDTO[]>([]);
  const [insights, setInsights] = useState<MeetingAiInsightsDTO | null>(null);
  const [talkTime, setTalkTime] = useState<SpeakerTalkTimeDTO[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [toolProgress, setToolProgress] = useState<AgentToolProgressEventDTO | null>(null);
  const [catchUp, setCatchUp] = useState<MeetingCatchUpResponseDTO | null>(null);
  const [catchUpLoading, setCatchUpLoading] = useState(false);
  const [catchUpError, setCatchUpError] = useState<string | null>(null);
  const [togglingActionItemId, setTogglingActionItemId] = useState<string | null>(null);
  const [creatingJiraItemId, setCreatingJiraItemId] = useState<string | null>(null);
  const [insightsActionError, setInsightsActionError] = useState<string | null>(null);
  const [lastSpeechBanner, setLastSpeechBanner] = useState<AgentSpeechEventDTO | null>(null);
  const [agentVoiceMuted, setAgentVoiceMuted] = useState(false);
  const agentVoiceMutedRef = useRef(agentVoiceMuted);
  agentVoiceMutedRef.current = agentVoiceMuted;

  const [serverSttAvailable, setServerSttAvailable] = useState(true);
  const [plushkinTtsEngine, setPlushkinTtsEngine] = useState("auto");
  const [plushkinTtsVoice, setPlushkinTtsVoice] = useState("ru_m5");
  const [plushkinVoiceChanging, setPlushkinVoiceChanging] = useState(false);

  const mobileAudioPlayerRef = useRef<MobileAgentAudioPlayer | null>(null);
  const mobileBargeInTrackerRef = useRef(new MobileFloorBargeInTracker());
  const lastMobileFloorKeyRef = useRef("");
  const bargeInSentDuringSpeechRef = useRef(false);
  const speechBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolProgressClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mobileAudioPlayerRef.current?.setMuted(agentVoiceMuted);
  }, [agentVoiceMuted]);

  const mergeInsightsIfNewer = useCallback((next: MeetingAiInsightsDTO | null) => {
    setInsights((prev) => {
      if (!next) return prev ?? null;
      if (!prev) return next;
      const pMs = Date.parse(prev.updatedAt);
      const nMs = Date.parse(next.updatedAt);
      return Number.isFinite(pMs) && Number.isFinite(nMs) && nMs < pMs ? prev : next;
    });
  }, []);

  const refreshTranscript = useCallback(() => {
    if (currentUserRole === "guest") return;
    void mobileApi
      .getMeetingTranscript(serverUrl, token, callSessionId)
      .then((res) => {
        setTranscriptSegments(res.segments);
        if (res.latestHeartbeat) setLatestHeartbeat(res.latestHeartbeat);
        setToolLogs(res.toolLogs);
      })
      .catch(() => {
        // Transient error ignored
      });
  }, [callSessionId, currentUserRole, serverUrl, token]);

  const refreshInsights = useCallback(() => {
    if (currentUserRole === "guest") return;
    setInsightsLoading(true);
    void mobileApi
      .getMeetingInsights(serverUrl, token, callSessionId)
      .then((res) => {
        mergeInsightsIfNewer(res.insights ?? null);
        setTalkTime(res.talkTime);
      })
      .catch(() => {
        // Transient error ignored
      })
      .finally(() => setInsightsLoading(false));
  }, [callSessionId, currentUserRole, mergeInsightsIfNewer, serverUrl, token]);

  const refreshPlushkinCatalog = useCallback(() => {
    void mobileApi
      .getAiClientSettings(serverUrl)
      .then((s) => {
        setServerSttAvailable(s.serverSttAvailable ?? s.serverSttEngine !== "none");
        if (s.ttsEngine) setPlushkinTtsEngine(s.ttsEngine);
        if (s.ttsVoice) setPlushkinTtsVoice(s.ttsVoice);
      })
      .catch(() => {
        // Keep defaults
      });
    void mobileApi
      .listAgents(serverUrl, token)
      .then((res) => setAgents(res.agents))
      .catch(() => {
        // Keep empty agents
      });
  }, [serverUrl, token]);

  const createAudioPlayerSession = useCallback(() => {
    const player = new MobileAgentAudioPlayer((speaking) => setAgentAudioSpeaking(speaking));
    player.setMuted(agentVoiceMutedRef.current);
    mobileAudioPlayerRef.current = player;
    return () => {
      if (speechBannerTimerRef.current) clearTimeout(speechBannerTimerRef.current);
      if (toolProgressClearTimerRef.current) clearTimeout(toolProgressClearTimerRef.current);
      player.stop();
      mobileAudioPlayerRef.current = null;
    };
  }, []);

  const onSocketAgentStatus = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:agent_status"]>[0]) => {
      if (ev.meetingId !== callSessionId) return;
      if (ev.status === "disconnected" || ev.status === "error") {
        bargeInSentDuringSpeechRef.current = false;
        setActiveAgent(null);
        setToolProgress(null);
        mobileAudioPlayerRef.current?.stop();
        return;
      }
      if (ev.status === "listening") {
        bargeInSentDuringSpeechRef.current = false;
        mobileAudioPlayerRef.current?.stopSpeakingTimer();
      } else if (ev.status !== "speaking") {
        bargeInSentDuringSpeechRef.current = false;
      }
      setActiveAgent({
        sessionId: ev.sessionId,
        agentId: ev.agentId,
        displayName: ev.displayName,
        mode: ev.mode,
        status: ev.status,
        detail: ev.detail ?? null,
      });
    },
    [callSessionId],
  );

  const onSocketTranscriptSegment = useCallback(
    (seg: TranscriptUtteranceDTO) => {
      if (seg.meetingId === callSessionId) {
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-149), seg],
        );
      }
    },
    [callSessionId],
  );

  const onSocketAgentSpeech = useCallback(
    (sp: AgentSpeechEventDTO) => {
      if (sp.meetingId !== callSessionId || activeBreakoutRoomIdRef.current !== null) return;
      bargeInSentDuringSpeechRef.current = false;
      mobileAudioPlayerRef.current?.play(sp);
      setLastSpeechBanner(sp);
      if (speechBannerTimerRef.current) clearTimeout(speechBannerTimerRef.current);
      speechBannerTimerRef.current = setTimeout(() => {
        speechBannerTimerRef.current = null;
        setLastSpeechBanner((cur) => (cur?.speechId === sp.speechId ? null : cur));
      }, 7000);
    },
    [activeBreakoutRoomIdRef, callSessionId],
  );

  const onSocketAgentSpeechCancel = useCallback(
    (ev: { meetingId: string }) => {
      if (ev.meetingId !== callSessionId) return;
      bargeInSentDuringSpeechRef.current = false;
      mobileAudioPlayerRef.current?.stop();
      if (speechBannerTimerRef.current) clearTimeout(speechBannerTimerRef.current);
      speechBannerTimerRef.current = null;
      setLastSpeechBanner(null);
    },
    [callSessionId],
  );

  const onSocketToolProgress = useCallback(
    (ev: AgentToolProgressEventDTO) => {
      if (ev.callSessionId !== callSessionId) return;
      setToolProgress(ev);
      if (toolProgressClearTimerRef.current) clearTimeout(toolProgressClearTimerRef.current);
      if (ev.status !== "running") {
        toolProgressClearTimerRef.current = setTimeout(() => {
          toolProgressClearTimerRef.current = null;
          setToolProgress((cur) =>
            cur && cur.toolName === ev.toolName && cur.status === ev.status ? null : cur,
          );
        }, 4500);
      }
    },
    [callSessionId],
  );

  const handleFloorUpdate = useCallback(
    (samples: MobileFloorSpeakerSample[], forceSend = false): boolean => {
      if (
        activeBreakoutRoomIdRef.current !== null ||
        activeAgentRef.current?.mode !== "active_voice"
      ) {
        mobileBargeInTrackerRef.current.reset();
        lastMobileFloorKeyRef.current = "";
        return false;
      }
      const pState = mobileAudioPlayerRef.current?.getPlaybackState() ?? {
        isPlaying: false,
        priority: null,
        startedAtMs: 0,
      };
      const evalRes = mobileBargeInTrackerRef.current.evaluate(samples, pState, Date.now());
      const bargeIn = evalRes.shouldBargeIn && !bargeInSentDuringSpeechRef.current;
      if (bargeIn) {
        bargeInSentDuringSpeechRef.current = true;
        mobileAudioPlayerRef.current?.stop();
      }
      const sorted = samples.map((s) => s.identity).sort();
      const key = `${sorted.join(",")}|${bargeIn ? "1" : "0"}`;
      if (forceSend || key !== lastMobileFloorKeyRef.current || bargeIn) {
        lastMobileFloorKeyRef.current = key;
        void mobileApi
          .updateAgentFloor(serverUrl, token, callSessionId, {
            speakingIdentities: sorted,
            bargeIn,
          })
          .catch(() => {
            // Transient floor error ignored
          });
      }
      return bargeIn;
    },
    [activeBreakoutRoomIdRef, callSessionId, serverUrl, token],
  );

  const handleInviteAgent = useCallback(
    async (mode: AgentMode, agentId?: string) => {
      if (agentBusy) return;
      const target =
        (agentId ? agents.find((a) => a.id === agentId) : undefined) ??
        agents.find((a) => a.slug === "plushkin") ??
        agents[0];
      if (!target) return Alert.alert("Плюшкин", "Агент пока недоступен в пуле сервера.");
      setAgentBusy(true);
      try {
        const res = await mobileApi.inviteAgent(serverUrl, token, callSessionId, target.id, mode);
        setActiveAgent({
          sessionId: res.session.id,
          agentId: target.id,
          displayName: target.displayName,
          mode,
          status: "requested",
        });
      } catch (err) {
        Alert.alert(
          "Плюшкин",
          err instanceof Error ? err.message : "Не удалось подключить ИИ-агента",
        );
      } finally {
        setAgentBusy(false);
      }
    },
    [agentBusy, agents, callSessionId, serverUrl, token],
  );

  const handleSwitchAgentMode = useCallback(
    async (mode: AgentMode) => {
      if (agentBusy || !activeAgent || activeAgent.mode === mode) return;
      setAgentBusy(true);
      try {
        await mobileApi.switchAgentMode(serverUrl, token, callSessionId, mode);
        setActiveAgent((prev) => (prev ? { ...prev, mode } : prev));
      } catch (err) {
        Alert.alert("Плюшкин", err instanceof Error ? err.message : "Не удалось переключить режим");
      } finally {
        setAgentBusy(false);
      }
    },
    [activeAgent, agentBusy, callSessionId, serverUrl, token],
  );

  const handleDisconnectAgent = useCallback(async () => {
    if (agentBusy || !activeAgent) return;
    setAgentBusy(true);
    try {
      await mobileApi.disconnectAgent(serverUrl, token, callSessionId, activeAgent.sessionId);
      bargeInSentDuringSpeechRef.current = false;
      setActiveAgent(null);
      setToolProgress(null);
      mobileAudioPlayerRef.current?.stop();
    } catch (err) {
      Alert.alert("Плюшкин", err instanceof Error ? err.message : "Не удалось отключить агента");
    } finally {
      setAgentBusy(false);
    }
  }, [activeAgent, agentBusy, callSessionId, serverUrl, token]);

  const handleStopAgentSpeech = useCallback(() => {
    bargeInSentDuringSpeechRef.current = false;
    mobileAudioPlayerRef.current?.stop();
    setLastSpeechBanner(null);
    void mobileApi.stopAgentSpeech(serverUrl, token, callSessionId).catch(() => {
      // Transient cancel error ignored
    });
  }, [callSessionId, serverUrl, token]);

  const handleSendMobileUtterance = useCallback(
    async (text: string) => {
      const res = await mobileApi.submitTranscriptUtterance(serverUrl, token, callSessionId, {
        text,
        source: "manual",
        forceDirect: true,
      });
      if (res.utterance) onSocketTranscriptSegment(res.utterance);
    },
    [callSessionId, onSocketTranscriptSegment, serverUrl, token],
  );

  const handleSendMobileAudioChunk = useCallback(
    async (chunk: MobileAudioChunkInput) => {
      const res = await mobileApi.submitTranscriptAudioChunk(serverUrl, token, callSessionId, {
        ...chunk,
        source: "server_stt",
      });
      if (res.utterance) onSocketTranscriptSegment(res.utterance);
      return {
        utterance: res.utterance,
        ignored: res.ignored,
        engine: res.engine,
        latencyMs: res.latencyMs,
      };
    },
    [callSessionId, onSocketTranscriptSegment, serverUrl, token],
  );

  const handleRequestCatchUp = useCallback(
    async (sinceMinutes?: number) => {
      if (catchUpLoading) return;
      setCatchUpError(null);
      setCatchUpLoading(true);
      try {
        setCatchUp(
          await mobileApi.requestPlushkinCatchUp(serverUrl, token, callSessionId, sinceMinutes),
        );
      } catch (err) {
        setCatchUpError(err instanceof Error ? err.message : "Не удалось получить сводку");
      } finally {
        setCatchUpLoading(false);
      }
    },
    [callSessionId, catchUpLoading, serverUrl, token],
  );

  const handleToggleActionItem = useCallback(
    async (item: MeetingActionItemDTO) => {
      if (togglingActionItemId) return;
      const nextStatus: MeetingActionItemStatus = item.status === "done" ? "open" : "done";
      setInsightsActionError(null);
      setTogglingActionItemId(item.id);
      try {
        mergeInsightsIfNewer(
          (
            await mobileApi.toggleMeetingActionItem(
              serverUrl,
              token,
              callSessionId,
              item.id,
              nextStatus,
            )
          ).insights,
        );
      } catch (err) {
        setInsightsActionError(err instanceof Error ? err.message : "Не удалось обновить статус");
      } finally {
        setTogglingActionItemId(null);
      }
    },
    [callSessionId, mergeInsightsIfNewer, serverUrl, togglingActionItemId, token],
  );

  const handleCreateJiraFromActionItem = useCallback(
    async (item: MeetingActionItemDTO) => {
      if (creatingJiraItemId || item.jiraKey) return;
      setInsightsActionError(null);
      setCreatingJiraItemId(item.id);
      try {
        mergeInsightsIfNewer(
          (await mobileApi.createJiraFromActionItem(serverUrl, token, callSessionId, item.id))
            .insights,
        );
      } catch (err) {
        setInsightsActionError(
          err instanceof Error ? err.message : "Не удалось создать Jira-задачу",
        );
      } finally {
        setCreatingJiraItemId(null);
      }
    },
    [callSessionId, creatingJiraItemId, mergeInsightsIfNewer, serverUrl, token],
  );

  const handleChangePlushkinVoice = useCallback(
    async (engine: string, voice: string) => {
      if (currentUserRole !== "admin") return;
      setPlushkinVoiceChanging(true);
      try {
        const res = await mobileApi.updateAdminAiConfig(serverUrl, token, {
          ttsEngine: engine as TtsEngine,
          ttsVoice: voice,
        });
        setPlushkinTtsEngine(res.config.ttsEngine);
        setPlushkinTtsVoice(res.config.ttsVoice);
      } finally {
        setPlushkinVoiceChanging(false);
      }
    },
    [currentUserRole, serverUrl, token],
  );

  return {
    agents,
    activeAgent,
    agentBusy,
    agentAudioSpeaking,
    transcriptSegments,
    latestHeartbeat,
    setLatestHeartbeat,
    toolLogs,
    setToolLogs,
    insights,
    talkTime,
    insightsLoading,
    toolProgress,
    catchUp,
    catchUpLoading,
    catchUpError,
    togglingActionItemId,
    creatingJiraItemId,
    insightsActionError,
    lastSpeechBanner,
    agentVoiceMuted,
    setAgentVoiceMuted,
    serverSttAvailable,
    plushkinTtsEngine,
    plushkinTtsVoice,
    plushkinVoiceChanging,
    refreshTranscript,
    refreshInsights,
    refreshPlushkinCatalog,
    mergeInsightsIfNewer,
    createAudioPlayerSession,
    onSocketAgentStatus,
    onSocketTranscriptSegment,
    onSocketAgentSpeech,
    onSocketAgentSpeechCancel,
    onSocketToolProgress,
    handleFloorUpdate,
    handleInviteAgent,
    handleSwitchAgentMode,
    handleDisconnectAgent,
    handleStopAgentSpeech,
    handleSendMobileUtterance,
    handleSendMobileAudioChunk,
    handleRequestCatchUp,
    handleToggleActionItem,
    handleCreateJiraFromActionItem,
    handleChangePlushkinVoice,
  };
}
