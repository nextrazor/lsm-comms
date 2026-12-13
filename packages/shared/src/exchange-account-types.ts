import type { ExchangeAccountStatus, ExchangeAuthType } from "./types.js";

export interface ExchangeMailSettingsDTO {
  groupByConversation: boolean;
  defaultReplyAction: "reply" | "reply_all";
  includeQuoteOnReply: boolean;
  collapseQuotedText: boolean;
  defaultComposeFormat: "html" | "text";
  autoLoadExternalImages: boolean;
  readerTheme: "light" | "dark";
  markReadOnOpen: boolean;
  signatureEnabled: boolean;
  signatureText: string;
}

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
