import { formatZonedDateStr, formatZonedTimeStr, getLocalTimezone } from "@lsm/shared/client";
import { useMemo } from "react";
import { View } from "react-native";
import type { useWorkspaceDomains } from "../hooks/useWorkspaceDomains";
import { ChatsScreen } from "../screens/ChatsScreen";
import { ContactsScreen } from "../screens/ContactsScreen";
import { CalendarScreen } from "../screens/calendar/CalendarScreen";
import { MeetingsScreen } from "../screens/MeetingsScreen";
import { MailScreen } from "../screens/mail/MailScreen";
import { WhiteboardsScreen } from "../screens/WhiteboardsScreen";
import { saveStoredUser } from "../storage";
import type { ActiveCallState, MeetingSummary, PublicUser } from "../types";
import type { ToastKind } from "../ui";
import type { MeetingFormDraftInput } from "./meeting/MeetingFormModal";
import { createMeetingAvailabilityRenderers } from "./meeting/meetingAvailabilitySlots";
import type { MobileNavSection } from "./shell/MobileBottomNav";

export type WorkspaceTabToastInput =
  | string
  | {
      title: string;
      body?: string;
      kind?: ToastKind;
      durationMs?: number;
      actionLabel?: string;
      onAction?: () => void;
    };

export function toInAppToastInput(toast: WorkspaceTabToastInput) {
  return typeof toast === "string"
    ? { title: toast, kind: "info" as const }
    : { ...toast, kind: toast.kind ?? ("info" as const) };
}

export function WorkspaceTabBody({
  effectiveNav,
  serverUrl,
  token,
  user,
  domain,
  setUser,
  setGlobalError,
  setActiveCall,
  onSelectConversation,
  onOpenCommandPalette,
  onOpenExternalInvite,
  mailComposeEmail,
  onConsumeMailComposeEmail,
  onOpenComposeMail,
  onOpenProfileSettings,
  onOpenExchangeSettings,
  onOpenPreJoin,
  onOpenMeetingDetails,
  onOpenMeetingForm,
  onOpenAiMeeting,
  onOpenChatFromOutside,
  onShowToast,
  onRefreshWorkspace,
}: {
  effectiveNav: MobileNavSection;
  serverUrl: string;
  token: string;
  user: PublicUser;
  domain: ReturnType<typeof useWorkspaceDomains>;
  setUser: React.Dispatch<React.SetStateAction<PublicUser | null>>;
  setGlobalError: (msg: string | null) => void;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  onSelectConversation: (convId: string, jumpId?: string | null) => void;
  onOpenCommandPalette: () => void;
  onOpenExternalInvite: () => void;
  mailComposeEmail: string | null;
  onConsumeMailComposeEmail: () => void;
  onOpenComposeMail: (email?: string) => void;
  onOpenProfileSettings: () => void;
  onOpenExchangeSettings: () => void;
  onOpenPreJoin: (target: { meeting?: MeetingSummary | null; meetingId?: string }) => void;
  onOpenMeetingDetails: (m: MeetingSummary) => void;
  onOpenMeetingForm: (state: {
    open: boolean;
    meeting?: MeetingSummary | null;
    draft?: MeetingFormDraftInput | null;
  }) => void;
  onOpenAiMeeting: () => void;
  onOpenChatFromOutside: (convId: string) => void;
  onShowToast: (toast: WorkspaceTabToastInput) => void;
  onRefreshWorkspace: () => Promise<void>;
}) {
  const exchangeConnected = domain.exchangeAccount?.status === "connected";

  const availabilityRenderers = useMemo(
    () =>
      createMeetingAvailabilityRenderers({
        serverUrl,
        token,
        users: domain.users,
        availableTags: domain.availableTags,
        currentUserId: user.id,
        exchangeConnected,
        onOpenExchangeSettings,
      }),
    [
      serverUrl,
      token,
      domain.users,
      domain.availableTags,
      user.id,
      exchangeConnected,
      onOpenExchangeSettings,
    ],
  );

  return (
    <View style={{ flex: 1 }}>
      {effectiveNav === "chats" ? (
        <ChatsScreen
          serverUrl={serverUrl}
          token={token}
          conversations={domain.conversations}
          folders={domain.folders}
          users={domain.users}
          currentUserId={user.id}
          currentUserName={user.displayName}
          currentUserRole={user.role}
          refreshing={domain.refreshing}
          onRefresh={() => {
            void onRefreshWorkspace();
          }}
          onSelectConversation={(c, msgId) => {
            domain.setActiveMeetingConversation(
              domain.conversations.some((x) => x.id === c.id) ? null : c,
            );
            onSelectConversation(c.id, msgId ?? null);
          }}
          onCreateDm={domain.handleCreateDm}
          onCreateGroup={domain.handleCreateGroup}
          onChannelJoinedOrCreated={(c) => domain.openCreatedConversation(c, true)}
          onTogglePinConversation={domain.handleTogglePinConversation}
          onUpdatePreferences={domain.handleUpdatePreferences}
          onMarkConversationRead={domain.handleMarkConversationRead}
          onLeaveConversation={domain.handleLeaveConversation}
          onFoldersUpdated={domain.setFolders}
          onOpenCommandPalette={onOpenCommandPalette}
          onOpenExternalInvite={onOpenExternalInvite}
          onGroupVideoChat={(cid, mode) => void domain.handleGroupVideoChat(cid, mode)}
        />
      ) : null}

      {effectiveNav === "contacts" ? (
        <ContactsScreen
          serverUrl={serverUrl}
          token={token}
          users={domain.users}
          currentUserId={user.id}
          currentUserRole={user.role}
          availableTags={domain.availableTags}
          quickTagPool={domain.quickTagPool}
          onQuickTagPoolUpdated={domain.setQuickTagPool}
          exchangeConnected={exchangeConnected}
          refreshing={domain.refreshing}
          onRefresh={() => {
            void onRefreshWorkspace();
          }}
          onStartDm={(uid) => {
            void domain
              .handleCreateDm(uid)
              .catch((e: unknown) =>
                setGlobalError(e instanceof Error ? e.message : "Не удалось открыть личный чат"),
              );
          }}
          onStartCall={(uid, v) => {
            void domain.handleStartCallWithUser(uid, v);
          }}
          onSendEmail={onOpenComposeMail}
          onEditOwnProfile={onOpenProfileSettings}
          onUserUpdated={(upd) => {
            domain.setUsers((prev) => prev.map((u) => (u.id === upd.id ? upd : u)));
            if (upd.id === user.id) {
              setUser(upd);
              void saveStoredUser(upd);
            }
          }}
        />
      ) : null}

      {effectiveNav === "meetings" ? (
        <MeetingsScreen
          serverUrl={serverUrl}
          token={token}
          users={domain.users}
          currentUserId={user.id}
          currentUserRole={user.role}
          meetings={domain.meetings}
          calendarEvents={domain.calendarEvents}
          refreshing={domain.refreshing}
          exchangeConnected={exchangeConnected}
          availableTags={domain.availableTags}
          allowMemeBackgrounds={user.role !== "guest"}
          onRefresh={() => {
            void onRefreshWorkspace();
          }}
          onStartInstantMeeting={domain.handleStartInstantMeeting}
          onJoinMeeting={(id) => domain.handleJoinMeetingImmediate(id)}
          onJoinSession={(session, opts) => {
            setActiveCall({
              session,
              directCallId: null,
              directCallRinging: false,
              initialAudio: opts.initialAudio,
              initialVideo: opts.initialVideo,
            });
          }}
          onOpenMeetingChat={(m) => {
            void domain.handleOpenMeetingChat(m);
          }}
          onMeetingScheduled={() => {
            void onRefreshWorkspace();
          }}
          onUnseenCountChange={domain.setUnseenMeetingsCount}
          renderAvailabilityStrip={availabilityRenderers.renderAvailabilityStrip}
          renderSchedulingAssistant={availabilityRenderers.renderSchedulingAssistant}
          renderAvailabilitySummary={availabilityRenderers.renderAvailabilitySummary}
        />
      ) : null}

      {effectiveNav === "calendar" ? (
        <CalendarScreen
          serverUrl={serverUrl}
          token={token}
          currentUserId={user.id}
          users={domain.users}
          availableTags={domain.availableTags}
          exchangeConnected={exchangeConnected}
          refreshSignal={domain.calendarRefreshSignal}
          onJoinMeeting={(m) => onOpenPreJoin({ meeting: m, meetingId: m.id })}
          onCreateMeeting={(initialDate, draft) => {
            const tz = draft?.timezone ?? getLocalTimezone();
            const d = initialDate ?? new Date();
            onOpenMeetingForm({
              open: true,
              meeting: null,
              draft: {
                ...draft,
                timezone: tz,
                dateStr: formatZonedDateStr(d, tz),
                timeStr: formatZonedTimeStr(d, tz),
              },
            });
          }}
          onEditMeeting={(m) => onOpenMeetingForm({ open: true, meeting: m, draft: null })}
          onRefreshMeetings={onRefreshWorkspace}
          onOpenExchangeSettings={onOpenExchangeSettings}
          onOpenAiAssistant={onOpenAiMeeting}
          onOpenChat={onOpenChatFromOutside}
          onOpenRecordings={(mid) => {
            const m = domain.meetings.find((x) => x.id === mid);
            if (m) onOpenMeetingDetails(m);
          }}
          onOpenTranscripts={(mid) => {
            const m = domain.meetings.find((x) => x.id === mid);
            if (m) onOpenMeetingDetails(m);
          }}
          onError={setGlobalError}
          onToast={onShowToast}
          onUnseenCountChange={domain.setUnseenMeetingsCount}
        />
      ) : null}

      {effectiveNav === "mail" ? (
        <MailScreen
          serverUrl={serverUrl}
          token={token}
          currentUserId={user.id}
          myEmail={domain.exchangeAccount?.email ?? user.email ?? ""}
          exchangeAccount={domain.exchangeAccount}
          directoryUsers={domain.users}
          refreshSignal={domain.mailRefreshSignal}
          initialComposeEmail={mailComposeEmail}
          onConsumeInitialComposeEmail={onConsumeMailComposeEmail}
          onCreateMeetingFromMail={(draft) =>
            onOpenMeetingForm({ open: true, meeting: null, draft })
          }
          onExchangeAccountUpdated={(acc) => {
            domain.setExchangeAccount(acc);
            void domain.refreshExchangeSummary(serverUrl, token);
          }}
          onOpenExchangeSettings={onOpenExchangeSettings}
          onError={setGlobalError}
          onToast={onShowToast}
        />
      ) : null}

      {effectiveNav === "whiteboards" ? (
        <WhiteboardsScreen
          serverUrl={serverUrl}
          token={token}
          conversations={domain.conversations}
          onJoinMeeting={(m) => onOpenPreJoin({ meeting: m, meetingId: m.id })}
          onToast={onShowToast}
        />
      ) : null}
    </View>
  );
}
