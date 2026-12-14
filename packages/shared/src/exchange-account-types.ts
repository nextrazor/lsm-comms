import type { ExchangeMailSettingsDTO } from "./mail-types.js";
import type { ExchangeAccountStatus, ExchangeAuthType } from "./types.js";

interface ExchangeAccountBase {
  ewsUrl: string;
  email: string;
  authType: ExchangeAuthType;
  allowSelfSignedTls: boolean;
  syncCalendarEnabled: boolean;
  pushMeetingsEnabled: boolean;
  syncMailEnabled: boolean;
}

export interface ConnectExchangeInput extends ExchangeAccountBase {
  username?: string;
  password?: string;
}

export interface ExchangeAccountDTO extends ExchangeAccountBase {
  id: string;
  username: string;
  mailSettings: ExchangeMailSettingsDTO;
  status: ExchangeAccountStatus;
  lastError: string | null;
  lastCalendarSyncAt: string | null;
  lastMailSyncAt: string | null;
  updatedAt: string;
}
