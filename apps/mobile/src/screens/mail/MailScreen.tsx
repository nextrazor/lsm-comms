import type { ExchangeAccountDTO, MeetingModalDraft, PublicUser } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { useMailDomain } from "../../hooks/useMailDomain";
import { createThemedStyles, EmptyState } from "../../ui";
import { MailComposeModal } from "./MailComposeModal";
import { MailFolderDrawer } from "./MailFolderDrawer";
import { MailMessageList } from "./MailMessageList";
import { MailSettingsModal } from "./MailSettingsModal";
import { MailThreadReader } from "./MailThreadReader";
import { MailUndoToast } from "./MailUndoToast";

export interface MailScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  myEmail: string;
  exchangeAccount: ExchangeAccountDTO | null;
  directoryUsers: PublicUser[];
  refreshSignal?: number;
  initialComposeEmail?: string | null;
  onConsumeInitialComposeEmail?: () => void;
  onCreateMeetingFromMail?: (draft: MeetingModalDraft) => void;
  onExchangeAccountUpdated?: (acc: ExchangeAccountDTO) => void;
  onOpenExchangeSettings?: () => void;
  onError?: (msg: string) => void;
  onToast?: (msg: string) => void;
}

export function MailScreen({
  serverUrl,
  token,
  currentUserId,
  myEmail,
  exchangeAccount,
  directoryUsers,
  refreshSignal,
  initialComposeEmail,
  onConsumeInitialComposeEmail,
  onCreateMeetingFromMail,
  onExchangeAccountUpdated,
  onOpenExchangeSettings,
  onError,
  onToast,
}: MailScreenProps) {
  const s = useStyles();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const mailEnabled = Boolean(
    token && exchangeAccount?.status === "connected" && exchangeAccount.syncMailEnabled,
  );

  const domain = useMailDomain({
    serverUrl,
    token,
    enabled: mailEnabled,
    exchangeAccount,
    directoryUsers,
    currentUserId,
    myEmail,
    onCreateMeetingFromMail,
    onExchangeAccountUpdated,
    onError,
    onToast,
  });

  const { refresh, openNewCompose } = domain;

  useBackHandler(
    () => {
      domain.setFolder("inbox");
      return true;
    },
    {
      enabled: mailEnabled && !domain.selectedMessage && domain.folder !== "inbox",
      priority: BackPriority.SCREEN,
    },
  );

  useEffect(() => {
    if (mailEnabled && refreshSignal !== undefined && refreshSignal > 0) {
      void refresh();
    }
  }, [mailEnabled, refresh, refreshSignal]);

  useEffect(() => {
    if (mailEnabled && initialComposeEmail) {
      openNewCompose({ mode: "new", to: [initialComposeEmail], cc: [], bcc: [] });
      onConsumeInitialComposeEmail?.();
    }
  }, [initialComposeEmail, mailEnabled, onConsumeInitialComposeEmail, openNewCompose]);

  if (exchangeAccount?.status !== "connected" || !exchangeAccount.syncMailEnabled) {
    return (
      <View style={s.gateWrap} testID="mail-exchange-gate">
        <EmptyState
          icon="mail-outline"
          title="Почта Exchange не подключена"
          description={
            exchangeAccount?.status === "connected"
              ? "Включите синхронизацию почты в настройках Exchange, чтобы читать и отправлять письма."
              : "Подключите учётную запись Microsoft Exchange для работы с корпоративной почтой."
          }
          primaryAction={
            onOpenExchangeSettings
              ? {
                  label: "Подключить Exchange",
                  icon: "server-outline",
                  onPress: onOpenExchangeSettings,
                }
              : undefined
          }
        />
      </View>
    );
  }

  return (
    <View style={s.root} testID="mail-screen">
      {domain.selectedMessage ? (
        <MailThreadReader
          serverUrl={serverUrl}
          token={token}
          focusedMessage={domain.selectedMessage}
          threadMessages={domain.selectedThread}
          folders={domain.folders}
          loadingThread={domain.loadingThread}
          mailSettings={domain.settings}
          onBack={() => domain.setSelectedMessage(null)}
          onReply={domain.openReplyCompose}
          onEditDraft={(msg) => {
            void domain.openDraftCompose(msg);
          }}
          onToggleRead={domain.toggleRead}
          onToggleFlag={domain.toggleFlag}
          onMoveMessage={domain.moveMessage}
          onDeleteMessage={domain.deleteMessage}
          onSetCategories={domain.setCategories}
          onRsvpInvite={domain.rsvpInvite}
          onCreateMeeting={domain.createMeetingFromMessage}
          onDownloadAttachment={domain.shareAttachment}
          onDownloadEml={domain.shareEml}
          onTrustSender={(email) => {
            void domain.trustSender(email);
          }}
          onComposeToEmail={(email) =>
            domain.openNewCompose({ mode: "new", to: [email], cc: [], bcc: [] })
          }
          onToast={onToast}
        />
      ) : (
        <MailMessageList
          folder={domain.folder}
          folders={domain.folders}
          messages={domain.messages}
          unreadInboxCount={domain.unreadInboxCount}
          hasMore={domain.hasMore}
          remoteTotalCount={domain.remoteTotalCount}
          hasMoreOnServer={domain.hasMoreOnServer}
          threadCounts={domain.threadCounts}
          search={domain.search}
          onChangeSearch={domain.setSearch}
          searchAllFolders={domain.searchAllFolders}
          onToggleSearchAllFolders={() => domain.setSearchAllFolders((v) => !v)}
          onSearchServer={() => {
            void domain.searchOnServer();
          }}
          serverSearching={domain.serverSearching}
          filter={domain.filter}
          onChangeFilter={domain.setFilter}
          sort={domain.sort}
          onToggleSort={() => domain.setSort((cur) => (cur === "newest" ? "oldest" : "newest"))}
          settings={domain.settings}
          onToggleThreading={() => {
            void domain.updateSettings({
              groupByConversation: !domain.settings.groupByConversation,
            });
          }}
          density={domain.density}
          onToggleDensity={() =>
            domain.changeDensity(domain.density === "comfortable" ? "compact" : "comfortable")
          }
          loading={domain.loading}
          loadingMore={domain.loadingMore}
          onRefresh={() => {
            void domain.refresh();
          }}
          onLoadNextPage={() => {
            void domain.loadNextPage();
          }}
          onLoadMoreFromServer={() => {
            void domain.loadMoreFromServer();
          }}
          onOpenFolderDrawer={() => setDrawerOpen(true)}
          onOpenCompose={() => domain.openNewCompose()}
          onOpenMessage={(msg) => {
            if (msg.folder === "drafts") {
              void domain.openDraftCompose(msg);
            } else {
              void domain.openMessage(msg);
            }
          }}
          onToggleRead={domain.toggleRead}
          onToggleFlag={domain.toggleFlag}
          onMoveMessage={domain.moveMessage}
          onBulkAction={domain.bulkAction}
          onMarkFolderReadAll={domain.markFolderReadAll}
          onEmptyFolder={domain.emptyFolder}
        />
      )}

      <MailFolderDrawer
        visible={drawerOpen}
        account={exchangeAccount}
        folder={domain.folder}
        folders={domain.folders}
        flaggedCount={domain.flaggedCount}
        scheduledMail={domain.scheduledMail}
        syncing={domain.syncing}
        onClose={() => setDrawerOpen(false)}
        onSelectFolder={domain.setFolder}
        onCreateFolder={domain.createFolder}
        onRenameFolder={domain.renameFolder}
        onDeleteFolder={domain.deleteFolder}
        onCancelScheduled={domain.cancelScheduled}
        onSyncMail={() => {
          void domain.syncMail();
        }}
        onOpenMailSettings={() => domain.setSettingsOpen(true)}
        onOpenExchangeSettings={onOpenExchangeSettings}
      />

      <MailComposeModal
        visible={domain.composeOpen}
        serverUrl={serverUrl}
        token={token}
        initial={domain.composeInitial}
        mailSettings={domain.settings}
        directoryUsers={directoryUsers}
        sending={domain.sending}
        onSend={domain.sendMailWithUndo}
        onOpenMailSettings={() => domain.setSettingsOpen(true)}
        onClose={() => {
          domain.setComposeOpen(false);
          domain.setComposeInitial(null);
        }}
      />

      <MailSettingsModal
        visible={domain.settingsOpen}
        serverUrl={serverUrl}
        token={token}
        accountEmail={exchangeAccount?.email || myEmail}
        settings={domain.settings}
        density={domain.density}
        onUpdateSettings={domain.updateSettings}
        onChangeDensity={domain.changeDensity}
        onClose={() => domain.setSettingsOpen(false)}
        onToast={onToast}
      />

      <MailUndoToast toast={domain.undoToast} onDismiss={domain.dismissUndoToast} />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  gateWrap: { flex: 1, backgroundColor: colors.bg, justifyContent: "center", padding: 20 },
}));
