import type { ClientReleaseDTO, ClientReleasePlatform } from "@lsm/shared/client";
import {
  Check,
  Copy,
  Download,
  Laptop,
  Loader2,
  Monitor,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import {
  CLIENT_PLATFORM_INFO,
  CLIENT_PLATFORMS_ORDERED,
  detectVisitorEnvironment,
  formatBytesMb,
  pickRecommendedReleases,
  startReleaseDownload,
  type VisitorOs,
} from "../lib/clientDownloads";
import { type DesktopUpdaterStateSnapshot, getDesktopBridge } from "../lib/desktopBridge";
import { acquireSharedSocket } from "../lib/sharedSocket";
import type { BeforeInstallPromptEvent } from "./app/WorkspaceApp";
import { MacInstallGuide } from "./MacInstallGuide";
import { Badge, Button, Modal, SectionCard } from "./ui/Primitives";

export interface DownloadAppsModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  isAdmin: boolean;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  onClearInstallPrompt: () => void;
  desktopUpdateState?: DesktopUpdaterStateSnapshot | null;
  onCheckDesktopUpdates?: () => void;
  checkingDesktopUpdates?: boolean;
  onOpenDesktopUpdater?: () => void;
  onOpenAdminReleases?: () => void;
}

const OS_DISPLAY_NAME: Record<VisitorOs, string> = {
  macos: "macOS",
  windows: "Windows",
  android: "Android",
  ios: "iOS / iPadOS",
  linux: "Linux",
  unknown: "вашего устройства",
};

const ACTIVE_UPDATE_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
]);

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true || nav.standalone === true
  );
}

/**
 * Modal offering OS-aware recommended downloads, all 6 client platforms, Desktop status, and PWA install.
 */
export function DownloadAppsModal({
  open,
  onClose,
  token,
  isAdmin,
  deferredInstallPrompt,
  onClearInstallPrompt,
  desktopUpdateState,
  onCheckDesktopUpdates,
  checkingDesktopUpdates = false,
  onOpenDesktopUpdater,
  onOpenAdminReleases,
}: DownloadAppsModalProps) {
  const [releases, setReleases] = useState<ClientReleaseDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [startedId, setStartedId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<{
    message: string;
    release: ClientReleaseDTO;
  } | null>(null);
  const [installingPwa, setInstallingPwa] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const startedTimerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  const desktopBridge = getDesktopBridge();
  const env = useMemo(() => detectVisitorEnvironment(), []);
  const standalone = isStandaloneMode();

  const loadReleases = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getLatestClientReleases("stable");
      if (seq === seqRef.current) {
        setReleases(res.releases);
      }
    } catch (err) {
      if (seq === seqRef.current) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить список клиентов");
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadReleases();
  }, [open, loadReleases]);

  useEffect(() => {
    if (!open || !token) return;
    const { socket, release } = acquireSharedSocket(token);
    const onPublished = () => {
      void loadReleases();
    };
    socket.on("app:release_published", onPublished);
    return () => {
      socket.off("app:release_published", onPublished);
      release();
    };
  }, [open, token, loadReleases]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (startedTimerRef.current !== null) window.clearTimeout(startedTimerRef.current);
    };
  }, []);

  const handleDownloadRelease = async (rel: ClientReleaseDTO) => {
    if (downloadingId !== null) return;
    setDownloadError(null);
    setDownloadingId(rel.id);
    try {
      const res = await startReleaseDownload(rel);
      if (res.ok) {
        setStartedId(rel.id);
        if (startedTimerRef.current !== null) window.clearTimeout(startedTimerRef.current);
        startedTimerRef.current = window.setTimeout(() => setStartedId(null), 3000);
      } else {
        setDownloadError({ message: res.error, release: rel });
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const onReleaseLinkClick = (e: ReactMouseEvent<HTMLAnchorElement>, rel: ClientReleaseDTO) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    void handleDownloadRelease(rel);
  };

  const renderDownloadContent = (rel: ClientReleaseDTO, idleLabel: string, iconCls: string) =>
    downloadingId === rel.id ? (
      <>
        <Loader2 className={`${iconCls} animate-spin`} />
        <span>Подготовка…</span>
      </>
    ) : startedId === rel.id ? (
      <>
        <Check className={iconCls} />
        <span>Загрузка началась</span>
      </>
    ) : (
      <>
        <Download className={iconCls} />
        <span>{idleLabel}</span>
      </>
    );

  const renderAlternativeRow = (rel: ClientReleaseDTO, prefix: string, idleLabel: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface/70 px-3 py-2 text-xs">
      <span className="text-fg-secondary">
        {prefix}{" "}
        <strong className="font-medium text-fg">{CLIENT_PLATFORM_INFO[rel.platform].label}</strong>{" "}
        (v{rel.version} · {formatBytesMb(rel.sizeBytes)})
      </span>
      <a
        href={rel.downloadUrl}
        download={rel.fileName}
        onClick={(e) => onReleaseLinkClick(e, rel)}
        className="font-medium text-sky-400 hover:text-sky-300 hover:underline touch-manipulation"
      >
        {downloadingId === rel.id ? "Подготовка…" : startedId === rel.id ? "Загрузка…" : idleLabel}
      </a>
    </div>
  );

  const handleCopySha = async (rel: ClientReleaseDTO) => {
    try {
      await navigator.clipboard.writeText(rel.sha256);
      setCopiedId(rel.id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 2000);
    } catch (err) {
      console.debug("[download-apps] clipboard write failed:", err);
    }
  };

  const handleInstallPwa = async () => {
    if (!deferredInstallPrompt) return;
    setInstallingPwa(true);
    try {
      await deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch((err) => {
        console.debug("[download-apps] pwa userChoice failed:", err);
      });
      onClearInstallPrompt();
    } finally {
      setInstallingPwa(false);
    }
  };

  const releaseByPlatform = useMemo(() => {
    const map = new Map<ClientReleasePlatform, ClientReleaseDTO>();
    for (const rel of releases) {
      if (rel.isActive && !map.has(rel.platform)) {
        map.set(rel.platform, rel);
      }
    }
    return map;
  }, [releases]);

  const recommended = useMemo(() => pickRecommendedReleases(releases, env), [releases, env]);
  const desktopBuildNumber = desktopBridge?.buildNumber ?? desktopUpdateState?.currentBuild;
  const hasDesktopUpdate = Boolean(
    desktopUpdateState?.release && ACTIVE_UPDATE_STATUSES.has(desktopUpdateState.status),
  );

  const renderPlatformCard = (platform: ClientReleasePlatform) => {
    const info = CLIENT_PLATFORM_INFO[platform];
    const rel = releaseByPlatform.get(platform) ?? null;
    const isCopied = rel !== null && copiedId === rel.id;

    return (
      <div
        key={platform}
        className="flex flex-col justify-between gap-2.5 rounded-xl border border-line bg-surface p-3"
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-semibold text-fg">{info.label}</span>
            <Badge tone="neutral" className="font-mono text-[10px]">
              {info.badge}
            </Badge>
          </div>
          <p className="text-[11px] leading-snug text-fg-muted">{info.hint}</p>
        </div>

        {rel ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
            <div className="flex items-center gap-1.5 text-[11px] text-fg-secondary">
              <Badge tone="accent" className="font-mono text-[10px]">
                v{rel.version}
              </Badge>
              <span>{formatBytesMb(rel.sizeBytes)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopySha(rel)}
                title={`Скопировать SHA-256: ${rel.sha256}`}
                className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface-elevated px-2 py-1 text-[11px] text-fg-secondary transition hover:bg-surface-hover hover:text-fg cursor-pointer"
              >
                {isCopied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>SHA-256</span>
                  </>
                )}
              </button>
              <a
                href={rel.downloadUrl}
                download={rel.fileName}
                data-testid={`download-release-link-${rel.platform}`}
                onClick={(e) => onReleaseLinkClick(e, rel)}
                aria-busy={downloadingId === rel.id}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-white transition touch-manipulation hover:bg-accent-hover active:scale-[0.98]"
              >
                {renderDownloadContent(rel, "Скачать", "h-3 w-3")}
              </a>
            </div>
          </div>
        ) : (
          <div className="border-t border-line pt-2 text-[11px] text-fg-dim">
            {info.autoBuiltByWorker
              ? "Автосборка при следующем обновлении сервера"
              : "Ожидается загрузка администратором"}
          </div>
        )}
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      zIndexClass="z-[100]"
      className="max-h-[90dvh]"
      testId="download-apps-modal"
      closeTestId="download-apps-close-btn"
      icon={<Download className="h-4 w-4" />}
      title="Скачать приложение LSM.Comms"
      subtitle="Актуальные клиенты для компьютера и смартфона"
    >
      <div className="space-y-4">
        {downloadError && (
          <SectionCard className="flex flex-wrap items-center justify-between gap-2.5 border-rose-500/35 bg-rose-500/10">
            <span className="text-xs text-rose-200">{downloadError.message}</span>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="xs"
                loading={downloadingId === downloadError.release.id}
                onClick={() => void handleDownloadRelease(downloadError.release)}
              >
                Повторить
              </Button>
              <a
                href={downloadError.release.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-sky-300 hover:underline"
              >
                Прямая ссылка
              </a>
            </div>
          </SectionCard>
        )}
        {desktopBridge && (
          <SectionCard className="border-sky-500/30 bg-sky-500/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                  <Monitor className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-fg">
                    Вы используете Desktop-приложение LSM.Comms v{desktopBridge.version}
                    {desktopBuildNumber !== undefined ? ` (сборка #${desktopBuildNumber})` : ""}
                  </div>
                  <div className="text-[11px] text-fg-muted">
                    {hasDesktopUpdate && desktopUpdateState?.release
                      ? `Доступна версия v${desktopUpdateState.release.version}`
                      : desktopUpdateState?.status === "up-to-date"
                        ? "Установлена актуальная версия"
                        : desktopUpdateState?.status === "error" && desktopUpdateState.errorMessage
                          ? desktopUpdateState.errorMessage
                          : "Проверьте наличие обновлений или скачайте сборку для другого устройства"}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {hasDesktopUpdate && onOpenDesktopUpdater ? (
                  <Button variant="primary" size="xs" onClick={onOpenDesktopUpdater}>
                    Открыть обновление
                  </Button>
                ) : (
                  onCheckDesktopUpdates && (
                    <Button
                      variant="secondary"
                      size="xs"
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
          </SectionCard>
        )}

        {loading && releases.length === 0 ? (
          <SectionCard className="flex items-center justify-center gap-2.5 py-8 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>Загрузка доступных сборок...</span>
          </SectionCard>
        ) : error && releases.length === 0 ? (
          <SectionCard className="flex flex-wrap items-center justify-between gap-3 border-rose-500/30 bg-rose-500/10">
            <span className="text-xs text-rose-300">{error}</span>
            <Button variant="secondary" size="xs" onClick={() => void loadReleases()}>
              Повторить
            </Button>
          </SectionCard>
        ) : (
          <SectionCard className="border-accent/30 bg-accent-soft/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                Рекомендовано для {OS_DISPLAY_NAME[env.os]}
              </div>
              {recommended.primary && (
                <Badge tone="accent" className="font-mono text-[10px]">
                  v{recommended.primary.version} · {formatBytesMb(recommended.primary.sizeBytes)}
                </Badge>
              )}
            </div>

            {env.os === "ios" ? (
              <div className="space-y-1.5 text-xs text-fg-secondary">
                <p className="font-medium text-fg">
                  На iPhone и iPad клиент LSM.Comms работает как полноценное веб-приложение (PWA):
                </p>
                <p className="text-fg-muted">
                  Откройте LSM.Comms в Safari → нажмите кнопку «Поделиться» → выберите «На экран
                  «Домой»».
                </p>
              </div>
            ) : env.os === "linux" || env.os === "unknown" ? (
              <p className="text-xs text-fg-secondary">
                Для {OS_DISPLAY_NAME[env.os]} используйте веб-версию или установите PWA. Ниже
                доступны установщики для macOS, Windows и Android.
              </p>
            ) : recommended.primary ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-fg">
                      {CLIENT_PLATFORM_INFO[recommended.primary.platform].label}
                    </div>
                    <div className="text-xs text-fg-muted">
                      Опубликовано {formatShortDate(recommended.primary.createdAt)} ·{" "}
                      {recommended.primary.fileName}
                    </div>
                    {recommended.primary.releaseNotes.trim() && (
                      <p className="text-xs text-fg-secondary">
                        {recommended.primary.releaseNotes}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={recommended.primary.downloadUrl}
                      download={recommended.primary.fileName}
                      data-testid="download-primary-app-link"
                      onClick={(e) => onReleaseLinkClick(e, recommended.primary!)}
                      aria-busy={downloadingId === recommended.primary.id}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition touch-manipulation hover:bg-accent-hover active:scale-[0.98]"
                    >
                      {renderDownloadContent(
                        recommended.primary,
                        `Скачать для ${OS_DISPLAY_NAME[env.os]}`,
                        "h-3.5 w-3.5",
                      )}
                    </a>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={
                        copiedId === recommended.primary.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => void handleCopySha(recommended.primary!)}
                    >
                      {copiedId === recommended.primary.id ? "SHA-256 скопирован" : "SHA-256"}
                    </Button>
                  </div>
                </div>

                {recommended.secondary &&
                  renderAlternativeRow(recommended.secondary, "Альтернативная сборка:", "Скачать")}

                {env.os === "macos" && <MacInstallGuide release={recommended.primary} />}
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-fg-secondary">
                  Сборка для вашей платформы пока не загружена на сервер
                  {recommended.expectedPrimaryPlatform
                    ? ` (${CLIENT_PLATFORM_INFO[recommended.expectedPrimaryPlatform].label})`
                    : ""}
                  .
                </p>
                {recommended.secondary &&
                  renderAlternativeRow(recommended.secondary, "Доступна альтернатива:", "Скачать")}
                {isAdmin && onOpenAdminReleases && (
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="download-open-admin-releases-btn"
                    onClick={() => {
                      onClose();
                      onOpenAdminReleases();
                    }}
                  >
                    Загрузить сборку в админке
                  </Button>
                )}
              </div>
            )}
          </SectionCard>
        )}

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            <Laptop className="h-3.5 w-3.5 text-sky-400" />
            <span>Компьютер (Desktop)</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {CLIENT_PLATFORMS_ORDERED.filter(
              (p) => CLIENT_PLATFORM_INFO[p].group === "desktop",
            ).map(renderPlatformCard)}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            <span>Смартфон (Android)</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {CLIENT_PLATFORMS_ORDERED.filter((p) => CLIENT_PLATFORM_INFO[p].group === "mobile").map(
              renderPlatformCard,
            )}
          </div>
        </div>

        {!desktopBridge && (
          <SectionCard className="flex flex-wrap items-center justify-between gap-3 bg-surface-elevated">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg">Веб-приложение (PWA)</div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                {standalone
                  ? "Веб-приложение уже установлено"
                  : deferredInstallPrompt
                    ? "Быстрая установка в один клик прямо из браузера"
                    : "Установите через меню браузера (Chrome / Edge: «Установить приложение», Safari: «На экран Домой»)"}
              </div>
            </div>
            {!standalone && deferredInstallPrompt && (
              <Button
                variant="success"
                size="sm"
                loading={installingPwa}
                data-testid="download-modal-pwa-btn"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleInstallPwa()}
              >
                Установить веб-приложение (PWA)
              </Button>
            )}
          </SectionCard>
        )}
      </div>
    </Modal>
  );
}
