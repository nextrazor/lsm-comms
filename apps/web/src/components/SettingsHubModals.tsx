import type { PublicUser } from "@lsm/shared/client";
import { lazy, Suspense } from "react";
import type { BeforeInstallPromptEvent } from "./NotificationSettingsModal";
import type { SettingsHubSection } from "./ui/SettingsTabBar";

const AudioVideoSettingsModal = lazy(() =>
  import("./AudioVideoSettingsModal").then((m) => ({ default: m.AudioVideoSettingsModal })),
);
const NotificationSettingsModal = lazy(() =>
  import("./NotificationSettingsModal").then((m) => ({ default: m.NotificationSettingsModal })),
);
const ProfileSettingsModal = lazy(() =>
  import("./ProfileSettingsModal").then((m) => ({ default: m.ProfileSettingsModal })),
);

export function SettingsHubModals({
  token,
  user,
  isExternalUser,
  profileOpen,
  mediaOpen,
  notificationOpen,
  soundEnabled,
  deferredInstallPrompt,
  onCloseProfile,
  onCloseMedia,
  onCloseNotifications,
  onUpdatedProfile,
  onToggleSound,
  onClearInstallPrompt,
  onSwitchSettingsTab,
}: {
  token: string;
  user: PublicUser;
  isExternalUser: boolean;
  profileOpen: boolean;
  mediaOpen: boolean;
  notificationOpen: boolean;
  soundEnabled: boolean;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  onCloseProfile: () => void;
  onCloseMedia: () => void;
  onCloseNotifications: () => void;
  onUpdatedProfile: (u: PublicUser) => void;
  onToggleSound: () => void;
  onClearInstallPrompt: () => void;
  onSwitchSettingsTab: (tab: SettingsHubSection) => void;
}) {
  return (
    <Suspense fallback={null}>
      {notificationOpen && (
        <NotificationSettingsModal
          open={notificationOpen}
          onClose={onCloseNotifications}
          token={token}
          soundEnabled={soundEnabled}
          onToggleSound={onToggleSound}
          deferredInstallPrompt={deferredInstallPrompt}
          onSwitchSettingsTab={onSwitchSettingsTab}
          showExchangeTab={!isExternalUser}
          onTriggerInstallPrompt={async () => {
            if (!deferredInstallPrompt) return;
            await deferredInstallPrompt.prompt();
            await deferredInstallPrompt.userChoice.catch(() => {});
            onClearInstallPrompt();
          }}
        />
      )}
      {profileOpen && (
        <ProfileSettingsModal
          open={profileOpen}
          token={token}
          user={user}
          onClose={onCloseProfile}
          onUpdated={onUpdatedProfile}
          onSwitchSettingsTab={onSwitchSettingsTab}
          showExchangeTab={!isExternalUser}
        />
      )}
      {mediaOpen && (
        <AudioVideoSettingsModal
          open={mediaOpen}
          onClose={onCloseMedia}
          onSwitchSettingsTab={onSwitchSettingsTab}
          showExchangeTab={!isExternalUser}
          allowMemeBackgrounds={!isExternalUser}
        />
      )}
    </Suspense>
  );
}
