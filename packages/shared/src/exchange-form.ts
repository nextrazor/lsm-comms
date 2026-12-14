import { validateExchangeServerUrl } from "./constants.js";

export type ExchangeFormField = "ewsUrl" | "email" | "password";

export interface ExchangeFormValidationInput {
  ewsUrl: string;
  email: string;
  password: string;
  hasExistingAccount: boolean;
}

export type ExchangeFormValidationResult =
  | { ok: true }
  | { ok: false; field: ExchangeFormField; message: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateExchangeForm(
  input: ExchangeFormValidationInput,
): ExchangeFormValidationResult {
  const urlRes = validateExchangeServerUrl(input.ewsUrl);
  if (!urlRes.ok) {
    return { ok: false, field: "ewsUrl", message: urlRes.error };
  }
  const cleanEmail = input.email.trim();
  if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
    return {
      ok: false,
      field: "email",
      message: "Укажите корректный корпоративный email (например, ivanov@company.ru)",
    };
  }
  if (!input.hasExistingAccount && !input.password) {
    return {
      ok: false,
      field: "password",
      message: "Введите пароль от учётной записи Exchange",
    };
  }
  return { ok: true };
}

export function buildExchangeMailAttachmentUrl(
  baseUrl: string,
  messageId: string,
  attachmentId: string,
  opts?: { token?: string | null; download?: boolean },
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const path = `${base}/api/v1/exchange/mail/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;
  const params = new URLSearchParams();
  if (opts?.token) params.set("token", opts.token);
  if (opts?.download) params.set("download", "1");
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function buildExchangeMailEmlUrl(
  baseUrl: string,
  messageId: string,
  token?: string | null,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const path = `${base}/api/v1/exchange/mail/${encodeURIComponent(messageId)}/eml`;
  return token ? `${path}?token=${encodeURIComponent(token)}` : path;
}
