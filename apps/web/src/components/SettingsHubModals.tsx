import type { ExchangeAccountDTO, PublicUser } from "@lsm/shared/client";
import { BellRing, Server, SlidersHorizontal, User as UserIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { getDesktopBridge } from "../lib/desktopBridge";
import {
  resolveSettingsTransitionDirection,
  SETTINGS_SECTION_META,
  type SettingsHubSection,
  type SettingsTransitionDirection,
} from "../lib/settingsHubTransition";
import { AudioVideoSettingsModal } from "./AudioVideoSettingsModal";
import { ExchangeSettingsModal } from "./ExchangeSettingsModal";
import {
  type BeforeInstallPromptEvent,
  NotificationSettingsModal,
} from "./NotificationSettingsModal";
import { ProfileSettingsModal } from "./ProfileSettingsModal";
import { Modal } from "./ui/Primitives";
import { SettingsTabBar } from "./ui/SettingsTabBar";

const SECTION_ICONS: Record<SettingsHubSection, typeof UserIcon> = {
  profile: UserIcon,
  media: SlidersHorizontal,
  notifications: BellRing,
  exchange: Server,
};

export interface SettingsHubModalsProps {
  activeSection: SettingsHubSection | null;
  token: string;
  user: PublicUser;
  isExternalUser: boolean;
  soundEnabled: boolean;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  exchangeAccount: ExchangeAccountDTO | null;
  exchangeInitialTab: "ews" | "ics";
  onClose: () => void;
  onUpdatedProfile: (u: PublicUser) => void;
  onToggleSound: () => void;
  onClearInstallPrompt: () => void;
  onExchangeAccountChanged: (account: ExchangeAccountDTO | null) => void;
  onExchangeSyncCompleted: () => void;
  onSwitchSettingsTab: (tab: SettingsHubSection) => void;
}

export function SettingsHubModals({
  activeSection,
  token,
  user,
  isExternalUser,
  soundEnabled,
  deferredInstallPrompt,
  exchangeAccount,
  exchangeInitialTab,
  onClose,
  onUpdatedProfile,
  onToggleSound,
  onClearInstallPrompt,
  onExchangeAccountChanged,
  onExchangeSyncCompleted,
  onSwitchSettingsTab,
}: SettingsHubModalsProps) {
  const requestCloseRef = useRef<(() => void) | null>(null);
  const [guardState, setGuardState] = useState({ dirty: false, disabled: false });
  const [transition, setTransition] = useState<{
    section: SettingsHubSection | null;
    direction: SettingsTransitionDirection;
  }>({ section: activeSection, direction: "none" });

  if (transition.section !== activeSection) {
    setTransition({
      section: activeSection,
      direction:
        activeSection && transition.section
          ? resolveSettingsTransitionDirection(transition.section, activeSection)
          : "none",
    });
  }

  const handleGuardStateChange = useCallback((next: { dirty: boolean; disabled: boolean }) => {
    setGuardState((prev) =>
      prev.dirty === next.dirty && prev.disabled === next.disabled ? prev : next,
    );
  }, []);

  const handleRequestClose = useCallback(() => {
    if (requestCloseRef.current) requestCloseRef.current();
    else onClose();
  }, [onClose]);

  const handleSelectSection = useCallback(
    (next: SettingsHubSection) => {
      if (next === activeSection || guardState.disabled) return;
      setGuardState({ dirty: false, disabled: false });
      onSwitchSettingsTab(next);
    },
    [activeSection, guardState.disabled, onSwitchSettingsTab],
  );

  if (!activeSection) return null;

  const isDesktop = Boolean(getDesktopBridge());
  const meta = SETTINGS_SECTION_META[activeSection];
  const subtitle = isDesktop && meta.desktopSubtitle ? meta.desktopSubtitle : meta.subtitle;
  const SectionIcon = SECTION_ICONS[activeSection];
  const panelAnimClass =
    transition.direction === "forward"
      ? "animate-lsm-settings-forward"
      : transition.direction === "backward"
        ? "animate-lsm-settings-backward"
        : "";
  const headerAnimClass = transition.direction !== "none" ? "animate-lsm-settings-header" : "";

  return (
    <Modal
      open
      onClose={onClose}
      dirty={guardState.dirty}
      disabled={guardState.disabled}
      requestCloseRef={requestCloseRef}
      size="xl"
      className="h-[calc(var(--lsm-vh,100dvh)-1rem)] sm:h-[min(calc(var(--lsm-vh,100dvh)-2rem),820px)]"
      testId={meta.testId}
      ariaLabel={meta.ariaLabel}
      title="Настройки"
      subtitle={
        <span key={activeSection} className={`block truncate ${headerAnimClass}`}>
          {subtitle}
        </span>
      }
      icon={
        <span
          key={activeSection}
          className={`inline-flex items-center justify-center ${headerAnimClass}`}
        >
          <SectionIcon className="h-4 w-4" />
        </span>
      }
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
    >
      <SettingsTabBar
        active={activeSection}
        onSelect={handleSelectSection}
        showExchange={!isExternalUser}
      />
      <div
        data-testid="settings-hub-panel"
        data-section={activeSection}
        data-transition-direction={transition.direction}
        className="relative flex flex-1 min-h-0 flex-col overflow-hidden"
      >
        {activeSection === "profile" && (
          <ProfileSettingsModal
            key="profile"
            token={token}
            user={user}
            onClose={handleRequestClose}
            onUpdated={onUpdatedProfile}
            onGuardStateChange={handleGuardStateChange}
            panelAnimClass={panelAnimClass}
          />
        )}
        {activeSection === "media" && (
          <AudioVideoSettingsModal
            key="media"
            onClose={handleRequestClose}
            allowMemeBackgrounds={!isExternalUser}
            panelAnimClass={panelAnimClass}
          />
        )}
        {activeSection === "notifications" && (
          <NotificationSettingsModal
            key="notifications"
            onClose={handleRequestClose}
            token={token}
            soundEnabled={soundEnabled}
            onToggleSound={onToggleSound}
            deferredInstallPrompt={deferredInstallPrompt}
            panelAnimClass={panelAnimClass}
            onTriggerInstallPrompt={async () => {
              if (!deferredInstallPrompt) return;
              await deferredInstallPrompt.prompt();
              await deferredInstallPrompt.userChoice.catch(() => {});
              onClearInstallPrompt();
            }}
          />
        )}
        {activeSection === "exchange" && !isExternalUser && (
          <ExchangeSettingsModal
            key="exchange"
            onClose={handleRequestClose}
            token={token}
            userEmail={user.email}
            account={exchangeAccount}
            initialTab={exchangeInitialTab}
            onAccountChanged={onExchangeAccountChanged}
            onSyncCompleted={onExchangeSyncCompleted}
            onGuardStateChange={handleGuardStateChange}
            panelAnimClass={panelAnimClass}
          />
        )}
      </div>
    </Modal>
  );
}
