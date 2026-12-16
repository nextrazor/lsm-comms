import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type AgentRecordingReadyWebhook,
  type AiAgentRuntimeConfigDTO,
  applyGlossaryToTranscript,
  type TranscriptUtteranceDTO,
  type UpsertMeetingInsightsInput,
} from "@lsm/shared/agent";
import { formatGlossaryForPrompt, getPlushkinConfig } from "../config-client.js";
import { connectorFetch, getApiBaseUrl, stripJsonFence } from "../lib/http-client.js";
import { runLlmCompletion } from "../llm/router.js";
import { transcribeMediaFile } from "./transcriber.js";

export interface MeetingAgentTranscriptMessage {
  id: string;
  senderName: string;
  content: string;
  createdAt: string;
}

interface GeneratedMeetingSummaryResult {
  markdown: string;
  insights: UpsertMeetingInsightsInput | null;
}

async function fetchExistingTranscript(meetingId: string): Promise<{
  title: string;
  segments: TranscriptUtteranceDTO[];
  agentMessages: MeetingAgentTranscriptMessage[];
}> {
  try {
    const res = await connectorFetch(`/meetings/${meetingId}/transcript`, { timeoutMs: 10_000 });
    if (!res.ok) return { title: "Встреча LSM.Comms", segments: [], agentMessages: [] };
    const data = (await res.json()) as {
      meeting?: { title?: string };
      segments?: TranscriptUtteranceDTO[];
      agentMessages?: MeetingAgentTranscriptMessage[];
    };
    return {
      title: data.meeting?.title || "Встреча LSM.Comms",
      segments: data.segments ?? [],
      agentMessages: data.agentMessages ?? [],
    };
  } catch {
    return { title: "Встреча LSM.Comms", segments: [], agentMessages: [] };
  }
}

export function resolveRecordingDownloadUrl(downloadUrl: string): string {
  try {
    const parsed = new URL(downloadUrl);
    if (parsed.pathname.includes("/api/v1/connector/recordings/")) {
      return `${getApiBaseUrl()}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    /* keep original URL */
  }
  return downloadUrl;
}

async function postSummaryToMeeting(input: {
  meetingId: string;
  content: string;
  transcriptText?: string;
  insights?: UpsertMeetingInsightsInput | null;
  source: "recording_postprocess" | "transcript_summary";
}): Promise<void> {
  const res = await connectorFetch(`/meetings/${input.meetingId}/summary`, {
    method: "POST",
    body: {
      content: input.content,
      transcriptText: input.transcriptText,
      ...(input.insights ? { insights: input.insights } : {}),
      source: input.source,
    },
    timeoutMs: 20_000,
  });
  if (!res.ok)
    throw new Error(
      `Failed to post summary HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 180)}`,
    );
}

export async function pushInsightsBySessionId(
  sessionId: string,
  insights: UpsertMeetingInsightsInput,
  bearerToken?: string | null,
): Promise<void> {
  try {
    await connectorFetch(`/sessions/${encodeURIComponent(sessionId)}/insights`, {
      method: "PUT",
      bearerToken,
      timeoutMs: 10_000,
      body: {
        summary: insights.summary.slice(0, 16_000),
        decisions: insights.decisions.slice(0, 100),
        actionItems: insights.actionItems.slice(0, 100),
        openQuestions: insights.openQuestions.slice(0, 100),
      },
    });
  } catch {}
}

export function normalizeInsights(raw: unknown): UpsertMeetingInsightsInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  const strList = (v: unknown) =>
    Array.isArray(v)
      ? v
          .map((x) => String(x ?? "").trim())
          .filter(Boolean)
          .slice(0, 100)
      : [];
  const decisions = strList(obj.decisions);
  const openQuestions = strList(obj.openQuestions);
  const actionItems = Array.isArray(obj.actionItems)
    ? obj.actionItems
        .map((item) => {
          if (typeof item === "string")
            return item.trim()
              ? { text: item.trim().slice(0, 1000), status: "open" as const }
              : null;
          if (!item || typeof item !== "object") return null;
          const r = item as Record<string, unknown>;
          const text = typeof r.text === "string" ? r.text.trim() : "";
          return text
            ? {
                ...(typeof r.id === "string" && r.id.trim()
                  ? { id: r.id.trim().slice(0, 128) }
                  : {}),
                text: text.slice(0, 1000),
                assigneeName:
                  typeof r.assigneeName === "string" && r.assigneeName.trim()
                    ? r.assigneeName.trim().slice(0, 160)
                    : null,
                dueDate:
                  typeof r.dueDate === "string" && r.dueDate.trim()
                    ? r.dueDate.trim().slice(0, 64)
                    : null,
                status: r.status === "done" ? ("done" as const) : ("open" as const),
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 100)
    : [];
  return !summary && !decisions.length && !actionItems.length && !openQuestions.length
    ? null
    : { summary, decisions, actionItems, openQuestions };
}

function formatInsightsMd(
  title: string,
  ins: UpsertMeetingInsightsInput,
  agentName: string,
): string {
  const sec: string[] = [`### Итоговое саммари встречи «${title}» (${agentName})`];
  if (ins.summary) sec.push("", "**Резюме:**", ins.summary);
  if (ins.decisions.length)
    sec.push("", "**Принятые решения:**", ...ins.decisions.map((d) => `- ${d}`));
  if (ins.actionItems.length) {
    sec.push(
      "",
      "**Задачи / Action Items:**",
      ...ins.actionItems.map((i) => {
        const meta = [
          i.assigneeName ? `ответственный: ${i.assigneeName}` : null,
          i.dueDate ? `срок: ${i.dueDate}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        return meta ? `- [ ] ${i.text} _(${meta})_` : `- [ ] ${i.text}`;
      }),
    );
  }
  if (ins.openQuestions.length)
    sec.push("", "**Открытые вопросы:**", ...ins.openQuestions.map((q) => `- ${q}`));
  return sec.join("\n");
}

export function buildCombinedMeetingTranscript(input: {
  clientSegments: TranscriptUtteranceDTO[];
  agentMessages?: MeetingAgentTranscriptMessage[];
  recordingTranscript?: string | null;
  glossary?: AiAgentRuntimeConfigDTO["glossary"];
}): string {
  const entries: Array<{ ts: number; line: string }> = [];
  for (const s of input.clientSegments) {
    const iso = s.startedAt || s.createdAt;
    const text = applyGlossaryToTranscript(s.text, input.glossary).trim();
    if (!text) continue;
    entries.push({
      ts: Date.parse(iso) || 0,
      line: `[${iso.slice(11, 19)}] ${s.speakerName}: ${text}`,
    });
  }
  for (const m of input.agentMessages ?? []) {
    const text = m.content.trim().replace(/\s+/g, " ").slice(0, 1200);
    if (!text) continue;
    entries.push({
      ts: Date.parse(m.createdAt) || 0,
      line: `[${m.createdAt.slice(11, 19)}] ${m.senderName} (ИИ-ассистент): ${text}`,
    });
  }
  entries.sort((a, b) => a.ts - b.ts);

  const parts: string[] = [];
  if (entries.length) {
    parts.push(
      "=== Ход обсуждения (участники и ИИ-ассистент) ===",
      entries.map((e) => e.line).join("\n"),
    );
  }
  if (input.recordingTranscript) {
    parts.push(
      "=== Транскрипт записи встречи (серверный локальный STT) ===",
      applyGlossaryToTranscript(input.recordingTranscript, input.glossary),
    );
  }
  return parts.join("\n\n").trim();
}

async function generateMeetingSummaryAndInsights(input: {
  cfg: AiAgentRuntimeConfigDTO;
  meetingId?: string;
  meetingTitle: string;
  clientSegments: TranscriptUtteranceDTO[];
  agentMessages?: MeetingAgentTranscriptMessage[];
  recordingTranscript: string | null;
  recordingMeta?: { mode: string; durationSec: number | null; sttEngine: string };
}): Promise<GeneratedMeetingSummaryResult> {
  const combined = buildCombinedMeetingTranscript({
    clientSegments: input.clientSegments,
    agentMessages: input.agentMessages,
    recordingTranscript: input.recordingTranscript,
    glossary: input.cfg.glossary,
  });

  if (!combined) {
    return {
      markdown: [
        `### Постобработка записи встречи «${input.meetingTitle}» (${input.cfg.agentName})`,
        `- Запись получена (${input.recordingMeta?.mode ?? "audio"}, длительность: ${input.recordingMeta?.durationSec ? `${input.recordingMeta.durationSec} сек.` : "н/д"}).`,
        "- Речевой транскрипт пуст: не накопились клиентские реплики и не настроен серверный локальный STT (`whisper.cpp` / локальный Whisper API).",
        "- Настройте путь к модели `whisper.cpp` или URL локального Whisper-сервера в Админ-панели → «ИИ-агент Плюшкин».",
      ].join("\n"),
      insights: null,
    };
  }

  const messages = [
    {
      role: "system" as const,
      content: [
        `Ты — корпоративный ИИ-ассистент ${input.cfg.agentName}. Сформируй итоговое саммари встречи на русском строго в JSON без markdown-обёртки:`,
        '{"summary":"Краткое резюме (2-5 предложений)","decisions":["решение"],"actionItems":[{"text":"задача","assigneeName":"Имя или null","dueDate":"срок или null"}],"openQuestions":["вопрос"]}',
        "Опирайся на факты из единого транскрипта, включая реплики участников И ответы/действия ИИ-ассистента.",
        "Не заноси вопрос в openQuestions, если ассистент или участник уже дал на него полный ответ в ходе встречи.",
        "Формулируй JSON компактно и полностью, не обрывая текст.",
        formatGlossaryForPrompt(input.cfg.glossary),
        input.cfg.systemPromptExtra || "",
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      role: "user" as const,
      content: `Сформируй структурированное итоговое саммари встречи «${input.meetingTitle}».\n\n${combined.slice(0, 100_000)}`,
    },
  ];
  let comp = await runLlmCompletion({
    config: input.cfg,
    jsonMode: true,
    maxTokens: 4096,
    timeoutMs: 60_000,
    usageContext: { operation: "post_process", callSessionId: input.meetingId },
    messages,
  });
  if (comp.truncated) {
    comp = await runLlmCompletion({
      config: input.cfg,
      jsonMode: true,
      maxTokens: 8192,
      timeoutMs: 75_000,
      usageContext: { operation: "post_process", callSessionId: input.meetingId },
      messages,
    });
  }
  const agentCount = input.agentMessages?.length ?? 0;
  const statsLabel = agentCount
    ? `${input.clientSegments.length} репликам участников и ${agentCount} ответам ИИ`
    : `${input.clientSegments.length} репликам участников`;
  const footer = input.recordingMeta
    ? `\n\n_Режим постобработки: запись ${input.recordingMeta.mode}, STT: ${input.recordingMeta.sttEngine}, реплик участников: ${input.clientSegments.length}${agentCount ? `, ответов ИИ: ${agentCount}` : ""}, LLM: ${comp.providerUsed}/${comp.modelUsed}._`
    : `\n\n_Саммари по ${statsLabel} (LLM: ${comp.providerUsed}/${comp.modelUsed})._`;

  let parsed: UpsertMeetingInsightsInput | null = null;
  try {
    parsed = normalizeInsights(JSON.parse(stripJsonFence(comp.content)));
  } catch {}
  return parsed
    ? {
        markdown: `${formatInsightsMd(input.meetingTitle, parsed, input.cfg.agentName)}${footer}`,
        insights: parsed,
      }
    : {
        markdown: `${comp.content}${footer}`,
        insights: {
          summary: comp.content.trim().slice(0, 15_000),
          decisions: [],
          actionItems: [],
          openQuestions: [],
        },
      };
}

export async function processRecordingReadyWebhook(
  payload: AgentRecordingReadyWebhook,
  knownSessionId?: string | null,
): Promise<void> {
  const cfg = await getPlushkinConfig(true);
  const existing = await fetchExistingTranscript(payload.meetingId);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "plushkin-rec-"));
  let recordingTranscript: string | null = null;
  let sttEngine = "client_only";
  try {
    const ext = payload.s3Key.endsWith(".ogg")
      ? "ogg"
      : payload.mode === "audio_only" || payload.s3Key.endsWith(".mp3")
        ? "mp3"
        : "mp4";
    const mediaPath = path.join(tmpDir, `recording.${ext}`);
    const downloadUrl = resolveRecordingDownloadUrl(payload.downloadUrl);
    const dlRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(300_000) });
    if (dlRes.ok && dlRes.body) {
      await pipeline(
        Readable.fromWeb(dlRes.body as unknown as import("node:stream/web").ReadableStream),
        createWriteStream(mediaPath),
      );
      const stt = await transcribeMediaFile(cfg, mediaPath, tmpDir);
      recordingTranscript = stt.text;
      sttEngine = stt.engineUsed;
    } else {
      console.warn(
        `[plushkin:postprocess] Recording download HTTP ${dlRes.status} for ${payload.recordingId}`,
      );
    }
  } catch (err) {
    console.warn("[plushkin:postprocess] Recording download/STT error:", err);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  const { markdown, insights } = await generateMeetingSummaryAndInsights({
    cfg,
    meetingId: payload.meetingId,
    meetingTitle: existing.title,
    clientSegments: existing.segments,
    agentMessages: existing.agentMessages,
    recordingTranscript,
    recordingMeta: { mode: payload.mode, durationSec: payload.durationSec, sttEngine },
  });
  await postSummaryToMeeting({
    meetingId: payload.meetingId,
    content: markdown,
    transcriptText: recordingTranscript ?? undefined,
    insights,
    source: "recording_postprocess",
  });
  if (knownSessionId && insights) await pushInsightsBySessionId(knownSessionId, insights);
}

export async function processCallEndedSummaryIfApplicable(input: {
  meetingId: string;
  meetingTitle: string;
  recordingCount: number;
  wasActiveMode: boolean;
  knownSessionId?: string | null;
  autoGenerateSummary?: boolean;
}): Promise<boolean> {
  const cfg = await getPlushkinConfig();
  if (input.autoGenerateSummary === false) return false;
  if (
    input.recordingCount > 0 ||
    (!input.autoGenerateSummary && !input.wasActiveMode && cfg.postProcessOnlyIfRecorded)
  )
    return false;
  const existing = await fetchExistingTranscript(input.meetingId);
  if (!existing.segments.length && !existing.agentMessages.length) return false;
  const { markdown, insights } = await generateMeetingSummaryAndInsights({
    cfg,
    meetingId: input.meetingId,
    meetingTitle: input.meetingTitle || existing.title,
    clientSegments: existing.segments,
    agentMessages: existing.agentMessages,
    recordingTranscript: null,
  });
  await postSummaryToMeeting({
    meetingId: input.meetingId,
    content: markdown,
    insights,
    source: "transcript_summary",
  });
  if (input.knownSessionId && insights)
    await pushInsightsBySessionId(input.knownSessionId, insights);
  return true;
}
