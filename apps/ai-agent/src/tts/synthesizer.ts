import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  type AiAgentRuntimeConfigDTO,
  inferTtsEngineFromVoice,
  SILERO_V5_VOICES,
  sanitizeTextForSpeech,
  TERATTS_V2_VOICES,
  type TtsEngine,
  ttsEngineSchema,
} from "@lsm/shared/agent";
import { supervisorFetch } from "../lib/http-client.js";
import { JsonlSubprocessClient, resolveScriptPath } from "../lib/jsonl-worker.js";
import { type AiUsageContext, reportTtsUsage } from "../usage-tracker.js";

const execFileAsync = promisify(execFile);

export interface SynthesizeSpeechOptions {
  preferredFormat?: "mp3" | "wav";
  skipUsageTracking?: boolean;
  usageContext?: AiUsageContext;
}
export interface SynthesizedSpeech {
  ttsEngine: TtsEngine;
  audioBase64: string | null;
  audioBuffer?: Buffer | null;
  audioMimeType: string | null;
  spokenText: string;
  latencyMs: number;
  voiceUsed?: string;
}
interface WorkerResponse {
  id?: string;
  ok?: boolean;
  engine?: string;
  voice?: string;
  audioBase64?: string;
  audioMimeType?: string;
  error?: string;
}
type AudioPiece = {
  audioBase64: string | null;
  audioBuffer?: Buffer | null;
  audioMimeType: string;
  voiceUsed: string;
};

const ttsWorker = new JsonlSubprocessClient<WorkerResponse>({
  label: "tts-worker",
  scriptPath: resolveScriptPath(import.meta.dirname, "tts_worker.py"),
  pythonBinEnvVars: ["PLUSHKIN_PYTHON_BIN"],
  shouldKillOnTimeout: (p) => p.engine === "teratts_v2" || p.engine === "silero_v5",
});

let edgeNeuralCooldownUntil = 0;
const FEMALE_RE = /ru_f|irina|svetlana|xenia|baya|kseniya|female/;
const resolveTeraTtsVoice = (v?: string | null) => {
  const r = (v || "").trim().toLowerCase();
  return (TERATTS_V2_VOICES as readonly string[]).includes(r)
    ? r
    : FEMALE_RE.test(r)
      ? "ru_f1"
      : "ru_m5";
};
const resolveSileroVoice = (v?: string | null) => {
  const r = (v || "").trim().toLowerCase();
  return (SILERO_V5_VOICES as readonly string[]).includes(r)
    ? r
    : /ru_f|irina|svetlana|female/.test(r)
      ? "xenia"
      : "eugene";
};
const resolveEdgeVoice = (v?: string | null) => {
  const r = (v || "").trim();
  return /^[a-z]{2}-[A-Z]{2}-.+Neural$/i.test(r)
    ? r
    : FEMALE_RE.test(r.toLowerCase())
      ? "ru-RU-SvetlanaNeural"
      : "ru-RU-DmitryNeural";
};
const validAudioBuf = (buf: Buffer, audioMimeType: string, voiceUsed: string): AudioPiece | null =>
  buf.length >= 100 && buf.length <= 2_800_000
    ? { audioBase64: null, audioBuffer: buf, audioMimeType, voiceUsed }
    : null;

async function withTmpDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T | null> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function resolvePiperModelPath(cfg: AiAgentRuntimeConfigDTO): Promise<string | null> {
  const exp = (cfg.piperModelPath || "").trim();
  if (exp)
    try {
      await fs.access(exp);
      return exp;
    } catch {}
  const dir = (process.env.PLUSHKIN_PIPER_MODELS_DIR || "/opt/piper-models").trim();
  const low = (cfg.ttsVoice || "").toLowerCase();
  const cands =
    low.includes("irina") || low.includes("svetlana")
      ? ["ru_RU-irina-medium.onnx", "ru_RU-dmitri-medium.onnx"]
      : ["ru_RU-dmitri-medium.onnx", "ru_RU-irina-medium.onnx"];
  if (low.startsWith("ru_ru-")) cands.unshift(`${cfg.ttsVoice.replace(/\.onnx$/i, "")}.onnx`);
  for (const f of cands) {
    const p = path.join(dir, f);
    try {
      await fs.access(p);
      return p;
    } catch {}
  }
  return null;
}

async function requestTtsWorker(
  payload: Record<string, unknown>,
  timeoutMs: number,
  fallbackVoice: string,
): Promise<AudioPiece | null> {
  try {
    const res = await ttsWorker.request(payload, timeoutMs);
    if (res.ok && res.audioBase64 && res.audioMimeType)
      return {
        audioBase64: res.audioBase64,
        audioMimeType: res.audioMimeType,
        voiceUsed: res.voice || fallbackVoice,
      };
    if (res.error)
      console.warn(`[plushkin:tts-worker] ${String(payload.engine)} error: ${res.error}`);
  } catch {}
  return null;
}

async function synthesizePiper(
  cfg: AiAgentRuntimeConfigDTO,
  text: string,
): Promise<AudioPiece | null> {
  const modelPath = await resolvePiperModelPath(cfg);
  if (!modelPath) return null;
  const voiceUsed = path.basename(modelPath, ".onnx");
  const warm = await requestTtsWorker(
    { engine: "piper", text, modelPath, speed: cfg.ttsSpeed || 1.0 },
    10_000,
    voiceUsed,
  );
  if (warm) return warm;
  return withTmpDir("plushkin-tts-", async (tmpDir) => {
    const outWav = path.join(tmpDir, "reply.wav");
    const lenScale = cfg.ttsSpeed > 0 ? String((1 / cfg.ttsSpeed).toFixed(2)) : "1.0";
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        cfg.piperBinPath || "piper",
        ["--model", modelPath, "--length_scale", lenScale, "--output_file", outWav],
        { stdio: ["pipe", "ignore", "pipe"] },
      );
      let stderr = "";
      let settled = false;
      const done = (err?: Error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          err ? reject(err) : resolve();
        }
      };
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        done(new Error("piper timed out"));
      }, 15_000);
      child.stderr.on("data", (d) => {
        stderr += d.toString();
      });
      child.stdin.on("error", () => {});
      child.on("error", done);
      child.on("close", (code) =>
        done(code === 0 ? undefined : new Error(`piper exited ${code}: ${stderr.slice(0, 180)}`)),
      );
      child.stdin.write(text);
      child.stdin.end();
    });
    return validAudioBuf(await fs.readFile(outWav), "audio/wav", voiceUsed);
  });
}

async function synthesizeOpenAi(
  cfg: AiAgentRuntimeConfigDTO,
  text: string,
  fmt: "mp3" | "wav",
): Promise<AudioPiece | null> {
  if (!cfg.ttsApiUrl) return null;
  const base = cfg.ttsApiUrl.replace(/\/+$/, "");
  const url = base.endsWith("/audio/speech") ? base : `${base}/audio/speech`;
  const voice = cfg.ttsVoice || "alloy";
  const model = cfg.ttsModel || "gpt-4o-mini-tts";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(cfg.ttsApiKey ? { authorization: `Bearer ${cfg.ttsApiKey}` } : {}),
  };
  for (const response_format of fmt === "wav" ? (["wav", "mp3"] as const) : (["mp3"] as const)) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          voice,
          input: text,
          speed: cfg.ttsSpeed || 1.0,
          response_format,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;
      const defMime = response_format === "wav" ? "audio/wav" : "audio/mpeg";
      const piece = validAudioBuf(
        Buffer.from(await res.arrayBuffer()),
        (res.headers.get("content-type") || defMime).split(";")[0] || defMime,
        voice,
      );
      if (piece) return piece;
    } catch {}
  }
  return null;
}

async function synthesizeSystemOs(text: string): Promise<AudioPiece | null> {
  if (process.platform !== "darwin" && process.platform !== "linux") return null;
  return withTmpDir("plushkin-os-tts-", async (tmpDir) => {
    const outWav = path.join(tmpDir, "reply.wav");
    if (process.platform === "darwin") {
      const outAiff = path.join(tmpDir, "reply.aiff");
      await execFileAsync("say", ["-o", outAiff, text], { timeout: 12_000 });
      await execFileAsync("afconvert", ["-f", "WAVE", "-d", "LEI16@22050", outAiff, outWav], {
        timeout: 12_000,
      });
    } else await execFileAsync("espeak-ng", ["-v", "ru", "-w", outWav, text], { timeout: 12_000 });
    return validAudioBuf(
      await fs.readFile(outWav),
      "audio/wav",
      process.platform === "darwin" ? "macos-say" : "espeak-ng",
    );
  });
}

type EngineStep =
  | "teratts_v2"
  | "silero_v5"
  | "piper"
  | "openai_compatible"
  | "edge_neural"
  | "edge_neural_fast"
  | "system_os";
const TTS_CHAINS: Record<Exclude<TtsEngine, "auto" | "client_browser">, EngineStep[]> = {
  teratts_v2: ["teratts_v2", "silero_v5", "piper"],
  silero_v5: ["silero_v5", "teratts_v2", "piper"],
  openai_compatible: ["openai_compatible", "teratts_v2", "silero_v5", "piper"],
  edge_neural: ["edge_neural", "teratts_v2", "piper"],
  piper: ["piper"],
  system_os: ["system_os"],
};
const AUTO_CHAINS: Record<string, EngineStep[]> = {
  silero_v5: ["silero_v5", "teratts_v2", "piper", "edge_neural_fast"],
  piper: ["piper", "teratts_v2", "silero_v5"],
  edge_neural: ["edge_neural_fast", "teratts_v2", "silero_v5", "piper"],
  default: ["teratts_v2", "silero_v5", "piper", "edge_neural_fast"],
};

async function runTtsStep(
  step: EngineStep,
  cfg: AiAgentRuntimeConfigDTO,
  text: string,
  fmt: "mp3" | "wav",
): Promise<{ engine: TtsEngine; piece: AudioPiece } | null> {
  if (step === "teratts_v2" || step === "silero_v5") {
    const v =
      step === "teratts_v2" ? resolveTeraTtsVoice(cfg.ttsVoice) : resolveSileroVoice(cfg.ttsVoice);
    const p = await requestTtsWorker(
      { engine: step, text, voice: v, speed: cfg.ttsSpeed || 1.0, preferredFormat: fmt },
      step === "teratts_v2" ? 24_000 : 16_000,
      v,
    );
    return p ? { engine: step, piece: p } : null;
  }
  if (step === "piper") {
    const p = await synthesizePiper(cfg, text);
    return p ? { engine: "piper", piece: p } : null;
  }
  if (step === "openai_compatible") {
    const p = await synthesizeOpenAi(cfg, text, fmt);
    return p ? { engine: "openai_compatible", piece: p } : null;
  }
  if (step === "system_os") {
    const p = await synthesizeSystemOs(text);
    return p ? { engine: "system_os", piece: p } : null;
  }
  const fast = step === "edge_neural_fast";
  if (fast && Date.now() < edgeNeuralCooldownUntil) return null;
  const v = resolveEdgeVoice(cfg.ttsVoice);
  const p = await requestTtsWorker(
    {
      engine: "edge_neural",
      text,
      voice: v,
      speed: cfg.ttsSpeed || 1.0,
      timeoutSec: fast ? 3.2 : 12.0,
    },
    fast ? 4_500 : 14_000,
    v,
  );
  if (!p) {
    if (fast) edgeNeuralCooldownUntil = Date.now() + 60_000;
    return null;
  }
  edgeNeuralCooldownUntil = 0;
  return { engine: "edge_neural", piece: { ...p, voiceUsed: v } };
}

export async function synthesizeLocalSpeech(
  cfg: AiAgentRuntimeConfigDTO,
  rawText: string,
  options?: SynthesizeSpeechOptions,
): Promise<SynthesizedSpeech> {
  const startedAt = Date.now();
  const fmt = options?.preferredFormat === "wav" ? "wav" : "mp3";
  const cleanText = sanitizeTextForSpeech(rawText, cfg.glossary);
  const fallback: SynthesizedSpeech = {
    ttsEngine: "client_browser",
    audioBase64: null,
    audioMimeType: null,
    spokenText: cleanText,
    latencyMs: 0,
  };
  const result = await (async (): Promise<SynthesizedSpeech> => {
    if (!cleanText || cfg.ttsEngine === "client_browser")
      return { ...fallback, latencyMs: Date.now() - startedAt };
    if (process.env.PLUSHKIN_WORKER_ID && process.env.PLUSHKIN_TTS_PROXY_SUPERVISOR !== "false") {
      try {
        const res = await supervisorFetch("/internal/tts", {
          headers: {
            "content-type": "application/json",
            accept: "application/octet-stream, application/json",
          },
          body: JSON.stringify({
            ttsEngine: cfg.ttsEngine,
            ttsVoice: cfg.ttsVoice,
            ttsSpeed: cfg.ttsSpeed,
            ttsApiUrl: cfg.ttsApiUrl,
            ttsModel: cfg.ttsModel,
            piperModelPath: cfg.piperModelPath,
            text: cleanText,
            preferredFormat: fmt,
          }),
          timeoutMs: 30_000,
        });
        if (res.ok) {
          const ct = (res.headers.get("content-type") || "").split(";")[0]?.trim() || "";
          if (!ct.includes("application/json")) {
            const audioBuffer = Buffer.from(await res.arrayBuffer());
            const pe = ttsEngineSchema.safeParse(res.headers.get("x-tts-engine"));
            const dec = (h: string | null) => {
              if (!h) return "";
              try {
                return decodeURIComponent(h);
              } catch {
                return h;
              }
            };
            return {
              ttsEngine: pe.success ? pe.data : "client_browser",
              audioBase64: null,
              audioBuffer,
              audioMimeType: ct || "audio/wav",
              spokenText: dec(res.headers.get("x-tts-spoken-text")) || cleanText,
              latencyMs: Date.now() - startedAt,
              voiceUsed: dec(res.headers.get("x-tts-voice")) || cfg.ttsVoice,
            };
          }
          const d = (await res.json().catch(() => null)) as {
            ok?: boolean;
            ttsEngine?: string;
            voiceUsed?: string;
            voice?: string;
            audioBase64?: string | null;
            audioMimeType?: string | null;
            spokenText?: string;
            text?: string;
          } | null;
          if (d?.ok) {
            const pe = ttsEngineSchema.safeParse(d.ttsEngine);
            return {
              ttsEngine: pe.success ? pe.data : "client_browser",
              audioBase64: d.audioBase64 ?? null,
              audioMimeType: d.audioMimeType ?? null,
              spokenText: d.spokenText ?? d.text ?? cleanText,
              latencyMs: Date.now() - startedAt,
              voiceUsed: d.voiceUsed ?? d.voice,
            };
          }
        }
      } catch {}
      if (cfg.ttsApiUrl) {
        const api = await synthesizeOpenAi(cfg, cleanText, fmt);
        if (api)
          return {
            ttsEngine: "openai_compatible",
            ...api,
            spokenText: cleanText,
            latencyMs: Date.now() - startedAt,
          };
      }
      return { ...fallback, latencyMs: Date.now() - startedAt };
    }
    const chain =
      cfg.ttsEngine === "auto"
        ? [
            ...(cfg.ttsApiUrl ? ["openai_compatible" as const] : []),
            ...(AUTO_CHAINS[inferTtsEngineFromVoice(cfg.ttsVoice) ?? "default"] ??
              AUTO_CHAINS.default!),
          ]
        : TTS_CHAINS[cfg.ttsEngine];
    for (const step of chain) {
      const hit = await runTtsStep(step, cfg, cleanText, fmt);
      if (hit)
        return {
          ttsEngine: hit.engine,
          ...hit.piece,
          spokenText: cleanText,
          latencyMs: Date.now() - startedAt,
        };
    }
    return { ...fallback, latencyMs: Date.now() - startedAt };
  })();

  if (!options?.skipUsageTracking && result.spokenText) {
    reportTtsUsage({
      engine: result.ttsEngine,
      model:
        result.ttsEngine === "openai_compatible"
          ? cfg.ttsModel || "gpt-4o-mini-tts"
          : result.voiceUsed || cfg.ttsVoice || result.ttsEngine,
      baseUrl: result.ttsEngine === "openai_compatible" ? cfg.ttsApiUrl : null,
      status: "ok",
      charactersCount: result.spokenText.length,
      latencyMs: result.latencyMs,
      context: options?.usageContext,
    });
  }
  return result;
}

let ttsWarmupInFlight: Promise<void> | null = null;
let lastWarmedEngine: "teratts_v2" | "silero_v5" | null = null;
let lastWarmedAt = 0;
export function warmupLocalTts(cfg: AiAgentRuntimeConfigDTO): Promise<void> {
  if (process.env.PLUSHKIN_WORKER_ID) return Promise.resolve();
  let target: "teratts_v2" | "silero_v5" | null =
    cfg.ttsEngine === "teratts_v2" || cfg.ttsEngine === "silero_v5" ? cfg.ttsEngine : null;
  if (!target && cfg.ttsEngine === "auto" && !cfg.ttsApiUrl) {
    const inf = inferTtsEngineFromVoice(cfg.ttsVoice);
    target =
      inf === "silero_v5"
        ? "silero_v5"
        : inf === "teratts_v2" || inf === null
          ? "teratts_v2"
          : null;
  }
  if (
    !target ||
    ttsWarmupInFlight ||
    (lastWarmedEngine === target && Date.now() - lastWarmedAt < 60_000)
  )
    return ttsWarmupInFlight ?? Promise.resolve();
  const startedAt = Date.now();
  const eng = target;
  ttsWarmupInFlight = runTtsStep(eng, cfg, "Привет.", "wav")
    .then((res) => {
      if (res) {
        lastWarmedEngine = eng;
        lastWarmedAt = Date.now();
        console.info(
          `[plushkin:tts-warmup] ${eng} (${res.piece.voiceUsed}) ready in ${Date.now() - startedAt}ms`,
        );
      }
    })
    .catch((err) =>
      console.warn(
        `[plushkin:tts-warmup] ${eng} warmup failed:`,
        err instanceof Error ? err.message : String(err),
      ),
    )
    .finally(() => {
      ttsWarmupInFlight = null;
    });
  return ttsWarmupInFlight;
}
