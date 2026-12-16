import type { ChatMessageDTO, MessageFormatDTO, ReplyPreviewDTO } from "@lsm/shared/client";
import { lazy, type RefObject, Suspense } from "react";
import type { PhotoUploadQuality } from "../../lib/imageUpload";
import type { MessageComposerHandle } from "./MessageComposer";
import { MessageSelectionQuoteBar } from "./MessageSelectionQuoteBar";
import type { RichMessageSubmitPayload } from "./RichMessageEditorTypes";

const AttachmentComposerModal = lazy(() =>
  import("../AttachmentComposerModal").then((m) => ({ default: m.AttachmentComposerModal })),
);
const RichMessageEditorModal = lazy(() =>
  import("./RichMessageEditorModal").then((m) => ({ default: m.RichMessageEditorModal })),
);

export interface RichEditorSeed {
  text: string;
  files: File[];
}

export interface ChatRichOverlaysProps {
  listRef: RefObject<HTMLElement | null>;
  messages: readonly ChatMessageDTO[];
  token: string;
  canPost: boolean;
  sending: boolean;
  pendingFiles: File[];
  captionSeed: string;
  onAddPendingFiles: (extra: File[]) => void;
  onRemovePendingFile: (index: number) => void;
  onClearPendingFiles: () => void;
  richEditorSeed: RichEditorSeed | null;
  onOpenRichEditor: (seed: RichEditorSeed) => void;
  onCloseRichEditor: () => void;
  replyTo: ReplyPreviewDTO | null;
  onClearReply: () => void;
  composerRef: RefObject<MessageComposerHandle | null>;
  onQuoteMessage: (msg: ChatMessageDTO, quoteText: string) => void;
  onEnqueueFiles: (
    files: File[],
    quality: PhotoUploadQuality,
    caption?: string,
    replyTo?: ReplyPreviewDTO | null,
    formatting?: MessageFormatDTO | null,
  ) => void;
  onSendRichText: (content: string, formatting: MessageFormatDTO | null) => Promise<boolean>;
  onAfterEnqueue?: () => void;
}

/** Shared host for AttachmentComposerModal (with caption-above), RichTextEditor and partial-quote bar. */
export function ChatRichOverlays({
  listRef,
  messages,
  token,
  canPost,
  sending,
  pendingFiles,
  captionSeed,
  onAddPendingFiles,
  onRemovePendingFile,
  onClearPendingFiles,
  richEditorSeed,
  onOpenRichEditor,
  onCloseRichEditor,
  replyTo,
  onClearReply,
  composerRef,
  onQuoteMessage,
  onEnqueueFiles,
  onSendRichText,
  onAfterEnqueue,
}: ChatRichOverlaysProps) {
  const handleRichSubmit = async ({
    content,
    files,
    photoQuality,
    formatting,
  }: RichMessageSubmitPayload) => {
    onCloseRichEditor();
    if (files.length > 0) {
      if (!canPost) return;
      onClearReply();
      composerRef.current?.clearAfterSend();
      onEnqueueFiles(files, photoQuality, content || undefined, replyTo, formatting);
      onAfterEnqueue?.();
    } else if (content.trim() && (await onSendRichText(content.trim(), formatting))) {
      composerRef.current?.clearAfterSend();
    }
  };

  return (
    <>
      <MessageSelectionQuoteBar
        containerRef={listRef}
        messages={messages}
        canPost={canPost}
        onQuoteMessage={onQuoteMessage}
      />
      {pendingFiles.length > 0 && (
        <Suspense fallback={null}>
          <AttachmentComposerModal
            files={pendingFiles}
            initialCaption={captionSeed}
            submitting={false}
            onAddFiles={onAddPendingFiles}
            onRemoveFile={onRemovePendingFile}
            onClose={onClearPendingFiles}
            onOpenRichEditor={(cap, files) => {
              onClearPendingFiles();
              onOpenRichEditor({ text: cap, files });
            }}
            onSend={({ caption, photoQuality, formatting }) => {
              if (!canPost || !pendingFiles.length) return;
              const filesToSend = pendingFiles;
              onClearPendingFiles();
              onClearReply();
              composerRef.current?.clearAfterSend();
              onEnqueueFiles(
                filesToSend,
                photoQuality,
                caption.trim() || undefined,
                replyTo,
                formatting,
              );
              onAfterEnqueue?.();
            }}
          />
        </Suspense>
      )}
      {richEditorSeed && (
        <Suspense fallback={null}>
          <RichMessageEditorModal
            open
            token={token}
            initialText={richEditorSeed.text}
            initialFiles={richEditorSeed.files}
            submitting={sending}
            onClose={onCloseRichEditor}
            onSubmit={handleRichSubmit}
          />
        </Suspense>
      )}
    </>
  );
}
