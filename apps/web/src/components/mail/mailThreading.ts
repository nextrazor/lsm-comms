import type { ExchangeMailMessageDTO } from "@lsm/shared";

interface MailThreadGroup {
  threadKey: string;
  messages: ExchangeMailMessageDTO[];
  latest: ExchangeMailMessageDTO;
  unreadCount: number;
  hasAttachments: boolean;
  participants: string[];
}

export function groupMailMessagesIntoThreads(
  messages: ExchangeMailMessageDTO[],
): MailThreadGroup[] {
  const byKey = new Map<string, ExchangeMailMessageDTO[]>();
  for (const m of messages) {
    const k = m.threadKey || `msg:${m.id}`;
    byKey.set(k, [...(byKey.get(k) ?? []), m]);
  }
  return [...byKey.entries()]
    .map(([threadKey, list]) => {
      const sorted = [...list].sort(
        (a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime(),
      );
      const seen = new Set<string>();
      const participants: string[] = [];
      for (const m of sorted) {
        const l = m.fromName || m.fromEmail || "Отправитель";
        if (!seen.has(l.toLowerCase())) {
          seen.add(l.toLowerCase());
          participants.push(l);
        }
      }
      return {
        threadKey,
        messages: sorted,
        latest: sorted[sorted.length - 1]!,
        unreadCount: sorted.filter((m) => !m.isRead).length,
        hasAttachments: sorted.some((m) => m.hasAttachments),
        participants,
      };
    })
    .sort(
      (a, b) => new Date(b.latest.receivedAt).getTime() - new Date(a.latest.receivedAt).getTime(),
    );
}
