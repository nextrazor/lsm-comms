import type { TtsEngine } from "./types.js";

export type LocalCatalogTtsEngine = "teratts_v2" | "silero_v5" | "piper" | "edge_neural";
export interface TtsVoicePreset {
  id: string;
  engine: LocalCatalogTtsEngine;
  label: string;
  shortLabel: string;
  gender: "male" | "female";
  sampleRateHz: number;
  licenseNote: string;
  recommended?: boolean;
}

export const TERATTS_V2_VOICES = ["ru_m5", "ru_m1", "ru_f1", "ru_f2"] as const;
export const SILERO_V5_VOICES = ["eugene", "aidar", "xenia", "baya", "kseniya"] as const;

const ENGINE_META: Record<
  LocalCatalogTtsEngine,
  { sampleRateHz: number; licenseNote: string; defaultVoice: string }
> = {
  teratts_v2: {
    sampleRateHz: 44100,
    licenseNote: "Open RAIL-M (коммерч. OK с атрибуцией)",
    defaultVoice: "ru_m5",
  },
  silero_v5: {
    sampleRateHz: 48000,
    licenseNote: "CC-BY-NC (v5_ru, некоммерч.)",
    defaultVoice: "eugene",
  },
  piper: {
    sampleRateHz: 22050,
    licenseNote: "MIT / открытые веса",
    defaultVoice: "ru_RU-dmitri-medium",
  },
  edge_neural: {
    sampleRateHz: 24000,
    licenseNote: "Облачный сервис Microsoft",
    defaultVoice: "ru-RU-DmitryNeural",
  },
};

type VoiceSeed = readonly [
  id: string,
  engine: LocalCatalogTtsEngine,
  label: string,
  shortLabel: string,
  gender: "male" | "female",
  recommended?: true,
];

const VOICE_SEEDS: readonly VoiceSeed[] = [
  [
    "ru_m5",
    "teratts_v2",
    "Мужской — выразительный (TeraTTSv2, ru_m5)",
    "TeraTTSv2 · Мужской (ru_m5)",
    "male",
    true,
  ],
  [
    "ru_m1",
    "teratts_v2",
    "Мужской — спокойный (TeraTTSv2, ru_m1)",
    "TeraTTSv2 · Мужской (ru_m1)",
    "male",
  ],
  [
    "ru_f1",
    "teratts_v2",
    "Женский — мягкий (TeraTTSv2, ru_f1)",
    "TeraTTSv2 · Женский (ru_f1)",
    "female",
    true,
  ],
  [
    "ru_f2",
    "teratts_v2",
    "Женский — яркий (TeraTTSv2, ru_f2)",
    "TeraTTSv2 · Женский (ru_f2)",
    "female",
  ],
  [
    "eugene",
    "silero_v5",
    "Мужской — Евгений (Silero v5, eugene)",
    "Silero v5 · Евгений",
    "male",
    true,
  ],
  ["aidar", "silero_v5", "Мужской — Айдар (Silero v5, aidar)", "Silero v5 · Айдар", "male"],
  [
    "xenia",
    "silero_v5",
    "Женский — Ксения (Silero v5, xenia)",
    "Silero v5 · Ксения",
    "female",
    true,
  ],
  ["baya", "silero_v5", "Женский — Бая (Silero v5, baya)", "Silero v5 · Бая", "female"],
  [
    "kseniya",
    "silero_v5",
    "Женский — Ксения 2 (Silero v5, kseniya)",
    "Silero v5 · Ксения 2",
    "female",
  ],
  ["ru_RU-ruslan-medium", "piper", "Мужской — Руслан (Piper ONNX)", "Piper · Руслан", "male"],
  ["ru_RU-dmitri-medium", "piper", "Мужской — Дмитрий (Piper ONNX)", "Piper · Дмитрий", "male"],
  ["ru_RU-irina-medium", "piper", "Женский — Ирина (Piper ONNX)", "Piper · Ирина", "female"],
  [
    "ru-RU-DmitryNeural",
    "edge_neural",
    "Мужской — Дмитрий (Edge Neural, облако)",
    "Edge · Дмитрий",
    "male",
  ],
  [
    "ru-RU-SvetlanaNeural",
    "edge_neural",
    "Женский — Светлана (Edge Neural, облако)",
    "Edge · Светлана",
    "female",
  ],
];

export const TTS_VOICE_CATALOG: readonly TtsVoicePreset[] = VOICE_SEEDS.map(
  ([id, engine, label, shortLabel, gender, recommended]) => ({
    id,
    engine,
    label,
    shortLabel,
    gender,
    sampleRateHz: ENGINE_META[engine].sampleRateHz,
    licenseNote: ENGINE_META[engine].licenseNote,
    ...(recommended ? { recommended: true } : {}),
  }),
);

export function findTtsVoicePreset(voice?: string | null): TtsVoicePreset | undefined {
  const norm = (voice || "").trim().toLowerCase();
  return norm ? TTS_VOICE_CATALOG.find((item) => item.id.toLowerCase() === norm) : undefined;
}

export function inferTtsEngineFromVoice(voice?: string | null): LocalCatalogTtsEngine | null {
  const raw = (voice || "").trim();
  if (!raw) return null;
  const preset = findTtsVoicePreset(raw);
  if (preset) return preset.engine;
  const lower = raw.toLowerCase();
  if (/^ru_(m|f)\d+$/i.test(lower)) return "teratts_v2";
  if ((SILERO_V5_VOICES as readonly string[]).includes(lower)) return "silero_v5";
  if (lower.startsWith("ru_ru-") || lower.endsWith(".onnx")) return "piper";
  return /^[a-z]{2}-[a-z]{2}-.+neural$/i.test(raw) ? "edge_neural" : null;
}

export function getDefaultVoiceForEngine(engine: TtsEngine): string {
  return engine !== "auto" && Object.hasOwn(ENGINE_META, engine)
    ? ENGINE_META[engine as LocalCatalogTtsEngine].defaultVoice
    : ENGINE_META.teratts_v2.defaultVoice;
}
