import "@livekit/components-styles";
import {
  RoomAudioRenderer,
  RoomContext,
  TrackRefContext,
  type TrackReference,
  VideoTrack,
} from "@livekit/components-react";
import EgressHelper from "@livekit/egress-sdk";
import type { RecordingLayout } from "@lsm/shared/client";
import {
  ConnectionState,
  type Participant,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import { Bot, Mic, MicOff, Monitor, Users } from "lucide-react";
import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from "react";
import {
  computeEgressScene,
  type EgressParticipantView,
  type EgressScreenShareView,
  isHiddenRecorderParticipant,
  normalizeEgressLayout,
} from "../lib/egressLayout";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { computeVideoGridLayout } from "../lib/videoGridLayout";

const CONTROL_DATA_TOPIC = "lsm.room.control";
type TileSize =
  | "hero"
  | "grid-lg"
  | "grid-md"
  | "grid-sm"
  | "sidebar"
  | "sidebar-spotlight"
  | "strip";
interface DemoMediaMock {
  cameraKind?: "gradient-portrait" | "gradient-warm" | "gradient-cool";
  screenTitle?: string;
}

const TILE_DIMS: Record<TileSize, { avatar: string; halo: string; bot: string }> = {
  hero: { avatar: "h-32 w-32 text-4xl", halo: "h-36 w-36", bot: "h-14 w-14" },
  "grid-lg": { avatar: "h-24 w-24 text-3xl", halo: "h-28 w-28", bot: "h-10 w-10" },
  "grid-md": { avatar: "h-20 w-20 text-2xl", halo: "h-24 w-24", bot: "h-8 w-8" },
  "sidebar-spotlight": { avatar: "h-16 w-16 text-xl", halo: "h-20 w-20", bot: "h-7 w-7" },
  "grid-sm": { avatar: "h-14 w-14 text-lg", halo: "h-[68px] w-[68px]", bot: "h-5 w-5" },
  sidebar: { avatar: "h-12 w-12 text-base", halo: "h-14 w-14", bot: "h-5 w-5" },
  strip: { avatar: "h-12 w-12 text-base", halo: "h-14 w-14", bot: "h-5 w-5" },
};

function parseParticipantMetadata(metadata?: string) {
  if (!metadata) return { isExternal: false, isAiAgent: false, avatarUrl: null as string | null };
  try {
    const p = JSON.parse(metadata) as {
      isExternal?: unknown;
      isAiAgent?: unknown;
      avatarUrl?: unknown;
    };
    return {
      isExternal: Boolean(p.isExternal),
      isAiAgent: Boolean(p.isAiAgent),
      avatarUrl: typeof p.avatarUrl === "string" && p.avatarUrl.trim() ? p.avatarUrl.trim() : null,
    };
  } catch {
    return { isExternal: false, isAiAgent: false, avatarUrl: null };
  }
}

function formatRecordingClock(totalSeconds: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const hrs = Math.floor(totalSeconds / 3600);
  const clock = `${pad(Math.floor((totalSeconds % 3600) / 60))}:${pad(totalSeconds % 60)}`;
  return hrs > 0 ? `${pad(hrs)}:${clock}` : clock;
}

function EqualizerBars({ size = "sm" }: { size?: "xs" | "sm" }) {
  return (
    <span
      className={`inline-flex items-end gap-[2px] ${size === "xs" ? "h-2.5" : "h-3"} shrink-0`}
      aria-hidden="true"
    >
      <span className="lsm-eq-bar h-full w-[2.5px] rounded-full bg-emerald-400" />
      <span className="lsm-eq-bar lsm-eq-bar-2 h-full w-[2.5px] rounded-full bg-emerald-400" />
      <span className="lsm-eq-bar lsm-eq-bar-3 h-full w-[2.5px] rounded-full bg-emerald-400" />
    </span>
  );
}

const EgressParticipantTile = memo(function EgressParticipantTile({
  participant,
  cameraTrackRef,
  demoMock,
  size = "grid-md",
  spotlightBadge = false,
  style,
  className = "",
}: {
  participant: EgressParticipantView;
  cameraTrackRef?: TrackReference | null;
  demoMock?: DemoMediaMock;
  size?: TileSize;
  spotlightBadge?: boolean;
  style?: CSSProperties;
  className?: string;
}) {
  const isSpeaking = participant.isSpeaking;
  const hasRealVideo = Boolean(
    cameraTrackRef?.publication?.track && !cameraTrackRef.publication.isMuted,
  );
  const trackSid = cameraTrackRef?.publication?.trackSid ?? null;
  const videoKey = `${trackSid ?? ""}:${hasRealVideo ? "1" : "0"}`;
  const [videoReady, setVideoReady] = useState(false);
  const prevVideoKeyRef = useRef(videoKey);
  useEffect(() => {
    if (prevVideoKeyRef.current !== videoKey) {
      prevVideoKeyRef.current = videoKey;
      setVideoReady(false);
    }
  }, [videoKey]);

  const dims = cameraTrackRef?.publication?.dimensions;
  const isPortrait = Boolean(dims && dims.width > 0 && dims.height > dims.width);
  const compact = size === "sidebar" || size === "strip" || size === "grid-sm";
  const sz = TILE_DIMS[size];
  const demoBg =
    demoMock?.cameraKind === "gradient-warm"
      ? "from-amber-900/80 via-slate-800 to-rose-950/90"
      : demoMock?.cameraKind === "gradient-cool"
        ? "from-sky-900/80 via-slate-800 to-indigo-950/90"
        : "from-emerald-900/75 via-slate-800 to-cyan-950/90";
  const onVideoReady = (el: HTMLVideoElement) => {
    if (el.videoWidth > 0) setVideoReady(true);
  };

  return (
    <div
      data-testid="egress-participant-tile"
      data-participant-identity={participant.identity}
      data-speaking={isSpeaking ? "true" : "false"}
      data-has-camera={participant.hasCamera ? "true" : "false"}
      style={style}
      className={`relative min-h-0 min-w-0 overflow-hidden rounded-xl bg-surface transition-shadow duration-200 ${isSpeaking ? "shadow-[0_0_20px_rgba(52,211,153,0.22)]" : ""} ${className}`}
    >
      {demoMock?.cameraKind ? (
        <div
          className={`relative flex h-full w-full items-center justify-center bg-gradient-to-br ${demoBg}`}
        >
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(255,255,255,0.12),transparent_62%)]" />
          <div
            className={`relative flex items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-2xl ring-2 ring-white/20 select-none ${getAvatarGradient(participant.identity || participant.name)} ${sz.avatar}`}
          >
            {getInitials(participant.name)}
          </div>
        </div>
      ) : (
        <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-b from-[#232730] to-[#1A1D24]">
          {isSpeaking && (
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(52,211,153,0.16),transparent_65%)]" />
          )}
          <div className="relative flex items-center justify-center">
            {isSpeaking && (
              <span
                aria-hidden="true"
                className={`animate-lsm-speak-halo pointer-events-none absolute rounded-full border-2 border-emerald-400/75 ${sz.halo}`}
              />
            )}
            {participant.avatarUrl ? (
              <img
                src={participant.avatarUrl}
                alt={participant.name}
                className={`relative rounded-full object-cover shadow-xl ring-2 ${isSpeaking ? "ring-emerald-400/80" : "ring-white/12"} ${sz.avatar}`}
              />
            ) : (
              <div
                className={`relative flex items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-xl ring-2 select-none ${isSpeaking ? "ring-emerald-400/80" : "ring-white/12"} ${getAvatarGradient(participant.identity || participant.name)} ${sz.avatar}`}
              >
                {participant.isAiAgent ? <Bot className={sz.bot} /> : getInitials(participant.name)}
              </div>
            )}
          </div>
        </div>
      )}
      {hasRealVideo && cameraTrackRef && (
        <TrackRefContext.Provider value={cameraTrackRef}>
          <VideoTrack
            trackRef={cameraTrackRef}
            onLoadedData={(e) => onVideoReady(e.currentTarget)}
            onPlaying={(e) => onVideoReady(e.currentTarget)}
            onResize={(e) => onVideoReady(e.currentTarget)}
            className={`absolute inset-0 h-full w-full transition-opacity duration-200 ${videoReady ? "opacity-100" : "opacity-0"} ${isPortrait ? "object-contain bg-surface-subtle" : "object-cover object-center"}`}
          />
        </TrackRefContext.Provider>
      )}
      {((hasRealVideo && videoReady) || demoMock?.cameraKind) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
      )}
      {spotlightBadge && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-full bg-canvas/82 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300 border border-emerald-400/35 backdrop-blur-md">
          {isSpeaking ? (
            <EqualizerBars size="xs" />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
          <span>{isSpeaking ? "Говорит" : "Докладчик"}</span>
        </div>
      )}
      {participant.isHandRaised && (
        <span
          data-testid="egress-raised-hand"
          className="pointer-events-none absolute right-3 top-3 z-20 inline-flex items-center rounded-full border border-amber-400/50 bg-amber-500/95 px-2 py-0.5 text-xs font-semibold text-zinc-950 shadow-lg"
        >
          ✋
        </span>
      )}
      {participant.recentReaction && (
        <span className="pointer-events-none absolute left-3 top-3 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-canvas/85 text-base shadow-lg backdrop-blur-md">
          {participant.recentReaction}
        </span>
      )}
      <div
        className={`pointer-events-none absolute z-20 inline-flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-lg bg-canvas/84 text-white border border-white/[0.1] backdrop-blur-md ${compact ? "bottom-2.5 left-2.5 px-2 py-1 text-[11px]" : "bottom-3 left-3 px-2.5 py-1.5 text-xs"}`}
      >
        {isSpeaking ? (
          <EqualizerBars size="xs" />
        ) : participant.isMicEnabled ? (
          <Mic className="h-3.5 w-3.5 shrink-0 text-zinc-200" />
        ) : (
          <MicOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
        )}
        <span className="truncate font-medium leading-none">{participant.name}</span>
        {participant.isAiAgent && (
          <span className="shrink-0 rounded bg-violet-500/85 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white">
            ИИ
          </span>
        )}
        {participant.isExternal && !participant.isAiAgent && (
          <span className="shrink-0 rounded bg-amber-500/85 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-zinc-950">
            Гость
          </span>
        )}
      </div>
      <div
        data-testid={isSpeaking ? "egress-speaking-frame" : "egress-idle-frame"}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-30 rounded-[inherit] transition-all duration-200 ${isSpeaking ? "border-[2.5px] border-emerald-400 shadow-[inset_0_0_24px_rgba(52,211,153,0.2)]" : "border border-white/[0.09]"}`}
      />
    </div>
  );
});

const mkDemoParticipant = (
  now: number,
  p: Partial<EgressParticipantView> & { identity: string; name: string },
): EgressParticipantView => ({
  isSpeaking: false,
  audioLevel: 0,
  isMicEnabled: true,
  hasCamera: false,
  isAiAgent: false,
  isExternal: false,
  avatarUrl: null,
  joinedAt: now - 30_000,
  lastSpokeAt: 0,
  isHandRaised: false,
  recentReaction: null,
  ...p,
});

function buildDemoScenario(scenario: string): {
  participants: EgressParticipantView[];
  activeScreenShare: EgressScreenShareView | null;
  cameraMocks: Record<string, DemoMediaMock>;
} {
  if (scenario === "waiting") return { participants: [], activeScreenShare: null, cameraMocks: {} };
  const now = Date.now();
  const base: EgressParticipantView[] = [
    mkDemoParticipant(now, {
      identity: "user:alex",
      name: "Алексей Смирнов",
      isSpeaking: true,
      audioLevel: 0.86,
      joinedAt: now - 50_000,
      lastSpokeAt: now,
    }),
    mkDemoParticipant(now, {
      identity: "user:maria",
      name: "Мария Ковалёва",
      joinedAt: now - 45_000,
      lastSpokeAt: now - 8_000,
      isHandRaised: true,
    }),
    mkDemoParticipant(now, {
      identity: "user:dmitry",
      name: "Дмитрий Орлов",
      isMicEnabled: false,
      joinedAt: now - 40_000,
      lastSpokeAt: now - 15_000,
    }),
    mkDemoParticipant(now, {
      identity: "agent:plushkin",
      name: "Плюшкин",
      isAiAgent: true,
      joinedAt: now - 35_000,
    }),
  ];
  if (scenario === "screen_share" || scenario === "speaker_screen") {
    return {
      participants: [
        { ...base[0]!, hasCamera: true },
        { ...base[1]!, hasCamera: true },
        { ...base[2]!, hasCamera: true },
        base[3]!,
        mkDemoParticipant(now, {
          identity: "guest:elena",
          name: "Елена Волкова",
          isMicEnabled: false,
          isExternal: true,
          joinedAt: now - 25_000,
        }),
        mkDemoParticipant(now, {
          identity: "user:igor",
          name: "Игорь Петров",
          joinedAt: now - 20_000,
        }),
      ],
      activeScreenShare: {
        participantIdentity: "user:maria",
        participantName: "Мария Ковалёва",
        trackSid: "demo-screen-1",
        publishedAt: now - 5_000,
      },
      cameraMocks: {
        "user:alex": { cameraKind: "gradient-cool" },
        "user:maria": { cameraKind: "gradient-warm" },
        "user:dmitry": { cameraKind: "gradient-portrait" },
      },
    };
  }
  if (scenario === "large_grid") {
    const extras = [
      "Елена Волкова",
      "Игорь Петров",
      "Ольга Соколова",
      "Сергей Морозов",
      "Анна Лебедева",
      "Павел Новиков",
      "Наталья Кузнецова",
      "Виктор Попов",
      "Татьяна Васильева",
      "Максим Павлов",
      "Юлия Семёнова",
      "Артём Голубев",
      "Ксения Виноградова",
      "Андрей Богданов",
    ];
    return {
      participants: [
        ...base,
        ...extras.map((name, idx) =>
          mkDemoParticipant(now, {
            identity: `user:extra-${idx}`,
            name,
            isSpeaking: idx === 13,
            audioLevel: idx === 13 ? 0.72 : 0,
            isMicEnabled: idx % 3 !== 0,
            hasCamera: idx < 3,
            isExternal: idx === 0,
            joinedAt: now - (30 - idx) * 1000,
            lastSpokeAt: idx === 13 ? now : 0,
          }),
        ),
      ],
      activeScreenShare: null,
      cameraMocks: {
        "user:extra-0": { cameraKind: "gradient-cool" },
        "user:extra-1": { cameraKind: "gradient-warm" },
        "user:extra-2": { cameraKind: "gradient-portrait" },
      },
    };
  }
  return { participants: base, activeScreenShare: null, cameraMocks: {} };
}

const DEMO_SLIDE_CARDS = [
  {
    tag: "01 • Запись встреч",
    tone: "text-emerald-400",
    title: "Zoom-style Side-by-Side",
    text: "Экран занимает 80% кадра без перекрытия текста и кода. Справа — говорящий и камеры участников.",
  },
  {
    tag: "02 • Без камер",
    tone: "text-sky-400",
    title: "Карточки участников",
    text: "Никакого чёрного экрана: отображаются плитки всех участников, аватары, микрофоны и индикатор речи.",
  },
  {
    tag: "03 • ИИ-агент Плюшкин",
    tone: "text-violet-400",
    title: "Транскрибация + Инсайты",
    text: "Серверная обработка записи, резюме, решения, задачи в Jira и аналитика времени речи спикеров.",
  },
];

function DemoScreenSlide({ presenterName }: { presenterName: string }) {
  return (
    <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#0F172A] via-[#131C2E] to-[#0B1120] p-8 text-slate-100 select-none">
      <div className="flex items-center justify-between border-b border-white/10 pb-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-widest text-sky-400">
            LSM.Comms • Архитектура Q4
          </div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-white">
            План релиза коммуникационной платформы v2.4
          </div>
        </div>
        <span className="rounded-lg bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-300 ring-1 ring-sky-400/30">
          Демонстрация: {presenterName}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-5 my-6 flex-1">
        {DEMO_SLIDE_CARDS.map((c) => (
          <div
            key={c.tag}
            className="rounded-xl border border-white/10 bg-white/[0.04] p-5 flex flex-col justify-between"
          >
            <div className={`text-xs font-semibold uppercase tracking-wider ${c.tone}`}>
              {c.tag}
            </div>
            <div className="my-3 text-base font-semibold text-white">{c.title}</div>
            <div className="text-xs leading-relaxed text-slate-300">{c.text}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Слайд 4 из 12 • 16:9 Full-Readability Stage</span>
        <span className="font-mono text-sky-300">0% перекрытия контента</span>
      </div>
    </div>
  );
}

function EgressStudioCanvas({
  layout,
  participants,
  activeScreenShare,
  cameraTrackMap,
  screenShareTrackRef,
  demoCameraMocks,
  isDemoMode = false,
  elapsedSec,
}: {
  layout: RecordingLayout;
  participants: EgressParticipantView[];
  activeScreenShare: EgressScreenShareView | null;
  cameraTrackMap: Map<string, TrackReference>;
  screenShareTrackRef: TrackReference | null;
  demoCameraMocks?: Record<string, DemoMediaMock>;
  isDemoMode?: boolean;
  elapsedSec: number;
}) {
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const [gridContainerSize, setGridContainerSize] = useState({ width: 1240, height: 640 });
  const primarySpeakerRef = useRef<string | null>(null);

  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const scene = useMemo(() => {
    const next = computeEgressScene({
      layout,
      participants,
      activeScreenShare,
      primarySpeakerIdentity: primarySpeakerRef.current,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    });
    primarySpeakerRef.current = next.primarySpeaker?.identity ?? null;
    return next;
  }, [layout, participants, activeScreenShare, viewport.width, viewport.height]);

  useEffect(() => {
    if (scene.sceneKind !== "gallery") return;
    const el = gridContainerRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setGridContainerSize({ width: r.width, height: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scene.sceneKind]);

  const galleryGap = viewport.height >= 900 ? 14 : 12;
  const galleryGeometry = useMemo(
    () =>
      scene.sceneKind === "gallery"
        ? computeVideoGridLayout(
            Math.max(1, gridContainerSize.width - 4),
            Math.max(1, gridContainerSize.height - 4),
            scene.gridTiles.length,
            galleryGap,
          )
        : null,
    [scene.sceneKind, scene.gridTiles.length, gridContainerSize, galleryGap],
  );
  const galleryTileSize: TileSize =
    scene.gridTiles.length <= 1
      ? "hero"
      : scene.gridTiles.length <= 4
        ? "grid-lg"
        : scene.gridTiles.length <= 9
          ? "grid-md"
          : "grid-sm";

  const speakingBanner =
    scene.activeSpeakers.length === 0
      ? null
      : scene.activeSpeakers.length === 1
        ? `Говорит: ${scene.activeSpeakers[0]!.name}`
        : `Говорят: ${scene.activeSpeakers
            .slice(0, 2)
            .map((s) => s.name)
            .join(
              ", ",
            )}${scene.activeSpeakers.length > 2 ? ` +${scene.activeSpeakers.length - 2}` : ""}`;
  const layoutChip =
    scene.sceneKind === "screen-share"
      ? layout === "speaker"
        ? "Экран + докладчик"
        : "Экран + участники"
      : layout === "speaker"
        ? "Активный докладчик"
        : "Сетка участников";

  return (
    <div
      data-testid="egress-recorder-root"
      data-scene-kind={scene.sceneKind}
      data-layout={layout}
      className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-slate-100 select-none"
    >
      <header
        data-testid="egress-studio-header"
        style={{ height: scene.topBarHeightPx }}
        className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-surface-subtle px-3.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold tracking-wide text-slate-200">
            <span className="h-2 w-2 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)]" />
            <span>REC</span>
            <span className="font-mono text-slate-300 tabular-nums">
              {formatRecordingClock(elapsedSec)}
            </span>
          </div>
          {scene.screenShare && (
            <div
              data-testid="egress-screen-share-pill"
              className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-200 ring-1 ring-sky-400/30"
            >
              <Monitor className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="truncate">Экран: {scene.screenShare.participantName}</span>
            </div>
          )}
          {speakingBanner ? (
            <div
              data-testid="egress-active-speaker-pill"
              className="inline-flex min-w-0 items-center gap-2 rounded-md bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/35"
            >
              <EqualizerBars size="xs" />
              <span className="truncate">{speakingBanner}</span>
            </div>
          ) : (
            !scene.screenShare && (
              <span className="truncate text-xs font-medium text-slate-400">LSM.Comms</span>
            )
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-slate-300">
          {scene.sceneKind === "gallery" && scene.overflowCount > 0 && (
            <span
              data-testid="egress-overflow-badge"
              className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 ring-1 ring-amber-400/30"
            >
              +{scene.overflowCount} вне кадра
            </span>
          )}
          <span className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-300">
            {layoutChip}
          </span>
          <span
            data-testid="egress-participant-count"
            className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-200"
          >
            <Users className="h-3 w-3 text-slate-400" />
            {scene.totalParticipants}
          </span>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1 overflow-hidden p-3.5">
        {scene.sceneKind === "waiting" ? (
          <div
            data-testid="egress-waiting-slate"
            className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-gradient-to-b from-[#1A1D24] to-[#13161B] text-center"
          >
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-500/15 border border-sky-400/30">
              <Users className="h-8 w-8 text-sky-400" />
            </div>
            <div className="text-lg font-semibold text-white">LSM.Comms • Запись встречи</div>
            <div className="mt-1 text-sm text-slate-400">Ожидание подключения участников…</div>
          </div>
        ) : scene.sceneKind === "screen-share" && scene.screenShare ? (
          <div data-testid="egress-screen-share-layout" className="flex min-h-0 flex-1 gap-3">
            <div
              data-testid="egress-screen-stage"
              className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-canvas border border-white/[0.1]"
            >
              {screenShareTrackRef ? (
                <TrackRefContext.Provider value={screenShareTrackRef}>
                  <VideoTrack
                    trackRef={screenShareTrackRef}
                    className="h-full w-full object-contain"
                  />
                </TrackRefContext.Provider>
              ) : isDemoMode ? (
                <DemoScreenSlide presenterName={scene.screenShare.participantName} />
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-400">
                  <Monitor className="h-10 w-10 text-sky-400" />
                  <span className="text-sm">
                    Подключение экрана ({scene.screenShare.participantName})…
                  </span>
                </div>
              )}
            </div>
            <aside
              data-testid="egress-screen-sidebar"
              style={{ width: scene.sidebarWidthPx }}
              className="flex min-h-0 shrink-0 flex-col gap-2.5"
            >
              {scene.sidebarSpotlight && (
                <EgressParticipantTile
                  participant={scene.sidebarSpotlight}
                  cameraTrackRef={cameraTrackMap.get(scene.sidebarSpotlight.identity) ?? null}
                  demoMock={demoCameraMocks?.[scene.sidebarSpotlight.identity]}
                  size="sidebar-spotlight"
                  spotlightBadge
                  className={
                    scene.sidebarTiles.length === 0 ? "flex-1" : "aspect-[4/3] w-full shrink-0"
                  }
                />
              )}
              <div className="flex min-h-0 flex-1 flex-col gap-2.5">
                {scene.sidebarTiles.map((p) => (
                  <EgressParticipantTile
                    key={p.identity}
                    participant={p}
                    cameraTrackRef={cameraTrackMap.get(p.identity) ?? null}
                    demoMock={demoCameraMocks?.[p.identity]}
                    size="sidebar"
                    className="min-h-0 flex-1 w-full"
                  />
                ))}
              </div>
              {scene.overflowCount > 0 && (
                <div
                  data-testid="egress-overflow-badge"
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-surface px-3 py-1.5 text-xs font-medium text-slate-300"
                >
                  <Users className="h-3.5 w-3.5 text-slate-400" />
                  <span>+{scene.overflowCount} участников</span>
                </div>
              )}
            </aside>
          </div>
        ) : scene.sceneKind === "speaker" && scene.mainTile ? (
          <div data-testid="egress-speaker-layout" className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex min-h-0 flex-1">
              <EgressParticipantTile
                participant={scene.mainTile}
                cameraTrackRef={cameraTrackMap.get(scene.mainTile.identity) ?? null}
                demoMock={demoCameraMocks?.[scene.mainTile.identity]}
                size="hero"
                spotlightBadge
                className="h-full w-full"
              />
            </div>
            {scene.stripTiles.length > 0 && (
              <div
                data-testid="egress-speaker-strip"
                style={{ height: viewport.height >= 900 ? 172 : 124 }}
                className="flex shrink-0 items-stretch justify-center gap-2.5"
              >
                {scene.stripTiles.map((p) => (
                  <EgressParticipantTile
                    key={p.identity}
                    participant={p}
                    cameraTrackRef={cameraTrackMap.get(p.identity) ?? null}
                    demoMock={demoCameraMocks?.[p.identity]}
                    size="strip"
                    className="h-full aspect-video shrink-0"
                  />
                ))}
                {scene.overflowCount > 0 && (
                  <div
                    data-testid="egress-overflow-badge"
                    className="flex aspect-video h-full shrink-0 flex-col items-center justify-center rounded-xl border border-white/[0.09] bg-surface text-slate-300"
                  >
                    <span className="text-lg font-semibold text-white">+{scene.overflowCount}</span>
                    <span className="text-[11px] text-slate-400">участников</span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            ref={gridContainerRef}
            data-testid="egress-gallery-layout"
            className="relative flex min-h-0 flex-1 items-center justify-center"
          >
            <div
              className="flex flex-wrap items-center justify-center content-center"
              style={{
                gap: galleryGap,
                maxWidth: galleryGeometry
                  ? galleryGeometry.cols * galleryGeometry.tileWidth +
                    (galleryGeometry.cols - 1) * galleryGap
                  : "100%",
              }}
            >
              {scene.gridTiles.map((p) => (
                <EgressParticipantTile
                  key={p.identity}
                  participant={p}
                  cameraTrackRef={cameraTrackMap.get(p.identity) ?? null}
                  demoMock={demoCameraMocks?.[p.identity]}
                  size={galleryTileSize}
                  style={
                    galleryGeometry
                      ? { width: galleryGeometry.tileWidth, height: galleryGeometry.tileHeight }
                      : undefined
                  }
                />
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function LiveEgressRecorder() {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const livekitUrl = useMemo(() => {
    try {
      return EgressHelper.getLiveKitURL();
    } catch {
      return query.get("url") ?? "";
    }
  }, [query]);
  const livekitToken = useMemo(() => {
    try {
      return EgressHelper.getAccessToken();
    } catch {
      return query.get("token") ?? "";
    }
  }, [query]);
  const [layout, setLayout] = useState<RecordingLayout>(() =>
    normalizeEgressLayout(EgressHelper.getLayout() || query.get("layout")),
  );
  const [room] = useState(() => new Room({ adaptiveStream: false, dynacast: false }));
  const [connected, setConnected] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const startedSignalRef = useRef(false);
  const joinedAtRef = useRef(new Map<string, number>());
  const lastSpokeAtRef = useRef(new Map<string, number>());
  const screenPublishedAtRef = useRef(new Map<string, number>());
  const raisedHandsRef = useRef(new Set<string>());
  const reactionsRef = useRef(new Map<string, string>());
  const reactionTimersRef = useRef(new Map<string, number>());
  const triggerStartOnce = useRef(() => {
    if (!startedSignalRef.current) {
      startedSignalRef.current = true;
      EgressHelper.startRecording();
    }
  });

  useEffect(() => {
    const startedAt = Date.now();
    const id = window.setInterval(
      () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      1000,
    );
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let disposed = false;
    const bump = () => {
      if (!disposed) setRevision((v) => v + 1);
    };
    EgressHelper.onLayoutChanged((nextLayout) => {
      if (!disposed) setLayout(normalizeEgressLayout(nextLayout));
    });

    const onConnected = (p: RemoteParticipant) => {
      if (!joinedAtRef.current.has(p.identity)) joinedAtRef.current.set(p.identity, Date.now());
      bump();
    };
    const onDisconnected = (p: RemoteParticipant) => {
      raisedHandsRef.current.delete(p.identity);
      reactionsRef.current.delete(p.identity);
      const t = reactionTimersRef.current.get(p.identity);
      if (t !== undefined) {
        window.clearTimeout(t);
        reactionTimersRef.current.delete(p.identity);
      }
      bump();
    };
    const onSpeakers = (speakers: Participant[]) => {
      const now = Date.now();
      for (const s of speakers) {
        lastSpokeAtRef.current.set(s.identity, now);
      }
      bump();
    };
    const recordScreen = (pub: RemoteTrackPublication, p: RemoteParticipant) => {
      if (pub.source === Track.Source.ScreenShare)
        screenPublishedAtRef.current.set(`${p.identity}:${pub.trackSid}`, Date.now());
      bump();
    };
    const onTrackPub = (pub: RemoteTrackPublication, p: RemoteParticipant) => recordScreen(pub, p);
    const onTrackSub = (_t: unknown, pub: RemoteTrackPublication, p: RemoteParticipant) =>
      recordScreen(pub, p);
    const onData = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _k?: unknown,
      topic?: string,
    ) => {
      if (topic !== CONTROL_DATA_TOPIC || !participant) return;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(payload)) as {
          type?: string;
          raised?: boolean;
          emoji?: string;
        };
        if (parsed.type === "hand") {
          if (parsed.raised) raisedHandsRef.current.add(participant.identity);
          else raisedHandsRef.current.delete(participant.identity);
          bump();
        } else if (parsed.type === "reaction" && typeof parsed.emoji === "string" && parsed.emoji) {
          reactionsRef.current.set(participant.identity, parsed.emoji);
          const prev = reactionTimersRef.current.get(participant.identity);
          if (prev !== undefined) window.clearTimeout(prev);
          reactionTimersRef.current.set(
            participant.identity,
            window.setTimeout(() => {
              reactionsRef.current.delete(participant.identity);
              reactionTimersRef.current.delete(participant.identity);
              bump();
            }, 3500),
          );
          bump();
        }
      } catch {
        /* ignore */
      }
    };

    const bumpEvents = [
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.ParticipantMetadataChanged,
      RoomEvent.ParticipantNameChanged,
      RoomEvent.ConnectionStateChanged,
    ];
    room.on(RoomEvent.ParticipantConnected, onConnected);
    room.on(RoomEvent.ParticipantDisconnected, onDisconnected);
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    room.on(RoomEvent.TrackPublished, onTrackPub);
    room.on(RoomEvent.TrackSubscribed, onTrackSub);
    room.on(RoomEvent.DataReceived, onData);
    for (const ev of bumpEvents) {
      room.on(ev, bump);
    }

    const fallbackTimer = window.setTimeout(() => {
      if (!disposed) triggerStartOnce.current();
    }, 3500);
    void (async () => {
      if (!livekitUrl || !livekitToken)
        return setConnectError("Missing LiveKit url or token query parameters");
      try {
        await room.connect(livekitUrl, livekitToken, { autoSubscribe: true });
        if (disposed) return;
        const now = Date.now();
        for (const p of room.remoteParticipants.values())
          if (!joinedAtRef.current.has(p.identity)) joinedAtRef.current.set(p.identity, now);
        EgressHelper.setRoom(room);
        void room.startAudio().catch(() => {});
        setConnected(true);
        bump();
        window.requestAnimationFrame(() =>
          window.setTimeout(() => {
            if (!disposed) triggerStartOnce.current();
          }, 180),
        );
      } catch (err) {
        if (!disposed) setConnectError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      disposed = true;
      window.clearTimeout(fallbackTimer);
      for (const tid of reactionTimersRef.current.values()) {
        window.clearTimeout(tid);
      }
      reactionTimersRef.current.clear();
      room.off(RoomEvent.ParticipantConnected, onConnected);
      room.off(RoomEvent.ParticipantDisconnected, onDisconnected);
      room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers);
      room.off(RoomEvent.TrackPublished, onTrackPub);
      room.off(RoomEvent.TrackSubscribed, onTrackSub);
      room.off(RoomEvent.DataReceived, onData);
      for (const ev of bumpEvents) {
        room.off(ev, bump);
      }
      if (room.state !== ConnectionState.Disconnected) void room.disconnect();
    };
  }, [livekitToken, livekitUrl, room]);

  const { participants, cameraTrackMap, activeScreenShare, screenShareTrackRef } = useMemo(() => {
    void revision;
    const list: EgressParticipantView[] = [];
    const camMap = new Map<string, TrackReference>();
    let latestScreen: { view: EgressScreenShareView; trackRef: TrackReference } | null = null;
    for (const remote of room.remoteParticipants.values()) {
      if (
        isHiddenRecorderParticipant({
          identity: remote.identity,
          isLocal: remote.isLocal,
          isHidden: remote.permissions?.hidden,
        })
      )
        continue;
      const meta = parseParticipantMetadata(remote.metadata);
      const camPub = remote.getTrackPublication(Track.Source.Camera);
      const hasCamera = Boolean(camPub?.track && !camPub.isMuted);
      if (hasCamera && camPub)
        camMap.set(remote.identity, {
          participant: remote,
          publication: camPub,
          source: Track.Source.Camera,
        });
      const screenPub = remote.getTrackPublication(Track.Source.ScreenShare);
      if (screenPub?.track && !screenPub.isMuted) {
        const publishedAt =
          screenPublishedAtRef.current.get(`${remote.identity}:${screenPub.trackSid}`) ?? 0;
        if (!latestScreen || publishedAt >= latestScreen.view.publishedAt) {
          latestScreen = {
            view: {
              participantIdentity: remote.identity,
              participantName: remote.name || remote.identity,
              trackSid: screenPub.trackSid,
              publishedAt,
            },
            trackRef: {
              participant: remote,
              publication: screenPub,
              source: Track.Source.ScreenShare,
            },
          };
        }
      }
      const micPub = remote.getTrackPublication(Track.Source.Microphone);
      list.push({
        identity: remote.identity,
        name: remote.name || remote.identity,
        isSpeaking: remote.isSpeaking,
        audioLevel: remote.audioLevel ?? 0,
        isMicEnabled: Boolean(micPub && !micPub.isMuted),
        hasCamera,
        isAiAgent: meta.isAiAgent || remote.identity.startsWith("agent:"),
        isExternal: meta.isExternal || remote.identity.startsWith("guest:"),
        avatarUrl: meta.avatarUrl,
        joinedAt: joinedAtRef.current.get(remote.identity) ?? 0,
        lastSpokeAt: lastSpokeAtRef.current.get(remote.identity) ?? 0,
        isHandRaised: raisedHandsRef.current.has(remote.identity),
        recentReaction: reactionsRef.current.get(remote.identity) ?? null,
      });
    }
    return {
      participants: list,
      cameraTrackMap: camMap,
      activeScreenShare: latestScreen?.view ?? null,
      screenShareTrackRef: latestScreen?.trackRef ?? null,
    };
  }, [revision, room]);

  if (connectError && !connected) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-canvas p-6 text-center text-slate-200">
        <div className="text-base font-semibold text-white">LSM.Comms Recorder</div>
        <div className="mt-2 max-w-md text-xs text-rose-300">{connectError}</div>
      </div>
    );
  }
  return (
    <RoomContext.Provider value={room}>
      <RoomAudioRenderer />
      <EgressStudioCanvas
        layout={layout}
        participants={participants}
        activeScreenShare={activeScreenShare}
        cameraTrackMap={cameraTrackMap}
        screenShareTrackRef={screenShareTrackRef}
        elapsedSec={elapsedSec}
      />
    </RoomContext.Provider>
  );
}

function DemoEgressRecorder() {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const scenario = query.get("scenario") ?? "audio_only";
  const layout = normalizeEgressLayout(
    query.get("layout") ??
      (scenario === "speaker" || scenario === "speaker_screen" ? "speaker" : "smart"),
  );
  const demo = useMemo(() => buildDemoScenario(scenario), [scenario]);
  const emptyMap = useMemo(() => new Map<string, TrackReference>(), []);
  return (
    <EgressStudioCanvas
      layout={layout}
      participants={demo.participants}
      activeScreenShare={demo.activeScreenShare}
      cameraTrackMap={emptyMap}
      screenShareTrackRef={null}
      demoCameraMocks={demo.cameraMocks}
      isDemoMode
      elapsedSec={252}
    />
  );
}

function EgressRecorderPage() {
  const isDemo = useMemo(() => {
    const p = new URLSearchParams(window.location.search);
    return p.get("demo") === "1" || p.get("demo") === "true";
  }, []);
  return isDemo ? <DemoEgressRecorder /> : <LiveEgressRecorder />;
}

export default EgressRecorderPage;
