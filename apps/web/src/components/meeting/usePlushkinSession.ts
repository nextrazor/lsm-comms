import {
  type AgentHeartbeatEventDTO,
  type AgentMode,
  type AgentSpeechEventDTO,
  type AgentToolExecutionDTO,
  type AgentToolProgressEventDTO,
  type ClientSttMode,
  detectWakeWord,
  FloorBargeInTracker,
  type FloorSpeakerSample,
  findTtsVoicePreset,
  type JoinMeetingResponse,
  type MeetingAiInsightsDTO,
  type ServerToClientEvents,
  type SpeakerTalkTimeDTO,
  type TranscriptUtteranceDTO,
  type TtsEngine,
  type UserRole,
} from "@lsm/shared/client";
import { type Participant, type Room, RoomEvent, Track } from "livekit-client";
import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api, type RegisteredAgentDTO } from "../../api";
import { AgentAudioPlayer } from "../../lib/agentAudioPlayer";
import { ClientLocalSttController } from "../../lib/clientStt";
import type { ActiveAgentState, PushToastFn } from "./meetingTypes";

interface PlushkinSttStatus {
  state: "idle" | "loading_model" | "listening" | "error";
  engine: "server_vad" | "web_speech" | "off";
  detail?: string;
  progress?: number;
}

export interface PlushkinLiveState {
  sttStatus: PlushkinSttStatus;
  interimCaption: string;
  interimWakeDetected: boolean;
  transcriptSegments: TranscriptUtteranceDTO[];
  latestHeartbeat: AgentHeartbeatEventDTO | null;
  toolLogs: AgentToolExecutionDTO[];
  toolProgress: AgentToolProgressEventDTO | null;
  meetingInsights: MeetingAiInsightsDTO | null;
  speakerTalkTime: SpeakerTalkTimeDTO[];
}

export class PlushkinLiveStore {
  private snapshot: PlushkinLiveState = {
    sttStatus: { state: "idle", engine: "off" },
    interimCaption: "",
    interimWakeDetected: false,
    transcriptSegments: [],
    latestHeartbeat: null,
    toolLogs: [],
    toolProgress: null,
    meetingInsights: null,
    speakerTalkTime: [],
  };
  private listeners = new Set<() => void>();

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): PlushkinLiveState => this.snapshot;

  update(patch: Partial<PlushkinLiveState>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const cb of this.listeners) cb();
  }

  updateWith(updater: (prev: PlushkinLiveState) => PlushkinLiveState | null): void {
    const next = updater(this.snapshot);
    if (!next || next === this.snapshot) return;
    this.snapshot = next;
    for (const cb of this.listeners) cb();
  }
}

export function usePlushkinLiveState(store: PlushkinLiveStore): PlushkinLiveState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

interface UsePlushkinParams {
  session: JoinMeetingResponse;
  userToken: string | null;
  userRole?: UserRole;
  isEmployee: boolean;
  canManageAgent: boolean;
  room: Room;
  activeBreakoutRoomId: string | null;
  activeBreakoutRoomIdRef: MutableRefObject<string | null>;
  isDrawerOpenRef: MutableRefObject<boolean>;
  unmountedRef: MutableRefObject<boolean>;
  setActionError: (msg: string | null) => void;
  pushToast: PushToastFn;
}

export function usePlushkinSession({
  session,
  userToken,
  userRole,
  isEmployee,
  canManageAgent,
  room,
  activeBreakoutRoomId,
  activeBreakoutRoomIdRef,
  isDrawerOpenRef,
  unmountedRef,
  setActionError,
  pushToast,
}: UsePlushkinParams) {
  const [agents, setAgents] = useState<RegisteredAgentDTO[]>([]);
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const [activeAgent, setActiveAgent] = useState<ActiveAgentState>(
    session.meeting.activeAgentSession,
  );
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentVoiceMuted, setAgentVoiceMuted] = useState(false);
  const [isAgentPlayingAudio, setIsAgentPlayingAudio] = useState(false);
  const [sttMode, setSttMode] = useState<ClientSttMode>("auto");
  const liveStoreRef = useRef<PlushkinLiveStore | null>(null);
  if (!liveStoreRef.current) liveStoreRef.current = new PlushkinLiveStore();
  const liveStore = liveStoreRef.current;

  const [clientAiSettings, setClientAiSettings] = useState({
    wakeWords: [] as string[],
    serverSttAvailable: true,
  });
  const clientAiSettingsRef = useRef(clientAiSettings);
  clientAiSettingsRef.current = clientAiSettings;
  const [plushkinTtsEngine, setPlushkinTtsEngine] = useState<TtsEngine>("auto");
  const [plushkinTtsVoice, setPlushkinTtsVoice] = useState("ru_m5");
  const [plushkinVoiceChanging, setPlushkinVoiceChanging] = useState(false);
  const audioPlayerRef = useRef<AgentAudioPlayer | null>(null);
  const sttControllerRef = useRef<ClientLocalSttController | null>(null);
  const toolProgressClearTimerRef = useRef<number | null>(null);
  const insightsRefreshTimerRef = useRef<number | null>(null);
  const [localMicActive, setLocalMicActive] = useState(false);
  const [localMicMediaTrack, setLocalMicMediaTrack] = useState<MediaStreamTrack | null>(null);

  useEffect(() => {
    if (!canManageAgent || !userToken) return;
    let active = true;
    api
      .listAgents(userToken)
      .then((res) => {
        if (active) {
          setAgents(res.agents);
          setAgentsLoaded(true);
        }
      })
      .catch((err) => {
        if (active) {
          setAgentsLoaded(true);
          setAgentError(
            err instanceof Error ? err.message : "Не удалось загрузить список ИИ-агентов",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [canManageAgent, userToken]);

  const mergeInsightsIfNewer = useCallback(
    (next: MeetingAiInsightsDTO | null) => {
      if (!next) return;
      liveStore.updateWith((prev) => {
        const cur = prev.meetingInsights;
        if (!cur) return { ...prev, meetingInsights: next };
        const prevMs = Date.parse(cur.updatedAt);
        const nextMs = Date.parse(next.updatedAt);
        if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) return null;
        return { ...prev, meetingInsights: next };
      });
    },
    [liveStore],
  );

  const refreshInsights = useCallback(async () => {
    if (!isEmployee) return;
    try {
      const res = await api.getMeetingInsights(session.chatToken, session.meeting.id);
      if (!unmountedRef.current) {
        liveStore.updateWith((prev) => {
          const incoming = res?.insights ?? null;
          let nextInsights = prev.meetingInsights;
          if (incoming) {
            if (!nextInsights) nextInsights = incoming;
            else {
              const prevMs = Date.parse(nextInsights.updatedAt);
              const nextMs = Date.parse(incoming.updatedAt);
              if (!Number.isFinite(prevMs) || !Number.isFinite(nextMs) || nextMs >= prevMs)
                nextInsights = incoming;
            }
          }
          return {
            ...prev,
            meetingInsights: nextInsights,
            speakerTalkTime: Array.isArray(res?.talkTime) ? res.talkTime : [],
          };
        });
      }
    } catch {
      /* ignore */
    }
  }, [isEmployee, liveStore, session.chatToken, session.meeting.id, unmountedRef]);

  const initPlayerAndFetchSettings = useCallback(() => {
    const player = new AgentAudioPlayer((playing) => setIsAgentPlayingAudio(playing));
    audioPlayerRef.current = player;
    let active = true;
    api
      .getAiClientSettings()
      .then((s) => {
        if (!active) return;
        setClientAiSettings({
          wakeWords: s.wakeWords,
          serverSttAvailable: s.serverSttAvailable ?? s.serverSttEngine !== "none",
        });
        setPlushkinTtsEngine(s.ttsEngine);
        if (s.ttsVoice) setPlushkinTtsVoice(s.ttsVoice);
        setSttMode(s.clientSttDefault === "whisper_local" ? "server_vad" : s.clientSttDefault);
      })
      .catch(() => {});

    const reload = () => {
      api
        .getMeetingTranscript(session.chatToken, session.meeting.id)
        .then((res) => {
          if (!active) return;
          liveStore.updateWith((prev) => ({
            ...prev,
            transcriptSegments: res.segments,
            latestHeartbeat: res.latestHeartbeat ?? prev.latestHeartbeat,
            toolLogs: res.toolLogs,
          }));
        })
        .catch(() => {});
      if (isEmployee && isDrawerOpenRef.current) {
        api
          .getMeetingInsights(session.chatToken, session.meeting.id)
          .then((res) => {
            if (!active) return;
            liveStore.updateWith((prev) => ({
              ...prev,
              meetingInsights: res?.insights ?? prev.meetingInsights,
              speakerTalkTime: Array.isArray(res?.talkTime) ? res.talkTime : [],
            }));
          })
          .catch(() => {});
      }
    };
    reload();
    return {
      player,
      reload,
      cleanup: () => {
        active = false;
        if (toolProgressClearTimerRef.current !== null) {
          window.clearTimeout(toolProgressClearTimerRef.current);
          toolProgressClearTimerRef.current = null;
        }
        if (insightsRefreshTimerRef.current !== null) {
          window.clearTimeout(insightsRefreshTimerRef.current);
          insightsRefreshTimerRef.current = null;
        }
        player.stop();
        audioPlayerRef.current = null;
      },
    };
  }, [isEmployee, isDrawerOpenRef, liveStore, session.chatToken, session.meeting.id]);

  useEffect(() => {
    const syncLocalMic = () => {
      const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const track = pub?.track?.mediaStreamTrack ?? null;
      const enabled = Boolean(
        pub &&
          track &&
          !pub.isMuted &&
          track.readyState === "live" &&
          room.localParticipant.isMicrophoneEnabled,
      );
      setLocalMicActive(enabled);
      setLocalMicMediaTrack(enabled ? track : null);
    };
    syncLocalMic();
    const events = [
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.Connected,
      RoomEvent.Reconnected,
    ];
    for (const e of events) room.on(e, syncLocalMic);
    return () => {
      for (const e of events) room.off(e, syncLocalMic);
    };
  }, [room]);

  const isPlushkinActiveVoice =
    activeBreakoutRoomId === null && activeAgent?.mode === "active_voice";
  useEffect(() => {
    if (!isPlushkinActiveVoice) return;
    let lastSentKey = "";
    let lastSentIdentities: string[] = [];
    let bargeInPollTimer: number | null = null;
    const tracker = new FloorBargeInTracker();
    const clearPoll = () => {
      if (bargeInPollTimer !== null) {
        window.clearTimeout(bargeInPollTimer);
        bargeInPollTimer = null;
      }
    };
    const readSamples = (speakers?: Participant[]): FloorSpeakerSample[] => {
      const localId = room.localParticipant.identity;
      const localMic = room.localParticipant.isMicrophoneEnabled;
      return (speakers ?? room.activeSpeakers ?? [])
        .filter((p) => !p.identity.startsWith("agent:") && (localMic || p.identity !== localId))
        .map((p) => ({
          identity: p.identity,
          audioLevel: typeof p.audioLevel === "number" ? p.audioLevel : undefined,
        }));
    };
    const sendFloor = (samples: FloorSpeakerSample[], force = false) => {
      const playback = audioPlayerRef.current?.getPlaybackState() ?? {
        isPlaying: false,
        priority: null,
        startedAtMs: 0,
      };
      const evalRes = tracker.evaluate(samples, playback, Date.now());
      if (evalRes.shouldBargeIn) {
        clearPoll();
        audioPlayerRef.current?.stop();
      } else if (
        playback.isPlaying &&
        evalRes.eligibleSpeakers.length > 0 &&
        bargeInPollTimer === null
      ) {
        bargeInPollTimer = window.setTimeout(() => {
          bargeInPollTimer = null;
          sendFloor(readSamples(), false);
        }, 200);
      } else if (!playback.isPlaying) clearPoll();
      const sorted = samples.map((s) => s.identity).sort();
      const key = `${sorted.join(",")}|${evalRes.shouldBargeIn ? "1" : "0"}`;
      if (!force && key === lastSentKey && !evalRes.shouldBargeIn) return;
      lastSentKey = key;
      lastSentIdentities = sorted;
      void api
        .updateAgentFloor(session.chatToken, session.meeting.id, {
          speakingIdentities: sorted,
          bargeIn: evalRes.shouldBargeIn,
        })
        .catch(() => {});
    };
    const onSpeakers = (speakers: Participant[]) => sendFloor(readSamples(speakers));
    const onLocalMute = () => {
      if (lastSentIdentities.includes(room.localParticipant.identity)) sendFloor(readSamples());
    };
    const floorHeartbeat = window.setInterval(() => {
      const cur = readSamples();
      if (cur.length > 0 || lastSentIdentities.length > 0) sendFloor(cur, cur.length > 0);
    }, 1800);
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    room.on(RoomEvent.TrackMuted, onLocalMute);
    room.on(RoomEvent.LocalTrackUnpublished, onLocalMute);
    return () => {
      clearPoll();
      window.clearInterval(floorHeartbeat);
      room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers);
      room.off(RoomEvent.TrackMuted, onLocalMute);
      room.off(RoomEvent.LocalTrackUnpublished, onLocalMute);
      if (lastSentIdentities.length > 0)
        void api
          .updateAgentFloor(session.chatToken, session.meeting.id, {
            speakingIdentities: [],
            bargeIn: false,
          })
          .catch(() => {});
    };
  }, [isPlushkinActiveVoice, room, session.chatToken, session.meeting.id]);

  const activeAgentSessionId = activeAgent?.sessionId ?? null;
  useEffect(() => {
    if (
      !isPlushkinActiveVoice ||
      !activeAgentSessionId ||
      sttMode === "off" ||
      !localMicActive ||
      !localMicMediaTrack
    ) {
      sttControllerRef.current?.stop();
      sttControllerRef.current = null;
      liveStore.update({ interimCaption: "", interimWakeDetected: false });
      return;
    }
    const ctrl = new ClientLocalSttController({
      onInterim: (text, wakeDetected) => {
        if (audioPlayerRef.current?.getIsPlaying()) {
          if (!wakeDetected) return;
          audioPlayerRef.current.stop();
        }
        liveStore.update({ interimCaption: text, interimWakeDetected: wakeDetected });
      },
      shouldSuppressCapture: () => Boolean(audioPlayerRef.current?.getIsPlaying()),
      onAudioChunk: async (chunk) => {
        const res = await api.submitTranscriptAudioChunk(session.chatToken, session.meeting.id, {
          ...chunk,
          source: "server_stt",
        });
        return {
          text: res.utterance?.text ?? null,
          engine: res.engine,
          model: res.model,
          latencyMs: res.latencyMs,
          ignored: res.ignored,
        };
      },
      onFinal: (u) => {
        if (detectWakeWord(u.text, clientAiSettingsRef.current.wakeWords).matched)
          audioPlayerRef.current?.stop();
        else if (
          audioPlayerRef.current?.isLikelyOwnEcho(u.text) ||
          audioPlayerRef.current?.getIsPlaying()
        )
          return;
        void api
          .submitTranscriptUtterance(session.chatToken, session.meeting.id, {
            text: u.text,
            isFinal: true,
            source: u.source,
            language: "ru",
            confidence: u.confidence,
            startedAt: u.startedAt,
            endedAt: u.endedAt,
          })
          .catch(() => {});
      },
      onStatusChange: (sttStatus) => liveStore.update({ sttStatus }),
    });
    ctrl.setWakeWords(clientAiSettings.wakeWords);
    ctrl.setServerSttAvailable(clientAiSettings.serverSttAvailable);
    sttControllerRef.current = ctrl;
    void ctrl.start(sttMode, localMicMediaTrack);
    return () => {
      ctrl.stop();
      if (sttControllerRef.current === ctrl) sttControllerRef.current = null;
    };
  }, [
    activeAgentSessionId,
    clientAiSettings.serverSttAvailable,
    clientAiSettings.wakeWords,
    isPlushkinActiveVoice,
    liveStore,
    localMicActive,
    localMicMediaTrack,
    session.chatToken,
    session.meeting.id,
    sttMode,
  ]);

  const runAgentOp = useCallback(
    async (fn: (tok: string) => Promise<void>, fallbackErr: string) => {
      if (!userToken || agentBusy) return;
      setAgentBusy(true);
      setActionError(null);
      setAgentError(null);
      try {
        await fn(userToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : fallbackErr;
        setActionError(msg);
        setAgentError(msg);
      } finally {
        setAgentBusy(false);
      }
    },
    [agentBusy, setActionError, userToken],
  );

  const inviteAgentWithMode = useCallback(
    (mode: AgentMode, explicitAgentId?: string) =>
      runAgentOp(async (tok) => {
        let avail = agents;
        if (avail.length === 0) {
          avail = (await api.listAgents(tok)).agents;
          setAgents(avail);
          setAgentsLoaded(true);
        }
        const target =
          (explicitAgentId ? avail.find((a) => a.id === explicitAgentId) : null) ??
          avail.find((a) => a.slug === "plushkin") ??
          avail[0];
        if (!target) throw new Error("Нет зарегистрированных ИИ-агентов (запустите apps/ai-agent)");
        const res = await api.inviteAgent(tok, session.meeting.id, target.id, mode);
        setActiveAgent({
          sessionId: res.session.id,
          agentId: target.id,
          displayName: target.displayName,
          mode,
          status: "requested",
        });
        pushToast({
          message: `«${target.displayName}» подключен (${mode === "active_voice" ? "Активный" : "Постобработка"})`,
          tone: "success",
          icon: "ai",
        });
      }, "Ошибка подключения ИИ-агента"),
    [agents, pushToast, runAgentOp, session.meeting.id],
  );

  const switchAgentMode = useCallback(
    (mode: AgentMode) => {
      if (!activeAgent || activeAgent.mode === mode) return Promise.resolve();
      return runAgentOp(async (tok) => {
        await api.switchAgentMode(tok, session.meeting.id, mode);
        setActiveAgent((p) => (p ? { ...p, mode } : p));
        pushToast({
          message: `Режим Плюшкина: ${mode === "active_voice" ? "Активный" : "Постобработка"}`,
          tone: "info",
          icon: "ai",
        });
      }, "Ошибка переключения режима агента");
    },
    [activeAgent, pushToast, runAgentOp, session.meeting.id],
  );

  const disconnectAgent = useCallback(() => {
    if (!activeAgent) return Promise.resolve();
    return runAgentOp(async (tok) => {
      await api.disconnectAgent(tok, session.meeting.id, activeAgent.sessionId);
      setActiveAgent(null);
      audioPlayerRef.current?.stop();
      pushToast({ message: "ИИ-агент отключен", tone: "info", icon: "ai" });
    }, "Ошибка отключения ИИ-агента");
  }, [activeAgent, pushToast, runAgentOp, session.meeting.id]);

  const socketHandlers = {
    onAgentStatus: ((ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      if (ev.status === "disconnected" || ev.status === "error") {
        setActiveAgent(null);
        liveStore.update({ toolProgress: null });
        if (toolProgressClearTimerRef.current !== null) {
          window.clearTimeout(toolProgressClearTimerRef.current);
          toolProgressClearTimerRef.current = null;
        }
        audioPlayerRef.current?.stop();
      } else {
        setActiveAgent({
          sessionId: ev.sessionId,
          agentId: ev.agentId,
          displayName: ev.displayName,
          mode: ev.mode,
          status: ev.status,
          detail: ev.detail ?? null,
        });
        if (ev.status === "listening") audioPlayerRef.current?.finishLivekitPlayback();
      }
    }) as ServerToClientEvents["meeting:agent_status"],
    onTranscriptSegment: ((seg) => {
      if (seg.meetingId !== session.meeting.id) return;
      liveStore.updateWith((prev) => {
        if (prev.transcriptSegments.some((x) => x.id === seg.id)) return null;
        return { ...prev, transcriptSegments: [...prev.transcriptSegments.slice(-199), seg] };
      });
      if (!isDrawerOpenRef.current) return;
      if (insightsRefreshTimerRef.current !== null)
        window.clearTimeout(insightsRefreshTimerRef.current);
      insightsRefreshTimerRef.current = window.setTimeout(() => {
        insightsRefreshTimerRef.current = null;
        void refreshInsights();
      }, 1500);
    }) as ServerToClientEvents["meeting:transcript_segment"],
    onAgentSpeech: ((speech: AgentSpeechEventDTO) => {
      if (speech.meetingId !== session.meeting.id || activeBreakoutRoomIdRef.current !== null)
        return;
      audioPlayerRef.current?.play(speech);
      pushToast({
        message: `${speech.agentName}: ${speech.text.slice(0, 90)}${speech.text.length > 90 ? "…" : ""}`,
        tone: "info",
        icon: "ai",
      });
    }) as ServerToClientEvents["meeting:agent_speech"],
    onAgentSpeechCancel: ((ev) => {
      if (ev.meetingId === session.meeting.id) audioPlayerRef.current?.stop();
    }) as ServerToClientEvents["meeting:agent_speech_cancel"],
    onAgentHeartbeat: ((hb) => {
      if (hb.meetingId === session.meeting.id) liveStore.update({ latestHeartbeat: hb });
    }) as ServerToClientEvents["meeting:agent_heartbeat"],
    onAgentToolLog: ((log) => {
      if (log.meetingId !== session.meeting.id) return;
      liveStore.updateWith((prev) => ({
        ...prev,
        toolLogs: [log, ...prev.toolLogs.filter((l) => l.id !== log.id)].slice(0, 50),
      }));
      pushToast({
        message: `Плюшкин (${log.provider.toUpperCase()}): ${log.summary.slice(0, 80)}`,
        tone: log.status === "ok" ? "success" : "warning",
        icon: "ai",
      });
    }) as ServerToClientEvents["meeting:agent_tool_log"],
    onAgentToolProgress: ((ev) => {
      if (ev.callSessionId !== session.meeting.id) return;
      if (toolProgressClearTimerRef.current !== null) {
        window.clearTimeout(toolProgressClearTimerRef.current);
        toolProgressClearTimerRef.current = null;
      }
      liveStore.update({ toolProgress: ev });
      if (ev.status !== "running")
        toolProgressClearTimerRef.current = window.setTimeout(() => {
          toolProgressClearTimerRef.current = null;
          liveStore.updateWith((prev) =>
            prev.toolProgress === ev ? { ...prev, toolProgress: null } : null,
          );
        }, 4_000);
    }) as ServerToClientEvents["meeting:agent_tool_progress"],
    onAgentInsights: ((ev) => {
      if (ev.meetingId === session.meeting.id) mergeInsightsIfNewer(ev.insights);
    }) as ServerToClientEvents["meeting:agent_insights"],
  };

  return {
    agents,
    agentsLoaded,
    activeAgent,
    setActiveAgent,
    agentBusy,
    agentError,
    setAgentError,
    agentVoiceMuted,
    setAgentVoiceMuted,
    isAgentPlayingAudio,
    sttMode,
    setSttMode,
    liveStore,
    plushkinTtsEngine,
    plushkinTtsVoice,
    plushkinVoiceChanging,
    audioPlayerRef,
    initPlayerAndFetchSettings,
    mergeInsightsIfNewer,
    refreshInsights,
    inviteAgentWithMode,
    switchAgentMode,
    disconnectAgent,
    stopAgentSpeech: useCallback(() => {
      audioPlayerRef.current?.stop();
      void api.stopAgentSpeech(session.chatToken, session.meeting.id).catch(() => {});
    }, [session.chatToken, session.meeting.id]),
    sendManualUtterance: useCallback(
      async (text: string, forceDirect: boolean) => {
        await api.submitTranscriptUtterance(session.chatToken, session.meeting.id, {
          text,
          isFinal: true,
          source: "manual",
          language: "ru",
          forceDirect,
        });
      },
      [session.chatToken, session.meeting.id],
    ),
    toggleAiAgent: useCallback(
      () => (activeAgent ? disconnectAgent() : inviteAgentWithMode("active_voice")),
      [activeAgent, disconnectAgent, inviteAgentWithMode],
    ),
    handleChangePlushkinVoice: useCallback(
      async (engine: TtsEngine, voice: string) => {
        if (!userToken || userRole !== "admin") return;
        setPlushkinVoiceChanging(true);
        try {
          const res = await api.updateAdminAiConfig(userToken, {
            ttsEngine: engine,
            ttsVoice: voice,
          });
          setPlushkinTtsEngine(res.config.ttsEngine);
          setPlushkinTtsVoice(res.config.ttsVoice);
          pushToast({
            message: `Голос Плюшкина обновлён: ${findTtsVoicePreset(res.config.ttsVoice)?.shortLabel || res.config.ttsVoice}`,
            tone: "info",
            icon: "join",
          });
        } catch (err) {
          setActionError(err instanceof Error ? err.message : "Не удалось сменить голос Плюшкина");
        } finally {
          setPlushkinVoiceChanging(false);
        }
      },
      [pushToast, setActionError, userRole, userToken],
    ),
    socketHandlers,
  };
}
