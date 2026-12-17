import { z } from "zod";

const uuidSchema = z.string().uuid();
const bool = () => z.boolean();
const str = (min: number, max: number) => z.string().trim().min(min).max(max);
const email = () => z.string().trim().email().max(200);

export const mailSignatureSchema = z.object({
  id: str(1, 80),
  name: str(1, 80),
  html: z.string().max(250_000).default(""),
  isHtml: bool().default(true),
});

export const exchangeMailSettingsSchema = z.object({
  groupByConversation: bool().default(true),
  defaultReplyAction: z.enum(["reply", "reply_all"]).default("reply"),
  includeQuoteOnReply: bool().default(true),
  collapseQuotedText: bool().default(true),
  defaultComposeFormat: z.enum(["html", "text"]).default("html"),
  autoLoadExternalImages: bool().default(false),
  readerTheme: z.enum(["auto", "light", "dark"]).default("auto"),
  markReadOnOpen: bool().default(true),
  signatureEnabled: bool().default(false),
  signatureText: z.string().max(250_000).default(""),
  signatureIsHtml: bool().default(false),
  signatures: z.array(mailSignatureSchema).max(10).optional(),
  defaultNewSignatureId: z.string().max(80).nullable().optional(),
  defaultReplySignatureId: z.string().max(80).nullable().optional(),
  undoSendSeconds: z.number().int().min(0).max(15).default(0),
  trustedImageSenders: z.array(email()).max(200).optional(),
  listDensity: z.enum(["comfortable", "compact"]).optional(),
});

export const sendExchangeMailAttachmentSchema = z.object({
  name: str(1, 255),
  contentType: str(1, 150).default("application/octet-stream"),
  contentBase64: z
    .string()
    .min(1)
    .max(14_000_000)
    .regex(/^[A-Za-z0-9+/=\r\n]+$/, "Некорректные base64-данные вложения"),
  isInline: bool().optional(),
  contentId: str(1, 255).optional(),
});

export const exchangeOofSettingsSchema = z
  .object({
    state: z.enum(["Disabled", "Enabled", "Scheduled"]),
    startTime: z.string().datetime().nullable().optional(),
    endTime: z.string().datetime().nullable().optional(),
    internalReply: z.string().max(4000).default(""),
    externalReply: z.string().max(4000).default(""),
  })
  .superRefine((d, ctx) => {
    if (d.state === "Scheduled") {
      if (!d.startTime || !d.endTime) {
        ctx.addIssue({
          code: "custom",
          message: "Для автоответа по расписанию укажите даты начала и окончания",
        });
        return;
      }
      if (Date.parse(d.endTime) <= Date.parse(d.startTime)) {
        ctx.addIssue({
          code: "custom",
          message: "Дата окончания должна быть позже даты начала",
        });
      }
    }
  });

export const setExchangeMailCategoriesSchema = z.object({
  categories: z.array(str(1, 40)).max(10),
});

export const rsvpExchangeMailInviteSchema = z.object({
  response: z.enum(["accept", "tentative", "decline"]),
});

export const forwardExchangeMailAttachmentRefSchema = z.object({
  messageId: uuidSchema,
  attachmentId: str(1, 512),
  name: str(1, 255),
  contentType: str(1, 150).default("application/octet-stream"),
});

export const exchangeMailFilterSchema = z.enum(["all", "unread", "flagged", "attachments"]);
export const exchangeMailSortSchema = z.enum(["newest", "oldest"]);

export const flagExchangeMailSchema = z.object({
  isFlagged: bool(),
});

export const markExchangeMailThreadReadSchema = z.object({
  threadKey: str(1, 300).optional(),
  conversationId: str(1, 500).optional(),
  isRead: bool(),
});

export const bulkExchangeMailActionSchema = z.object({
  ids: z.array(uuidSchema).min(1).max(200),
  threadKeys: z.array(str(1, 300)).max(200).optional(),
  scopeFolder: str(1, 160).optional(),
  action: z.enum(["read", "unread", "flag", "unflag", "move", "delete"]),
  targetFolder: str(1, 160).optional(),
});

export const searchServerExchangeMailSchema = z.object({
  q: str(1, 200),
  folder: str(1, 160).optional(),
  limit: z.number().int().min(10).max(100).default(40),
});

export const loadMoreExchangeMailSchema = z.object({
  folder: str(1, 160).default("inbox"),
  offset: z.number().int().min(0).max(50_000).optional(),
  limit: z.number().int().min(10).max(100).default(50),
});

export const markFolderReadAllSchema = z.object({
  folder: str(1, 160),
});

export const emptyMailFolderSchema = z.object({
  folder: z.enum(["deleteditems", "junkemail"]),
});
