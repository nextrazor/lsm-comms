import { Monitor, RefreshCw } from "lucide-react";
import type { DesktopUpdaterStateSnapshot, LsmDesktopBridge } from "../lib/desktopBridge";
import { Button, SectionCard } from "./ui/Primitives";

const ACTIVE_UPDATE_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
  "error",
]);

function getStatusDescription(
  state: DesktopUpdaterStateSnapshot | null | undefined,
  hasUpdate: boolean,
): string {
  if (hasUpdate && state?.release) {
    const version = `v${state.release.version}`;
    if (state.status === "downloaded") {
      return `Обновление ${version} загружено и готово к установке`;
    }
    if (state.status === "downloading") return `Загрузка обновления ${version}...`;
    if (state.status === "verifying") return `Проверка целостности ${version}...`;
    if (state.status === "installing") return `Установка ${version}...`;
    if (state.status === "error" && state.errorMessage) {
      return `Ошибка обновления ${version}: ${state.errorMessage}`;
    }
    return `Доступна новая версия ${version}`;
  }
  if (state?.status === "up-to-date") return "Установлена актуальная версия";
  if (state?.status === "error" && state.errorMessage) return state.errorMessage;
  return "Проверьте наличие обновлений или скачайте сборку для другого устройства";
}

export function DesktopUpdateStatusCard({
  desktopBridge,
  desktopUpdateState,
  checkingDesktopUpdates,
  onCheckDesktopUpdates,
  onOpenDesktopUpdater,
  onDownloadDesktopUpdate,
  onInstallDesktopUpdate,
}: {
  desktopBridge: LsmDesktopBridge;
  desktopUpdateState?: DesktopUpdaterStateSnapshot | null;
  checkingDesktopUpdates: boolean;
  onCheckDesktopUpdates?: () => void;
  onOpenDesktopUpdater?: () => void;
  onDownloadDesktopUpdate?: () => void;
  onInstallDesktopUpdate?: () => void;
}) {
  const buildNumber = desktopBridge.buildNumber ?? desktopUpdateState?.currentBuild;
  const hasUpdate = Boolean(
    desktopUpdateState?.release && ACTIVE_UPDATE_STATUSES.has(desktopUpdateState.status),
  );
  const mandatory = Boolean(hasUpdate && desktopUpdateState?.mandatory);
  const notes = desktopUpdateState?.release?.releaseNotes.trim() ?? "";

  return (
    <SectionCard
      data-testid="download-modal-desktop-status"
      className={`space-y-2.5 ${
        mandatory
          ? "border-amber-500/40 bg-amber-500/[0.08]"
          : hasUpdate
            ? "border-sky-500/40 bg-sky-500/[0.08]"
            : "border-sky-500/30 bg-sky-500/[0.06]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              mandatory ? "bg-amber-500/15 text-amber-400" : "bg-sky-500/15 text-sky-400"
            }`}
          >
            <Monitor className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-fg">
              Desktop-приложение LSM.Comms v{desktopBridge.version}
              {buildNumber !== undefined ? ` (сборка #${buildNumber})` : ""}
            </div>
            <div className="text-[11px] text-fg-muted">
              {getStatusDescription(desktopUpdateState, hasUpdate)}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasUpdate && desktopUpdateState?.status === "downloaded" && onInstallDesktopUpdate ? (
            <Button
              variant="primary"
              size="xs"
              data-testid="download-modal-desktop-update-btn"
              onClick={onInstallDesktopUpdate}
            >
              Перезапустить и обновить
            </Button>
          ) : hasUpdate &&
            (desktopUpdateState?.status === "available" ||
              desktopUpdateState?.status === "error") &&
            (onDownloadDesktopUpdate || onOpenDesktopUpdater) ? (
            <Button
              variant="primary"
              size="xs"
              data-testid="download-modal-desktop-update-btn"
              onClick={onDownloadDesktopUpdate ?? onOpenDesktopUpdater}
            >
              {desktopUpdateState?.status === "error"
                ? "Повторить загрузку"
                : "Обновить приложение"}
            </Button>
          ) : hasUpdate && onOpenDesktopUpdater ? (
            <Button
              variant="primary"
              size="xs"
              data-testid="download-modal-desktop-update-btn"
              onClick={onOpenDesktopUpdater}
            >
              Открыть обновление
            </Button>
          ) : (
            onCheckDesktopUpdates && (
              <Button
                variant="secondary"
                size="xs"
                data-testid="download-modal-check-updates-btn"
                loading={checkingDesktopUpdates}
                icon={<RefreshCw className="h-3 w-3" />}
                onClick={onCheckDesktopUpdates}
              >
                Проверить обновления
              </Button>
            )
          )}
        </div>
      </div>
      {hasUpdate && notes && (
        <div className="max-h-24 overflow-y-auto rounded-lg border border-line bg-surface/70 px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap text-fg-secondary lsm-scroll">
          {notes}
        </div>
      )}
    </SectionCard>
  );
}
