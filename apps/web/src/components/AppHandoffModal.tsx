import { ExternalLink, Globe, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  type BrowserHandoffTarget,
  describeAppLink,
  getAutoOpenInApp,
  launchCustomScheme,
  setAutoOpenInApp,
} from "../lib/appHandoffPrefs";
import { Button, Modal } from "./ui/Primitives";

export function AppHandoffModal({
  target,
  onStayInBrowser,
}: {
  target: BrowserHandoffTarget;
  onStayInBrowser: () => void;
}) {
  const [autoOpen, setAutoOpen] = useState<boolean>(() => getAutoOpenInApp());
  const shouldAutoLaunch = target.fromNotification || autoOpen;
  const [launched, setLaunched] = useState<boolean>(shouldAutoLaunch);
  const autoLaunchedSchemeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldAutoLaunch) return;
    if (autoLaunchedSchemeRef.current === target.schemeUrl) return;
    autoLaunchedSchemeRef.current = target.schemeUrl;
    setLaunched(true);
    launchCustomScheme(target.schemeUrl);
  }, [shouldAutoLaunch, target.schemeUrl]);

  const desc = describeAppLink(target.link);

  const handleToggleAuto = (checked: boolean) => {
    setAutoOpen(checked);
    setAutoOpenInApp(checked);
  };

  const handleOpenInApp = () => {
    setAutoOpenInApp(autoOpen);
    setLaunched(true);
    launchCustomScheme(target.schemeUrl);
  };

  return (
    <Modal
      open
      onClose={onStayInBrowser}
      size="sm"
      testId="app-handoff-modal"
      ariaLabel="Открыть в приложении LSM.Comms"
      title={launched ? "Открываем LSM.Comms..." : desc.title}
      subtitle={
        launched ? "Если приложение установлено, оно откроется автоматически." : desc.subtitle
      }
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="secondary"
            size="md"
            data-testid="app-handoff-stay-browser-btn"
            icon={<Globe className="h-4 w-4" />}
            onClick={onStayInBrowser}
          >
            Остаться в браузере
          </Button>
          <Button
            variant="primary"
            size="md"
            data-testid="app-handoff-open-app-btn"
            icon={
              launched ? <RotateCw className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />
            }
            onClick={handleOpenInApp}
          >
            {launched ? "Открыть снова" : "Открыть в приложении"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3.5 text-xs text-fg-secondary">
        {launched && (
          <p className="rounded-xl border border-line bg-surface-elevated px-3.5 py-2.5 leading-relaxed">
            Не открылось или приложение не установлено? Вы можете продолжить работу прямо здесь, в
            браузере.
          </p>
        )}

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-elevated px-3.5 py-3 transition hover:border-line-strong">
          <input
            type="checkbox"
            data-testid="app-handoff-auto-checkbox"
            checked={autoOpen}
            onChange={(e) => handleToggleAuto(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong accent-[var(--lsm-accent)]"
          />
          <span className="min-w-0">
            <span className="block font-semibold text-fg">
              Открывать ссылки автоматически в приложении
            </span>
            <span className="mt-0.5 block text-[11px] text-fg-muted">
              Настройку всегда можно изменить в разделе «Уведомления и устройства».
            </span>
          </span>
        </label>
      </div>
    </Modal>
  );
}
