import type { ChatMessageDTO, PinScope } from "@lsm/shared/client";
import { Pin, PinOff, User, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Modal } from "../ui/Primitives";
import { formatMessagePreview, formatTimeHHMM } from "./chatUtils";

export interface ChatPinnedModalsProps {
  pinDialogMsg: ChatMessageDTO | null;
  onClosePinDialog: () => void;
  pinnedListOpen: boolean;
  onClosePinnedList: () => void;
  pinnedMessages: ChatMessageDTO[];
  canPinForAll: boolean;
  isEmployee: boolean;
  onTogglePin: (msg: ChatMessageDTO, nextPinned: boolean, scope: PinScope) => Promise<void>;
  onJumpToMessage: (id: string) => void;
}

/** Pin-scope dialog ("для всех" / "для меня") and the pinned-messages list drawer. */
export function ChatPinnedModals({
  pinDialogMsg,
  onClosePinDialog,
  pinnedListOpen,
  onClosePinnedList,
  pinnedMessages,
  canPinForAll,
  isEmployee,
  onTogglePin,
  onJumpToMessage,
}: ChatPinnedModalsProps) {
  const [pinnedFilter, setPinnedFilter] = useState<"all" | "global" | "self">("all");
  const filteredPinned = useMemo(
    () =>
      pinnedFilter === "global"
        ? pinnedMessages.filter((m) => Boolean(m.pinnedAt))
        : pinnedFilter === "self"
          ? pinnedMessages.filter((m) => Boolean(m.personalPinnedAt))
          : pinnedMessages,
    [pinnedMessages, pinnedFilter],
  );

  return (
    <>
      <Modal
        open={Boolean(pinDialogMsg)}
        onClose={onClosePinDialog}
        size="sm"
        testId="pin-scope-dialog"
        title="Закрепление сообщения"
        icon={<Pin className="h-4 w-4" />}
        bodyClassName="space-y-3 p-4"
      >
        {pinDialogMsg && (
          <>
            <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs">
              <div className="font-medium text-sky-300">{pinDialogMsg.senderName}</div>
              <div className="mt-0.5 line-clamp-2 text-fg-secondary">
                {formatMessagePreview(pinDialogMsg.type, pinDialogMsg.content)}
              </div>
            </div>
            {(["all", "self"] as PinScope[])
              .filter((s) => s === "self" || canPinForAll)
              .map((scope) => {
                const isPinned =
                  scope === "all"
                    ? Boolean(pinDialogMsg.pinnedAt)
                    : Boolean(pinDialogMsg.personalPinnedAt);
                const Icon = isPinned ? PinOff : scope === "all" ? Users : User;
                return (
                  <button
                    key={scope}
                    type="button"
                    data-testid={
                      scope === "all"
                        ? isPinned
                          ? "unpin-for-all-btn"
                          : "pin-for-all-btn"
                        : isPinned
                          ? "unpin-for-self-btn"
                          : "pin-for-self-btn"
                    }
                    onClick={() => void onTogglePin(pinDialogMsg, !isPinned, scope)}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${isPinned ? (scope === "all" ? "border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20" : "border-amber-500/35 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20") : scope === "all" ? "border-sky-500/30 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20" : "border-line bg-tint text-fg hover:bg-tint-strong"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold">
                        {scope === "all"
                          ? isPinned
                            ? "Открепить для всех"
                            : "Закрепить для всех"
                          : isPinned
                            ? "Открепить только у себя"
                            : "Закрепить только для себя"}
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        {scope === "all"
                          ? isPinned
                            ? "Уберёт закрепление у всех участников чата"
                            : "Будет видно всем участникам этого чата"
                          : isPinned
                            ? "Уберёт сообщение из ваших личных закреплений"
                            : "Личная закладка — видна только вам"}
                      </div>
                    </div>
                  </button>
                );
              })}
          </>
        )}
      </Modal>

      <Modal
        open={pinnedListOpen}
        onClose={onClosePinnedList}
        testId="pinned-messages-drawer"
        title={`Закреплённые сообщения (${pinnedMessages.length})`}
        icon={<Pin className="h-4 w-4" />}
        bodyClassName="flex flex-col min-h-0 overflow-hidden"
      >
        <div className="flex items-center gap-1.5 border-b border-line px-4 py-2 shrink-0">
          {(
            [
              { id: "all", label: `Все (${pinnedMessages.length})` },
              {
                id: "global",
                label: `Для всех (${pinnedMessages.filter((m) => Boolean(m.pinnedAt)).length})`,
              },
              {
                id: "self",
                label: `Для меня (${pinnedMessages.filter((m) => Boolean(m.personalPinnedAt)).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`pinned-filter-${tab.id}`}
              onClick={() => setPinnedFilter(tab.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${pinnedFilter === tab.id ? "bg-sky-500/20 text-sky-300" : "bg-tint text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="lsm-scroll flex-1 space-y-2 overflow-y-auto p-3">
          {filteredPinned.length === 0 ? (
            <div className="py-8 text-center text-xs text-fg-muted">
              В этой категории нет закреплённых сообщений.
            </div>
          ) : (
            filteredPinned.map((pm) => (
              <div
                key={pm.id}
                data-testid="pinned-drawer-item"
                className="rounded-xl border border-line bg-canvas p-3 hover:border-line-strong"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClosePinnedList();
                      onJumpToMessage(pm.id);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-semibold text-sky-300">{pm.senderName}</span>
                      <span className="text-[10px] text-fg-dim">
                        {formatTimeHHMM(pm.createdAt)}
                      </span>
                      {pm.pinnedAt && (
                        <span className="rounded-full bg-sky-500/20 px-1.5 py-0.25 text-[10px] font-medium text-sky-300">
                          Для всех
                        </span>
                      )}
                      {pm.personalPinnedAt && (
                        <span className="rounded-full bg-amber-500/20 px-1.5 py-0.25 text-[10px] font-medium text-amber-300">
                          Для меня
                        </span>
                      )}
                    </div>
                    <div className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-fg-secondary">
                      {formatMessagePreview(pm.type, pm.content)}
                    </div>
                  </button>
                  {isEmployee && (
                    <div className="flex shrink-0 flex-col gap-1">
                      {pm.pinnedAt && canPinForAll && (
                        <button
                          type="button"
                          onClick={() => void onTogglePin(pm, false, "all")}
                          title="Открепить для всех"
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-tint px-2 py-1 text-[10px] text-fg-secondary hover:bg-red-500/20 hover:text-red-200"
                        >
                          <PinOff className="h-3 w-3" />
                          Все
                        </button>
                      )}
                      {pm.personalPinnedAt && (
                        <button
                          type="button"
                          onClick={() => void onTogglePin(pm, false, "self")}
                          title="Открепить у себя"
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/20"
                        >
                          <PinOff className="h-3 w-3" />
                          Себя
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>
    </>
  );
}
