import {
  type ConnectExchangeInput,
  type ExchangeAccountDTO,
  type ExchangeAuthType,
  normalizeExchangeServerUrl,
} from "@lsm/shared/client";

export { type ExchangeFormField, validateExchangeForm } from "@lsm/shared/client";

export interface ExchangeFormSnapshot {
  ewsUrl: string;
  email: string;
  username: string;
  password: string;
  authType: ExchangeAuthType;
  allowSelfSignedTls: boolean;
  pushMeetingsEnabled: boolean;
  syncCalendarEnabled: boolean;
  syncMailEnabled: boolean;
}

export function isExchangeFormDirty(
  account: ExchangeAccountDTO | null | undefined,
  userEmail: string | null | undefined,
  cur: ExchangeFormSnapshot,
): boolean {
  if (cur.password.length > 0) return true;
  if (account) {
    return (
      cur.ewsUrl !== account.ewsUrl ||
      cur.email !== account.email ||
      cur.username !== account.username ||
      cur.authType !== account.authType ||
      cur.allowSelfSignedTls !== account.allowSelfSignedTls ||
      cur.pushMeetingsEnabled !== account.pushMeetingsEnabled ||
      cur.syncCalendarEnabled !== account.syncCalendarEnabled ||
      cur.syncMailEnabled !== account.syncMailEnabled
    );
  }
  const initEmail = userEmail ?? "";
  return (
    cur.ewsUrl !== "" ||
    cur.email !== initEmail ||
    cur.username !== initEmail ||
    cur.authType !== "auto" ||
    !cur.allowSelfSignedTls ||
    !cur.pushMeetingsEnabled ||
    !cur.syncCalendarEnabled ||
    !cur.syncMailEnabled
  );
}

export function resolveExchangePreviewUrl(ewsUrl: string): string {
  try {
    return ewsUrl.trim() ? normalizeExchangeServerUrl(ewsUrl) : "";
  } catch {
    return "";
  }
}

export function buildConnectExchangePayload(cur: ExchangeFormSnapshot): ConnectExchangeInput {
  return {
    ewsUrl: cur.ewsUrl.trim(),
    email: cur.email.trim(),
    username: cur.username.trim() || cur.email.trim(),
    ...(cur.password ? { password: cur.password } : {}),
    authType: cur.authType,
    allowSelfSignedTls: cur.allowSelfSignedTls,
    pushMeetingsEnabled: cur.pushMeetingsEnabled,
    syncCalendarEnabled: cur.syncCalendarEnabled,
    syncMailEnabled: cur.syncMailEnabled,
  };
}
