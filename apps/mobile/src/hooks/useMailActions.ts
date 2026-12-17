import {
  type BulkExchangeMailAction,
  type buildDraftComposeInitial,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  formatBulkMailToastLabel,
  getAttachmentCidLookupKeys,
  resolveMailFolderName,
  restoreComposeInitialFromPayload,
  type SendExchangeMailInput,
  selectCidInlineAttachments,
  toSafeAttachmentCacheKey,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from "react";
import { Alert } from "react-native";
import { buildExchangeMailAttachmentUrl, buildExchangeMailEmlUrl, mobileApi } from "../api";
import { saveRemoteFileToDevice } from "../lib/mobileFileShare";
import { hapticSuccess } from "../ui";

export type MailComposeInitial = NonNullable<ReturnType<typeof buildDraftComposeInitial>>;

export interface MailUndoToastState {
  id: number;
  label: string;
  expiresAt?: number;
  undo?: () => Promise<void>;
}

export async function hydrateDraftCids(
  serverUrl: string,
  token: string,
  msg: ExchangeMailMessageDTO,
  base: MailComposeInitial,
): Promise<MailComposeInitial> {
  if (!base.bodyHtml || !/cid:/i.test(base.bodyHtml)) return base;
  const inlineAtts = selectCidInlineAttachments(msg.attachments ?? [], base.bodyHtml);
  if (inlineAtts.length === 0) return base;
  let html = base.bodyHtml;
  await Promise.all(
    inlineAtts.map(async (att) => {
      try {
        const url = buildExchangeMailAttachmentUrl(
          serverUrl,
          msg.id,
          att.attachmentId,
          token,
          false,
        );
        const safeName = `cid-${msg.id.slice(-8)}-${toSafeAttachmentCacheKey(att.attachmentId)}`;
        const target = new File(Paths.cache, safeName);
        const dl = await File.downloadFileAsync(url, target, {
          idempotent: true,
          headers: { Authorization: `Bearer ${token}` },
        });
        const b64 = await dl.base64();
        const ct = att.contentType?.toLowerCase().startsWith("image/")
          ? att.contentType
          : "image/png";
        const dataUrl = `data:${ct};base64,${b64}`;
        for (const rawKey of getAttachmentCidLookupKeys(att)) {
          const cidKey = rawKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          html = html.replace(new RegExp(`cid:<?${cidKey}>?`, "gi"), dataUrl);
          const encodedKey = encodeURIComponent(rawKey).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (encodedKey !== cidKey) {
            html = html.replace(new RegExp(`cid:<?${encodedKey}>?`, "gi"), dataUrl);
          }
        }
      } catch {
        // Keep original cid
      }
    }),
  );
  return { ...base, bodyHtml: html };
}

interface UseMailActionsOpts {
  serverUrl: string;
  token: string | null;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  settings: ExchangeMailSettingsDTO;
  selectedMessage: ExchangeMailMessageDTO | null;
  setMessages: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setSelectedMessage: Dispatch<SetStateAction<ExchangeMailMessageDTO | null>>;
  setSelectedThread: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setUnreadInboxCount: Dispatch<SetStateAction<number>>;
  setFlaggedCount: Dispatch<SetStateAction<number>>;
  setSending: Dispatch<SetStateAction<boolean>>;
  setComposeOpen: Dispatch<SetStateAction<boolean>>;
  setComposeInitial: Dispatch<SetStateAction<MailComposeInitial | null>>;
  setPendingSendToast: Dispatch<SetStateAction<MailUndoToastState | null>>;
  showUndoToast: (label: string, undo?: () => Promise<void>, durationMs?: number) => void;
  fetchFoldersAndScheduled: () => Promise<void>;
  refresh: () => Promise<void>;
  onError?: (msg: string) => void;
  onToast?: (msg: string) => void;
}

export function useMailActions(opts: UseMailActionsOpts) {
  const {
    serverUrl,
    token,
    folder,
    folders,
    settings,
    selectedMessage,
    setMessages,
    setSelectedMessage,
    setSelectedThread,
    setUnreadInboxCount,
    setFlaggedCount,
    setSending,
    setComposeOpen,
    setComposeInitial,
    setPendingSendToast,
    showUndoToast,
    fetchFoldersAndScheduled,
    refresh,
    onError,
    onToast,
  } = opts;

  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const patchMsgInState = useCallback(
    (msgId: string, updated: ExchangeMailMessageDTO) => {
      setMessages((cur) => cur.map((m) => (m.id === msgId ? updated : m)));
      setSelectedThread((cur) => cur.map((m) => (m.id === msgId ? updated : m)));
      if (selectedMessage?.id === msgId) setSelectedMessage(updated);
    },
    [selectedMessage?.id, setMessages, setSelectedMessage, setSelectedThread],
  );

  const toggleRead = useCallback(
    async (msg: ExchangeMailMessageDTO, nextRead?: boolean) => {
      if (!token) return;
      const isRead = nextRead ?? !msg.isRead;
      try {
        const res = await mobileApi.markExchangeMailRead(serverUrl, token, msg.id, isRead);
        patchMsgInState(msg.id, res.message);
        void fetchFoldersAndScheduled();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось обновить статус прочтения");
      }
    },
    [fetchFoldersAndScheduled, onError, patchMsgInState, serverUrl, token],
  );

  const toggleFlag = useCallback(
    async (msg: ExchangeMailMessageDTO, nextFlag?: boolean) => {
      if (!token) return;
      const isFlagged = nextFlag ?? !msg.isFlagged;
      try {
        const res = await mobileApi.flagExchangeMail(serverUrl, token, msg.id, isFlagged);
        setFlaggedCount(res.flaggedCount);
        patchMsgInState(msg.id, res.message);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось обновить флажок");
      }
    },
    [onError, patchMsgInState, serverUrl, setFlaggedCount, token],
  );

  const moveMessage = useCallback(
    async (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => {
      if (!token) return;
      const prevFolder = msg.folder;
      try {
        await mobileApi.moveExchangeMailMessage(serverUrl, token, msg.id, targetFolder);
        if (selectedMessage?.id === msg.id) setSelectedMessage(null);
        await refresh();
        const destName = resolveMailFolderName(folders, targetFolder);
        showUndoToast(`Перемещено в «${destName}»`, async () => {
          await mobileApi.moveExchangeMailMessage(serverUrl, token, msg.id, prevFolder);
          await refresh();
        });
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось переместить письмо");
      }
    },
    [
      folders,
      onError,
      refresh,
      selectedMessage?.id,
      serverUrl,
      setSelectedMessage,
      showUndoToast,
      token,
    ],
  );

  const deleteMessage = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      const prevFolder = msg.folder;
      try {
        const res = await mobileApi.deleteExchangeMailMessage(serverUrl, token, msg.id);
        if (selectedMessage?.id === msg.id) setSelectedMessage(null);
        await refresh();
        if (!res.hardDeleted) {
          showUndoToast("Письмо перемещено в корзину", async () => {
            await mobileApi.moveExchangeMailMessage(serverUrl, token, msg.id, prevFolder);
            await refresh();
          });
        } else {
          onToast?.("Письмо удалено навсегда");
        }
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось удалить письмо");
      }
    },
    [
      onError,
      onToast,
      refresh,
      selectedMessage?.id,
      serverUrl,
      setSelectedMessage,
      showUndoToast,
      token,
    ],
  );

  const bulkAction = useCallback(
    async (
      action: BulkExchangeMailAction,
      ids: string[],
      threadKeys?: string[],
      targetFolder?: ExchangeMailFolder,
    ) => {
      if (!token || ids.length === 0) return;
      try {
        const res = await mobileApi.bulkExchangeMailAction(serverUrl, token, {
          ids,
          threadKeys,
          scopeFolder: folder,
          action,
          targetFolder,
        });
        setUnreadInboxCount(res.unreadInboxCount);
        setFlaggedCount(res.flaggedCount);
        const destName = resolveMailFolderName(folders, targetFolder);
        const label = formatBulkMailToastLabel({
          action,
          mailFolder: folder,
          updatedCount: res.updatedCount,
          destName,
          syncedToServer: res.syncedToServer,
        });
        const moved = res.movedItems ?? [];
        if (
          moved.length > 0 &&
          (action === "move" || (action === "delete" && folder !== "deleteditems"))
        ) {
          showUndoToast(label, async () => {
            const byPrev = new Map<string, string[]>();
            for (const m of moved) {
              byPrev.set(m.prevFolder, [...(byPrev.get(m.prevFolder) ?? []), m.id]);
            }
            for (const [prevF, groupIds] of byPrev.entries()) {
              await mobileApi.bulkExchangeMailAction(serverUrl, token, {
                ids: groupIds,
                action: "move",
                targetFolder: prevF,
              });
            }
            await refresh();
          });
        } else {
          onToast?.(label);
        }
        await refresh();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Массовое действие не выполнено");
      }
    },
    [
      folder,
      folders,
      onError,
      onToast,
      refresh,
      serverUrl,
      setFlaggedCount,
      setUnreadInboxCount,
      showUndoToast,
      token,
    ],
  );

  const setCategories = useCallback(
    async (messageId: string, categories: string[]) => {
      if (!token) return;
      const res = await mobileApi.setExchangeMailCategories(
        serverUrl,
        token,
        messageId,
        categories,
      );
      patchMsgInState(messageId, res.message);
    },
    [patchMsgInState, serverUrl, token],
  );

  const rsvpInvite = useCallback(
    async (messageId: string, response: "accept" | "tentative" | "decline") => {
      if (!token) return;
      const res = await mobileApi.rsvpExchangeMailInvite(serverUrl, token, messageId, response);
      const patch = (m: ExchangeMailMessageDTO) =>
        m.id === messageId && res.meetingInvite ? { ...m, meetingInvite: res.meetingInvite } : m;
      setMessages((cur) => cur.map(patch));
      setSelectedThread((cur) => cur.map(patch));
      setSelectedMessage((cur) => (cur ? patch(cur) : null));
      hapticSuccess();
      return res;
    },
    [serverUrl, setMessages, setSelectedMessage, setSelectedThread, token],
  );

  const executeSend = useCallback(
    async (payload: SendExchangeMailInput) => {
      if (!token) throw new Error("Требуется авторизация");
      setSending(true);
      try {
        const res = await mobileApi.sendExchangeMail(serverUrl, token, payload);
        if (!payload.saveAsDraft) {
          hapticSuccess();
          onToast?.(
            payload.scheduledAt ? "Отложенная отправка запланирована" : "Письмо отправлено",
          );
          setComposeOpen(false);
          setComposeInitial(null);
        }
        await refresh();
        return res;
      } finally {
        setSending(false);
      }
    },
    [onToast, refresh, serverUrl, setComposeInitial, setComposeOpen, setSending, token],
  );

  const sendMailWithUndo = useCallback(
    async (payload: SendExchangeMailInput) => {
      const delaySec = settings.undoSendSeconds ?? 0;
      if (payload.saveAsDraft || payload.scheduledAt || delaySec <= 0) {
        return executeSend(payload);
      }
      setComposeOpen(false);
      const id = Date.now() + Math.random();
      const delayMs = delaySec * 1000;
      let cancelled = false;
      const timer = setTimeout(() => {
        pendingTimersRef.current.delete(timer);
        setPendingSendToast((cur) => (cur?.id === id ? null : cur));
        if (!cancelled) {
          void executeSend(payload).catch((err) => {
            onError?.(err instanceof Error ? err.message : "Не удалось отправить письмо");
          });
        }
      }, delayMs);
      pendingTimersRef.current.add(timer);
      setPendingSendToast({
        id,
        label: "Письмо отправляется...",
        expiresAt: Date.now() + delayMs,
        undo: async () => {
          cancelled = true;
          clearTimeout(timer);
          pendingTimersRef.current.delete(timer);
          setPendingSendToast(null);
          setComposeInitial(restoreComposeInitialFromPayload(payload));
          setComposeOpen(true);
        },
      });
      return undefined;
    },
    [
      executeSend,
      onError,
      setComposeInitial,
      setComposeOpen,
      setPendingSendToast,
      settings.undoSendSeconds,
    ],
  );

  const shareAttachment = useCallback(
    async (messageId: string, att: ExchangeMailAttachmentDTO) => {
      if (!token) return;
      const url = buildExchangeMailAttachmentUrl(
        serverUrl,
        messageId,
        att.attachmentId,
        token,
        true,
      );
      const res = await saveRemoteFileToDevice(url, att.name || "attachment", {
        mimeType: att.contentType || undefined,
        headers: { Authorization: `Bearer ${token}` },
        cachePrefix: `mail-${messageId.slice(-6)}-`,
      });
      if (res.status === "saved") {
        Alert.alert("Файл сохранён", `${res.fileName} сохранён на устройство.`);
      }
    },
    [serverUrl, token],
  );

  const shareEml = useCallback(
    async (messageId: string, subject: string) => {
      if (!token) return;
      const url = buildExchangeMailEmlUrl(serverUrl, messageId, token);
      const res = await saveRemoteFileToDevice(url, `${subject || "message"}.eml`, {
        mimeType: "message/rfc822",
        headers: { Authorization: `Bearer ${token}` },
        cachePrefix: `eml-${messageId.slice(-8)}-`,
      });
      if (res.status === "saved") {
        Alert.alert("Файл сохранён", `${res.fileName} сохранён на устройство.`);
      }
    },
    [serverUrl, token],
  );

  return {
    toggleRead,
    toggleFlag,
    moveMessage,
    deleteMessage,
    bulkAction,
    setCategories,
    rsvpInvite,
    sendMailWithUndo,
    shareAttachment,
    shareEml,
  };
}
