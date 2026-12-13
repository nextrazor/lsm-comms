import { validateExchangeServerUrl } from "@lsm/shared/client";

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
