import type { ConversationSummaryDTO } from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Share } from "react-native";
import { mobileApi } from "../api";
import { formatShortDateTime } from "../theme";
import type { TranscriptUtteranceDTO } from "../types";

export const fmtTime = (iso: string) => {
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    }
  } catch {
    /* fallback */
  }
  return iso.length >= 19 ? iso.slice(11, 19) : iso;
};

export const fmtDur = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return s < 60
    ? `${s}с`
    : s % 60 > 0
      ? `${Math.floor(s / 60)}м ${s % 60}с`
      : `${Math.floor(s / 60)}м`;
};

const pad2 = (n: number) => String(Math.floor(Math.max(0, n))).padStart(2, "0");
const fmtSrtStamp = (sec: number) =>
  `${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor(sec / 60) % 60)}:${pad2(Math.floor(sec) % 60)},${String(Math.round((sec - Math.floor(sec)) * 1000)).padStart(3, "0")}`;

async function shareTextAsFile(
  filename: string,
  content: string,
  mimeType: string,
  fallbackTitle: string,
): Promise<void> {
  let file: File | null = null;
  try {
    file = new File(Paths.cache, filename);
    file.create({ overwrite: true });
    file.write(content);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: `Экспорт ${filename}` });
      return;
    }
  } catch {
    /* fallback */
  } finally {
    try {
      file?.delete();
    } catch {
      /* ignore */
    }
  }
  await Share.share({ title: fallbackTitle, message: content }).catch(() => {});
}

export async function shareThreadAsMarkdown(
  serverUrl: string,
  token: string,
  conv: ConversationSummaryDTO,
): Promise<void> {
  const res = await mobileApi.listMessages(serverUrl, token, conv.id, { limit: 100 });
  const title = conv.title || "Диалог с Плюшкиным";
  const body = res.messages
    .filter((m) => !m.deletedAt)
    .map(
      (m) =>
        `### ${m.senderRole === "ai_agent" ? "Плюшкин" : m.senderName} (${formatShortDateTime(m.createdAt)})\n\n${m.content}`,
    )
    .join("\n\n---\n\n");
  const safeName = title.replace(/[^A-Za-zА-Яа-я0-9._-]+/g, "-").slice(0, 48) || "plushkin";
  await shareTextAsFile(`${safeName}.md`, `# ${title}\n\n${body}`, "text/markdown", title);
}

export async function exportTranscriptSegments(
  ext: "md" | "txt" | "srt",
  title: string | undefined,
  segments: TranscriptUtteranceDTO[],
): Promise<void> {
  if (segments.length === 0) return;
  const heading = title?.trim() || "Транскрипт встречи";
  let content = "";
  if (ext === "md") {
    content = `# ${heading}\n\n${segments.map((seg) => `**[${fmtTime(seg.startedAt)}] ${seg.speakerName}:** ${seg.text}`).join("\n\n")}`;
  } else if (ext === "txt") {
    content = `${heading}\n${"=".repeat(heading.length)}\n\n${segments.map((seg) => `[${fmtTime(seg.startedAt)}] ${seg.speakerName}: ${seg.text}`).join("\n")}`;
  } else {
    const baseMs = Date.parse(segments[0]?.startedAt ?? "") || Date.now();
    content = segments
      .map((seg, idx) => {
        const startSec = Math.max(0, ((Date.parse(seg.startedAt) || baseMs) - baseMs) / 1000);
        const endMs = seg.endedAt ? Date.parse(seg.endedAt) : NaN;
        const dur =
          Number.isFinite(endMs) && endMs > (Date.parse(seg.startedAt) || 0)
            ? (endMs - Date.parse(seg.startedAt)) / 1000
            : Math.max(2, seg.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
        return `${idx + 1}\n${fmtSrtStamp(startSec)} --> ${fmtSrtStamp(startSec + dur)}\n${seg.speakerName}: ${seg.text}`;
      })
      .join("\n\n");
  }
  const safeBase = heading.replace(/[^A-Za-zА-Яа-я0-9._-]+/g, "-").slice(0, 40) || "transcript";
  await shareTextAsFile(
    `${safeBase}.${ext}`,
    content,
    ext === "md" ? "text/markdown" : "text/plain",
    `${safeBase}.${ext}`,
  );
}
