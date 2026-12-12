import {
  ChatUploadQueueManager,
  computeQueueOverallProgress,
  computeUploadJobProgress,
  type QueuedUploadMessage,
  type QueuedUploadReplyPreview,
} from "@lsm/shared/client";
import { mobileApi } from "./api";
import type { ChatMessageDTO } from "./types";

export interface MobilePickedFileInput {
  uri: string;
  name: string;
  size?: number | null;
  mimeType?: string | null;
}
export type MobileQueuedUploadMessage = QueuedUploadMessage<
  MobilePickedFileInput,
  { serverUrl: string; token: string }
>;
export interface MobileEnqueueUploadInput {
  serverUrl: string;
  token: string;
  conversationId: string;
  files: MobilePickedFileInput[];
  caption?: string;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
}
export {
  computeQueueOverallProgress as computeMobileQueueProgress,
  computeUploadJobProgress as computeMobileJobProgress,
};

const mgr = new ChatUploadQueueManager<MobilePickedFileInput, { serverUrl: string; token: string }>(
  {
    describeFile: (f) => {
      const mimeType = f.mimeType || "application/octet-stream";
      return {
        fileName: f.name || "file",
        sizeBytes: Math.max(0, f.size || 0),
        mimeType,
        isImage: mimeType.startsWith("image/"),
        isVideo: mimeType.startsWith("video/"),
      };
    },
    createPreviewUrl: (f) => f.uri,
    stageFile: (ctx, convId, file, opts) =>
      mobileApi.stageAttachment(
        ctx.serverUrl,
        ctx.token,
        convId,
        { uri: file.uri, name: file.name, type: file.mimeType || "application/octet-stream" },
        opts,
      ),
    cancelStaged: (ctx, convId, stagedId) =>
      mobileApi.cancelStagedAttachment(ctx.serverUrl, ctx.token, convId, stagedId),
    commitStaged: (ctx, convId, body, signal) =>
      mobileApi.commitStagedAttachments(ctx.serverUrl, ctx.token, convId, body, signal),
    maxConcurrentFilesPerJob: 3,
  },
);

export const mobileChatUploadQueue = {
  subscribe: (listener: () => void) => {
    let suppressSync = true;
    const unsub = mgr.subscribe(() => {
      if (!suppressSync) listener();
    });
    suppressSync = false;
    return unsub;
  },
  getSnapshot: () => mgr.getSnapshot(),
  enqueue: ({ serverUrl, token, ...rest }: MobileEnqueueUploadInput) =>
    mgr.enqueue({ ctx: { serverUrl, token }, ...rest }),
  cancelFile: (jobId: string, fileId: string) => mgr.cancelFile(jobId, fileId),
  cancelJob: (jobId: string) => mgr.cancelJob(jobId),
  cancelAll: (conversationId?: string) => mgr.cancelAll(conversationId),
  retryJob: (jobId: string) => mgr.retryJob(jobId),
  subscribeCommitted: (cb: (conversationId: string, message: ChatMessageDTO) => void) =>
    mgr.subscribeCommitted((ev) => cb(ev.conversationId, ev.message)),
};
