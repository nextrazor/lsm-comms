import type {
  ExchangeEmailAddressDTO,
  ExchangeMailFolder,
  ExchangeMailMessageDTO,
  SendExchangeMailAttachmentInput,
} from "@lsm/shared/client";

export function needsBulkHardDeleteConfirm(
  folder: ExchangeMailFolder,
  messages: ExchangeMailMessageDTO[],
  ids: string[],
): boolean {
  return (
    folder === "deleteditems" ||
    messages.some((m) => ids.includes(m.id) && m.folder === "deleteditems")
  );
}

export function extractRecentMailContacts(
  messages: ExchangeMailMessageDTO[],
): ExchangeEmailAddressDTO[] {
  const map = new Map<string, ExchangeEmailAddressDTO>();
  for (const m of messages) {
    if (m.fromEmail && !map.has(m.fromEmail.toLowerCase())) {
      map.set(m.fromEmail.toLowerCase(), { name: m.fromName || m.fromEmail, email: m.fromEmail });
    }
    for (const r of [...m.toRecipients, ...m.ccRecipients]) {
      if (r.email && !map.has(r.email.toLowerCase())) map.set(r.email.toLowerCase(), r);
    }
  }
  return [...map.values()];
}

export {
  formatAttachmentBytes,
  formatMailCardDate,
  formatMailListDate,
  groupMailMessagesIntoThreads,
} from "@lsm/shared/client";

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
