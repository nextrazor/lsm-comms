import type { ExchangeMailMessageDTO, SendExchangeMailAttachmentInput } from "@lsm/shared/client";

export interface MailThreadGroup {
  threadKey: string;
  messages: ExchangeMailMessageDTO[];
  latest: ExchangeMailMessageDTO;
  unreadCount: number;
  isFlagged: boolean;
  hasAttachments: boolean;
  hasHighImportance: boolean;
  participants: string[];
  participantsSummary: string;
}

export function groupMailMessagesIntoThreads(
  messages: ExchangeMailMessageDTO[],
  sort: "newest" | "oldest" = "newest",
): MailThreadGroup[] {
  const byKey = new Map<string, ExchangeMailMessageDTO[]>();
  for (const m of messages) {
    const k = m.threadKey || `msg:${m.id}`;
    const list = byKey.get(k);
    if (list) list.push(m);
    else byKey.set(k, [m]);
  }
  return [...byKey.entries()]
    .map(([threadKey, list]) => {
      const sorted = [...list].sort(
        (a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime(),
      );
      const latest = sorted[sorted.length - 1]!;
      // Build participants putting latest sender first so user immediately sees who replied last
      const seen = new Set<string>();
      const participants: string[] = [];
      const ordered = [latest, ...sorted.slice(0, -1).reverse()];
      for (const m of ordered) {
        const label = m.fromName || m.fromEmail || "Отправитель";
        if (!seen.has(label.toLowerCase())) {
          seen.add(label.toLowerCase());
          participants.push(label);
        }
      }
      const participantsSummary =
        participants.length <= 2
          ? participants.join(", ")
          : `${participants[0]}, ${participants[1]} +${participants.length - 2}`;

      return {
        threadKey,
        messages: sorted,
        latest,
        unreadCount: sorted.filter((m) => !m.isRead).length,
        isFlagged: sorted.some((m) => m.isFlagged),
        hasAttachments: sorted.some((m) => m.hasAttachments),
        hasHighImportance: sorted.some((m) => m.importance === "high"),
        participants,
        participantsSummary,
      };
    })
    .sort((a, b) => {
      const diff =
        new Date(b.latest.receivedAt).getTime() - new Date(a.latest.receivedAt).getTime();
      return sort === "oldest" ? -diff : diff;
    });
}

export function formatMailListDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "Вчера";
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(/\.$/, "");
  }
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export function formatMailCardDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `Сегодня, ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  const datePart = d
    .toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
    .replace(/\.$/, "");
  const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

export function formatAttachmentBytes(b: number): string {
  if (!b || b <= 0) return "";
  if (b < 1024) return `${b} Б`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
  return `${(b / (1024 * 1024)).toFixed(1)} МБ`;
}

export function readFileAsMailAttachment(
  file: File,
): Promise<SendExchangeMailAttachmentInput & { size: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve({
        name: file.name,
        contentType: file.type || "application/octet-stream",
        contentBase64: idx >= 0 ? result.slice(idx + 1) : result,
        size: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function readFileListAsMailAttachments(
  files: FileList | null,
  maxBytes = 10 * 1024 * 1024,
): Promise<{
  added: Array<SendExchangeMailAttachmentInput & { size: number }>;
  error: string | null;
}> {
  if (!files || files.length === 0) return { added: [], error: null };
  const added: Array<SendExchangeMailAttachmentInput & { size: number }> = [];
  let error: string | null = null;
  for (const f of Array.from(files)) {
    if (f.size > maxBytes) {
      error = `Файл «${f.name}» превышает лимит ${Math.round(maxBytes / (1024 * 1024))} МБ`;
      continue;
    }
    added.push(await readFileAsMailAttachment(f));
  }
  return { added, error };
}
