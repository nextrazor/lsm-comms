import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type AiAgentRuntimeConfigDTO, applyGlossaryToTranscript } from "@lsm/shared/agent";
import { callSupervisorLocal, supervisorFetch } from "../lib/http-client.js";
import {
  ConcurrencyLimiter,
  JsonlSubprocessClient,
  resolveScriptPath,
} from "../lib/jsonl-worker.js";
import { parseWavMonoPcm16 } from "../livekit-publisher.js";
import { type AiUsageContext, reportSttUsage } from "../usage-tracker.js";

const execFileAsync = promisify(execFile);
const sttLimiter = new ConcurrencyLimiter(
  Math.max(1, Math.min(6, Number(process.env.PLUSHKIN_STT_MAX_CONCURRENCY ?? 2))),
);

export interface ServerSttResult {
  text: string | null;
  engineUsed: string;
  modelUsed: string;
  latencyMs: number;
  confidence: number | null;
  error?: string;
}
interface SttWorkerResponse {
  id?: string;
  ok?: boolean;
  engine?: string;
  model?: string;
  text?: string;
  threads?: number;
  latencyMs?: number;
  error?: string;
}

const HALLUCINATION_PATTERNS = [
  /^\s*\[.*?\]\s*$/,
  /^\s*\(.*?\)\s*$/,
  /субтитры\s+(сделал|создавал|подготовил)/i,
  /редактор\s+субтитров/i,
  /продолжение\s+следует/i,
  /подписывайтесь\s+на\s+канал/i,
  /спасибо\s+за\s+просмотр/i,
  /^(угу|ага|мм+|эм+|хм+)[\s.!?,]*$/i,
];

export function cleanServerSttText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\[.*?\]|\(.*?\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length < 2 ||
    /^[\p{P}\p{S}\s]+$/u.test(cleaned) ||
    HALLUCINATION_PATTERNS.some((p) => p.test(cleaned))
    ? null
    : cleaned;
}

function cleanWithGlossary(
  raw: string | null | undefined,
  cfg: AiAgentRuntimeConfigDTO,
): string | null {
  const cleaned = cleanServerSttText(raw);
  if (!cleaned || !cfg.glossary?.length) return cleaned;
  const applied = applyGlossaryToTranscript(cleaned, cfg.glossary).trim();
  return applied.length >= 2 ? applied : cleaned;
}

const shouldProxy = () =>
  Boolean(process.env.PLUSHKIN_WORKER_ID) && process.env.PLUSHKIN_STT_PROXY_SUPERVISOR !== "false";
const wantEngine = (cfg: AiAgentRuntimeConfigDTO, eng: string, autoCond = true) =>
  cfg.serverSttEngine === eng || (cfg.serverSttEngine === "auto" && autoCond);
const sttRes = (
  engineUsed: string,
  modelUsed: string,
  startedAt: number,
  text: string | null,
  confidence: number | null,
  error?: string,
): ServerSttResult => ({
  text,
  engineUsed,
  modelUsed,
  latencyMs: Date.now() - startedAt,
  confidence,
  ...(error ? { error } : {}),
});

const gigaAmWorker = new JsonlSubprocessClient<SttWorkerResponse>({
  label: "stt-worker",
  scriptPath: resolveScriptPath(import.meta.dirname, "stt_worker.py"),
  pythonBinEnvVars: ["PLUSHKIN_STT_PYTHON_BIN", "PLUSHKIN_PYTHON_BIN"],
  isDisabled: shouldProxy,
});

let warmupInFlight: Promise<void> | null = null;
export function warmupServerStt(cfg: AiAgentRuntimeConfigDTO): Promise<void> {
  if (
    shouldProxy() ||
    ["none", "whisper_cpp", "openai_compatible"].includes(cfg.serverSttEngine) ||
    (cfg.serverSttEngine === "auto" && Boolean(cfg.serverSttUrl))
  )
    return Promise.resolve();
  if (warmupInFlight !== null) return warmupInFlight;
  warmupInFlight = gigaAmWorker
    .request({ action: "health", model: cfg.serverSttModel || "gigaam-v3-e2e-ctc" }, 60_000)
    .then((res) => {
      if (res.ok)
        console.info(
          `[plushkin:stt-warmup] GigaAM ONNX (${res.model || "gigaam-v3-e2e-ctc"}) ready in ${res.latencyMs ?? 0}ms`,
        );
    })
    .catch((err) =>
      console.warn(
        `[plushkin:stt-warmup] skipped: ${err instanceof Error ? err.message : String(err)}`,
      ),
    )
    .finally(() => {
      warmupInFlight = null;
    });
  return warmupInFlight;
}

function extensionForMime(mime: string): string {
  const l = mime.toLowerCase();
  return l.includes("webm")
    ? "webm"
    : l.includes("ogg") || l.includes("opus")
      ? "ogg"
      : l.includes("mp4") || l.includes("m4a") || l.includes("aac")
        ? "m4a"
        : l.includes("mpeg") || l.includes("mp3")
          ? "mp3"
          : "wav";
}

function estimateAudioDurationMs(buf: Buffer, mime: string): number {
  if (buf.length >= 44 && buf.toString("ascii", 0, 4) === "RIFF") {
    const br = buf.readUInt32LE(28);
    if (br > 0) return Math.max(200, Math.round(((buf.length - 44) / br) * 1000));
  }
  return Math.max(
    200,
    Math.round((buf.length / (mime.toLowerCase().includes("wav") ? 32_000 : 8_000)) * 1000),
  );
}

function buildSilentWavBase64(sec = 0.5): string {
  const sr = 16_000;
  const dataSize = Math.floor(sr * sec) * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf.toString("base64");
}

async function transcribeOpenAi(
  cfg: AiAgentRuntimeConfigDTO,
  buf: Buffer,
  mime: string,
  lang: string,
  timeoutMs: number,
): Promise<{ text: string | null; modelUsed: string; error?: string }> {
  const model = cfg.serverSttModel || "whisper-1";
  if (!cfg.serverSttUrl) return { text: null, modelUsed: model, error: "serverSttUrl is empty" };
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(buf)], { type: mime || "audio/wav" }),
    `utterance.${extensionForMime(mime)}`,
  );
  form.append("model", model);
  if (lang) form.append("language", lang.slice(0, 2).toLowerCase());
  const base = cfg.serverSttUrl.replace(/\/+$/, "");
  const url = base.endsWith("/audio/transcriptions") ? base : `${base}/audio/transcriptions`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: cfg.serverSttApiKey ? { authorization: `Bearer ${cfg.serverSttApiKey}` } : {},
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok)
      return {
        text: null,
        modelUsed: model,
        error: `HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 180)}`,
      };
    const ct = res.headers.get("content-type") || "";
    const raw = ct.includes("application/json")
      ? ((await res.json()) as { text?: string }).text
      : await res.text();
    return { text: cleanWithGlossary(raw, cfg), modelUsed: model };
  } catch (err) {
    return {
      text: null,
      modelUsed: model,
      error: err instanceof Error ? err.message : "OpenAI-compatible STT request failed",
    };
  }
}

async function transcribeWhisperCppFile(
  cfg: AiAgentRuntimeConfigDTO,
  wavPath: string,
  lang: string,
  timeoutMs: number,
): Promise<{ text: string | null; error?: string }> {
  if (!cfg.whisperCppModelPath) return { text: null, error: "whisperCppModelPath is empty" };
  try {
    await fs.access(cfg.whisperCppModelPath);
  } catch {
    return { text: null, error: `whisper.cpp model not found: ${cfg.whisperCppModelPath}` };
  }
  const outBase = `${wavPath}.out`;
  try {
    await execFileAsync(
      cfg.whisperCppBinPath || "whisper-cli",
      [
        "-m",
        cfg.whisperCppModelPath,
        "-f",
        wavPath,
        "-l",
        lang.slice(0, 2).toLowerCase() || "ru",
        "-otxt",
        "-of",
        outBase,
      ],
      { timeout: timeoutMs },
    );
    return { text: cleanWithGlossary(await fs.readFile(`${outBase}.txt`, "utf8"), cfg) };
  } catch (err) {
    return {
      text: null,
      error: err instanceof Error ? err.message : "whisper.cpp execution failed",
    };
  }
}

async function transcribeWhisperCppBuf(
  cfg: AiAgentRuntimeConfigDTO,
  buf: Buffer,
  mime: string,
  lang: string,
): Promise<{ text: string | null; error?: string }> {
  if (!cfg.whisperCppModelPath) return { text: null, error: "whisperCppModelPath is empty" };
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "plushkin-stt-"));
  try {
    const ext = extensionForMime(mime);
    const inPath = path.join(tmpDir, `in.${ext}`);
    const wavPath = path.join(tmpDir, "audio16k.wav");
    await fs.writeFile(inPath, buf);
    let target = inPath;
    if (ext !== "wav") {
      try {
        await execFileAsync(
          "ffmpeg",
          ["-y", "-i", inPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavPath],
          { timeout: 25_000 },
        );
        target = wavPath;
      } catch {}
    }
    return await transcribeWhisperCppFile(cfg, target, lang, 45_000);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function transcribePreparedFileWithGigaAm(
  cfg: AiAgentRuntimeConfigDTO,
  filePath: string,
): Promise<ServerSttResult> {
  const startedAt = Date.now();
  const model = cfg.serverSttModel || "gigaam-v3-e2e-ctc";
  try {
    const res = await gigaAmWorker.request({ action: "transcribe_file", filePath, model }, 240_000);
    if (!res.ok)
      return {
        ...sttRes("gigaam_onnx", model, startedAt, null, null, res.error || "worker failed"),
        latencyMs: res.latencyMs ?? Date.now() - startedAt,
      };
    const text = cleanWithGlossary(res.text, cfg);
    return {
      ...sttRes("gigaam_onnx", res.model || model, startedAt, text, text ? 0.95 : null),
      latencyMs: res.latencyMs ?? Date.now() - startedAt,
    };
  } catch (err) {
    return sttRes(
      "gigaam_onnx",
      model,
      startedAt,
      null,
      null,
      err instanceof Error ? err.message : "unavailable",
    );
  }
}

export function computeWavPcm16Rms(buf: Buffer): number | null {
  const wav = parseWavMonoPcm16(buf);
  if (!wav) return null;
  const count = wav.dataBytes / 2;
  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    const s = buf.readInt16LE(wav.dataOffset + i * 2) / 32_768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / count);
}

async function runGigaAmChunk(
  cfg: AiAgentRuntimeConfigDTO,
  audioBuf: Buffer,
  audioBase64Opt: string | undefined,
  mimeType: string,
  language: string,
  startedAt: number,
): Promise<ServerSttResult> {
  const model = cfg.serverSttModel || "gigaam-v3-e2e-ctc";
  if (shouldProxy()) {
    try {
      const httpRes = await supervisorFetch("/internal/stt", {
        body: new Uint8Array(audioBuf),
        headers: {
          "content-type": "application/octet-stream",
          "x-stt-mime": mimeType,
          "x-stt-language": language,
          "x-stt-engine": "gigaam_onnx",
          "x-stt-model": model,
        },
        timeoutMs: 60_000,
      });
      const data = (await httpRes.json().catch(() => null)) as {
        ok?: boolean;
        text?: string | null;
        model?: string;
        latencyMs?: number;
        error?: string;
      } | null;
      if (!httpRes.ok || !data?.ok)
        return {
          ...sttRes(
            "gigaam_onnx",
            data?.model || model,
            startedAt,
            null,
            null,
            data?.error || `Supervisor HTTP ${httpRes.status}`,
          ),
          latencyMs: data?.latencyMs ?? Date.now() - startedAt,
        };
      const text = cleanWithGlossary(data.text, cfg);
      return {
        ...sttRes("gigaam_onnx", data.model || model, startedAt, text, text ? 0.95 : null),
        latencyMs: data.latencyMs ?? Date.now() - startedAt,
      };
    } catch (err) {
      return sttRes(
        "gigaam_onnx",
        model,
        startedAt,
        null,
        null,
        err instanceof Error ? err.message : "Supervisor binary STT failed",
      );
    }
  }
  const res = await gigaAmWorker.request(
    {
      action: "transcribe",
      audioBase64: audioBase64Opt ?? audioBuf.toString("base64"),
      mimeType,
      model,
    },
    60_000,
  );
  if (!res.ok)
    return sttRes("gigaam_onnx", model, startedAt, null, null, res.error || "worker failed");
  const text = cleanWithGlossary(res.text, cfg);
  return sttRes("gigaam_onnx", res.model || model, startedAt, text, text ? 0.95 : null);
}

export async function transcribeAudioChunk(
  cfg: AiAgentRuntimeConfigDTO,
  input: {
    audioBase64?: string;
    audioBuf?: Buffer;
    mimeType?: string;
    language?: string;
    skipUsageTracking?: boolean;
    usageContext?: AiUsageContext;
  },
): Promise<ServerSttResult> {
  const startedAt = Date.now();
  const mime = input.mimeType || "audio/wav";
  const lang = input.language || "ru";
  const audioBuf = input.audioBuf ?? Buffer.from(input.audioBase64 || "", "base64");
  const result = await (async (): Promise<ServerSttResult> => {
    if (cfg.serverSttEngine === "none")
      return {
        text: null,
        engineUsed: "disabled",
        modelUsed: "",
        latencyMs: 0,
        confidence: null,
        error: "Серверный STT отключён в настройках администратора",
      };
    if (!audioBuf.length)
      return {
        text: null,
        engineUsed: "disabled",
        modelUsed: "",
        latencyMs: 0,
        confidence: null,
        error: "Empty audio payload",
      };
    if (
      mime.toLowerCase().includes("wav") ||
      (audioBuf.length >= 4 && audioBuf.toString("ascii", 0, 4) === "RIFF")
    ) {
      const rms = computeWavPcm16Rms(audioBuf);
      if (rms !== null && rms < 0.0015)
        return sttRes("silence_gate", cfg.serverSttModel || "", startedAt, null, null);
    }
    return sttLimiter.run(async () => {
      const errors: string[] = [];
      if (wantEngine(cfg, "openai_compatible", Boolean(cfg.serverSttUrl))) {
        const r = await transcribeOpenAi(cfg, audioBuf, mime, lang, 25_000);
        if (!r.error)
          return sttRes("openai_compatible", r.modelUsed, startedAt, r.text, r.text ? 0.94 : null);
        errors.push(`openai_compatible: ${r.error}`);
        if (cfg.serverSttEngine === "openai_compatible")
          return sttRes("openai_compatible", r.modelUsed, startedAt, null, null, r.error);
      }
      if (wantEngine(cfg, "gigaam_onnx")) {
        try {
          const r = await runGigaAmChunk(cfg, audioBuf, input.audioBase64, mime, lang, startedAt);
          if (!r.error) return r;
          errors.push(`gigaam_onnx: ${r.error}`);
        } catch (err) {
          errors.push(`gigaam_onnx: ${err instanceof Error ? err.message : "unavailable"}`);
        }
        if (cfg.serverSttEngine === "gigaam_onnx")
          return sttRes(
            "gigaam_onnx",
            cfg.serverSttModel || "gigaam-v3-e2e-ctc",
            startedAt,
            null,
            null,
            errors.join("; "),
          );
      }
      if (wantEngine(cfg, "whisper_cpp")) {
        const r = await transcribeWhisperCppBuf(cfg, audioBuf, mime, lang);
        if (!r.error)
          return sttRes(
            "whisper_cpp",
            path.basename(cfg.whisperCppModelPath || "whisper.cpp"),
            startedAt,
            r.text,
            r.text ? 0.92 : null,
          );
        errors.push(`whisper_cpp: ${r.error}`);
      }
      return sttRes(
        "none_configured",
        "",
        startedAt,
        null,
        null,
        errors.join("; ") || "Серверный STT не настроен",
      );
    });
  })();

  if (
    !input.skipUsageTracking &&
    result.engineUsed !== "disabled" &&
    result.engineUsed !== "silence_gate"
  ) {
    reportSttUsage({
      engine: result.engineUsed,
      model: result.modelUsed || cfg.serverSttModel || result.engineUsed,
      baseUrl: result.engineUsed === "openai_compatible" ? cfg.serverSttUrl : null,
      status: result.error ? "error" : "ok",
      audioDurationMs: estimateAudioDurationMs(audioBuf, mime),
      latencyMs: result.latencyMs,
      operation: "stt_realtime",
      errorMessage: result.error ?? null,
      context: input.usageContext,
    });
  }
  return result;
}

export async function transcribeMediaFile(
  cfg: AiAgentRuntimeConfigDTO,
  mediaPath: string,
  tmpDir: string,
): Promise<{ text: string | null; engineUsed: string }> {
  if (cfg.serverSttEngine === "none") return { text: null, engineUsed: "disabled" };
  const wavPath = path.join(tmpDir, "audio16k.wav");
  let prepPath = mediaPath;
  try {
    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", mediaPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavPath],
      { timeout: 120_000 },
    );
    prepPath = wavPath;
  } catch {}

  if (wantEngine(cfg, "openai_compatible", Boolean(cfg.serverSttUrl))) {
    try {
      const ext = path.extname(prepPath).slice(1) || "wav";
      const mime =
        ext === "mp3"
          ? "audio/mpeg"
          : ext === "mp4"
            ? "video/mp4"
            : ext === "ogg"
              ? "audio/ogg"
              : "audio/wav";
      const r = await transcribeOpenAi(cfg, await fs.readFile(prepPath), mime, "ru", 180_000);
      if (!r.error && r.text) return { text: r.text, engineUsed: "openai_compatible" };
    } catch {}
    if (cfg.serverSttEngine === "openai_compatible")
      return { text: null, engineUsed: "openai_compatible" };
  }
  if (wantEngine(cfg, "gigaam_onnx")) {
    if (shouldProxy()) {
      const p = await callSupervisorLocal<{ ok?: boolean; text?: string | null }>(
        "/internal/stt",
        {
          filePath: prepPath,
          language: "ru",
          engine: "gigaam_onnx",
          model: cfg.serverSttModel || "gigaam-v3-e2e-ctc",
          internalProxy: true,
        },
        240_000,
      );
      if (p.ok && p.data?.ok) {
        const txt = cleanWithGlossary(p.data.text, cfg);
        if (txt) return { text: txt, engineUsed: "gigaam_onnx" };
      }
    } else {
      const r = await transcribePreparedFileWithGigaAm(cfg, prepPath);
      if (r.text) return { text: r.text, engineUsed: "gigaam_onnx" };
    }
    if (cfg.serverSttEngine === "gigaam_onnx") return { text: null, engineUsed: "gigaam_onnx" };
  }
  if (wantEngine(cfg, "whisper_cpp")) {
    const cpp = await transcribeWhisperCppFile(cfg, prepPath, "ru", 180_000);
    if (cpp.text) return { text: cpp.text, engineUsed: "whisper.cpp" };
  }
  return { text: null, engineUsed: "none_configured" };
}

export async function testServerStt(cfg: AiAgentRuntimeConfigDTO): Promise<{
  ok: boolean;
  engine: string;
  model: string;
  latencyMs: number;
  detail: string;
  error?: string;
}> {
  const startedAt = Date.now();
  const model = cfg.serverSttModel || "gigaam-v3-e2e-ctc";
  if (cfg.serverSttEngine === "none")
    return {
      ok: false,
      engine: "none",
      model: "",
      latencyMs: 0,
      detail: "Серверный STT отключён",
      error: "Выберите движок серверного STT (GigaAM ONNX, OpenAI-compatible API или whisper.cpp)",
    };
  const probeBuf = Buffer.from(buildSilentWavBase64(0.5), "base64");
  const errors: string[] = [];

  if (wantEngine(cfg, "openai_compatible", Boolean(cfg.serverSttUrl))) {
    const r = await transcribeOpenAi(cfg, probeBuf, "audio/wav", "ru", 20_000);
    if (!r.error)
      return {
        ok: true,
        engine: "openai_compatible",
        model: r.modelUsed,
        latencyMs: Date.now() - startedAt,
        detail: `Подключение к OpenAI-compatible STT (${cfg.serverSttUrl}) успешно`,
      };
    errors.push(`OpenAI STT API: ${r.error}`);
    if (cfg.serverSttEngine === "openai_compatible")
      return {
        ok: false,
        engine: "openai_compatible",
        model: r.modelUsed,
        latencyMs: Date.now() - startedAt,
        detail: "Ошибка подключения к OpenAI-compatible STT API",
        error: r.error,
      };
  }
  if (wantEngine(cfg, "gigaam_onnx")) {
    try {
      const r = await gigaAmWorker.request({ action: "health", model }, 90_000);
      if (r.ok)
        return {
          ok: true,
          engine: "gigaam_onnx",
          model: r.model || model,
          latencyMs: r.latencyMs ?? Date.now() - startedAt,
          detail: `Локальный GigaAM ONNX готов (${r.threads ?? 2} CPU потока, int8)`,
        };
      errors.push(`GigaAM ONNX: ${r.error || "worker error"}`);
    } catch (err) {
      errors.push(`GigaAM ONNX: ${err instanceof Error ? err.message : "недоступен"}`);
    }
    if (cfg.serverSttEngine === "gigaam_onnx")
      return {
        ok: false,
        engine: "gigaam_onnx",
        model,
        latencyMs: Date.now() - startedAt,
        detail: "Локальный GigaAM ONNX недоступен (проверьте установку onnx-asr в venv)",
        error: errors.join("; "),
      };
  }
  if (wantEngine(cfg, "whisper_cpp")) {
    const cpp = await transcribeWhisperCppBuf(cfg, probeBuf, "audio/wav", "ru");
    if (!cpp.error)
      return {
        ok: true,
        engine: "whisper_cpp",
        model: path.basename(cfg.whisperCppModelPath || "whisper.cpp"),
        latencyMs: Date.now() - startedAt,
        detail: `Локальный whisper.cpp CLI готов (${path.basename(cfg.whisperCppModelPath)})`,
      };
    errors.push(`whisper.cpp: ${cpp.error}`);
  }
  return {
    ok: false,
    engine: cfg.serverSttEngine,
    model: cfg.serverSttModel || "",
    latencyMs: Date.now() - startedAt,
    detail: "Ни один серверный движок STT не доступен",
    error: errors.join("; "),
  };
}
