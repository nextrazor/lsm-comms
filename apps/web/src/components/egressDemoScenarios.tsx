import type { EgressParticipantView, EgressScreenShareView } from "../lib/egressLayout";

export interface DemoMediaMock {
  cameraKind?: "gradient-portrait" | "gradient-warm" | "gradient-cool";
  screenTitle?: string;
}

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

export function buildDemoScenario(scenario: string): {
  participants: EgressParticipantView[];
  activeScreenShare: EgressScreenShareView | null;
  cameraMocks: Record<string, DemoMediaMock>;
  whiteboardDemo: boolean;
} {
  if (scenario === "waiting") {
    return { participants: [], activeScreenShare: null, cameraMocks: {}, whiteboardDemo: false };
  }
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
  if (scenario === "whiteboard_smart" || scenario === "whiteboard_speaker") {
    return {
      participants: [{ ...base[0]!, hasCamera: true }, { ...base[1]!, hasCamera: true }, base[2]!],
      activeScreenShare: null,
      cameraMocks: {
        "user:alex": { cameraKind: "gradient-cool" },
        "user:maria": { cameraKind: "gradient-warm" },
      },
      whiteboardDemo: true,
    };
  }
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
      whiteboardDemo: false,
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
      whiteboardDemo: false,
    };
  }
  return { participants: base, activeScreenShare: null, cameraMocks: {}, whiteboardDemo: false };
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

export function DemoScreenSlide({ presenterName }: { presenterName: string }) {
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
