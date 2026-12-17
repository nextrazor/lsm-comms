import type { ConversationSummaryDTO, MeetingSummary } from "@lsm/shared/client";
import { lazy, Suspense, useEffect } from "react";
import type { NavSection } from "../app/AppAuthGate";
import type { WorkspaceToastItem } from "../WorkspaceToastStack";

const WhiteboardsPanel = lazy(() =>
  import("./WhiteboardsPanel").then((m) => ({ default: m.WhiteboardsPanel })),
);

export function useWorkspaceWhiteboardNav(opts: {
  isExternalUser: boolean;
  initialNavSection?: NavSection | null;
  initialWhiteboardSlug?: string | null;
  setActiveNav: (s: NavSection) => void;
  setMobileDetailOpen: (v: boolean) => void;
  setWorkspaceWhiteboardSlug: (slug: string | null) => void;
  onConsumeInitialNavSection?: () => void;
  onConsumeInitialWhiteboardSlug?: () => void;
}) {
  const {
    isExternalUser,
    initialNavSection,
    initialWhiteboardSlug,
    setActiveNav,
    setMobileDetailOpen,
    setWorkspaceWhiteboardSlug,
    onConsumeInitialNavSection,
    onConsumeInitialWhiteboardSlug,
  } = opts;
  useEffect(() => {
    if (isExternalUser || (!initialNavSection && !initialWhiteboardSlug)) return;
    if (initialWhiteboardSlug) {
      setWorkspaceWhiteboardSlug(initialWhiteboardSlug);
      setActiveNav("whiteboards");
      setMobileDetailOpen(false);
      onConsumeInitialWhiteboardSlug?.();
    } else if (initialNavSection) {
      setActiveNav(initialNavSection);
      setMobileDetailOpen(false);
    }
    if (initialNavSection) onConsumeInitialNavSection?.();
  }, [
    isExternalUser,
    initialNavSection,
    initialWhiteboardSlug,
    onConsumeInitialNavSection,
    onConsumeInitialWhiteboardSlug,
    setActiveNav,
    setMobileDetailOpen,
    setWorkspaceWhiteboardSlug,
  ]);
}

export function WorkspaceWhiteboardsView(p: {
  token: string;
  conversations: ConversationSummaryDTO[];
  initialSlug: string | null;
  onClearInitialSlug: () => void;
  onJoinCreatedMeeting: (meeting: MeetingSummary) => void;
  onOpenConversation: (conversationId: string) => void;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
}) {
  return (
    <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
      <Suspense fallback={null}>
        <WhiteboardsPanel
          token={p.token}
          conversations={p.conversations}
          initialSlug={p.initialSlug}
          onClearInitialSlug={p.onClearInitialSlug}
          onJoinCreatedMeeting={p.onJoinCreatedMeeting}
          onOpenConversation={p.onOpenConversation}
          onNotify={(tone, message) => p.pushToast({ tone, message })}
        />
      </Suspense>
    </div>
  );
}
