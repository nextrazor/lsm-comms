import { useDesktopUpdateModalProps } from "../hooks/useDesktopUpdateNotice";
import { DownloadAppsModal, type DownloadAppsModalProps } from "./DownloadAppsModal";

type DesktopDownloadAppsModalProps = Omit<
  DownloadAppsModalProps,
  | "desktopUpdateState"
  | "onCheckDesktopUpdates"
  | "checkingDesktopUpdates"
  | "onOpenDesktopUpdater"
  | "onDownloadDesktopUpdate"
  | "onInstallDesktopUpdate"
>;

/**
 * Connects `DownloadAppsModal` to Desktop updater state only while the modal is mounted,
 * preventing updater state updates from re-rendering `WorkspaceApp`.
 */
export function DesktopDownloadAppsModal(props: DesktopDownloadAppsModalProps) {
  const modalUpdateProps = useDesktopUpdateModalProps();
  return <DownloadAppsModal {...props} {...modalUpdateProps} />;
}
