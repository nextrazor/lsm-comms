import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { AUTO_OPEN_IN_APP_EVENT, getAutoOpenInApp, setAutoOpenInApp } from "../lib/appHandoffPrefs";
import { SectionCard } from "./ui/Primitives";

export function AppHandoffSettingsRow() {
  const [enabled, setEnabled] = useState<boolean>(() => getAutoOpenInApp());

  useEffect(() => {
    const onChanged = () => setEnabled(getAutoOpenInApp());
    window.addEventListener(AUTO_OPEN_IN_APP_EVENT, onChanged);
    window.addEventListener("storage", onChanged);
    return () => {
      window.removeEventListener(AUTO_OPEN_IN_APP_EVENT, onChanged);
      window.removeEventListener("storage", onChanged);
    };
  }, []);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    setAutoOpenInApp(next);
  };

  return (
    <SectionCard className="bg-surface-elevated p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tint text-accent">
            <ExternalLink className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-fg">
              Открывать ссылки автоматически в приложении
            </div>
            <div className="mt-0.5 text-xs text-fg-muted">
              При переходе по ссылкам LSM.Comms в браузере сразу запускать установленное приложение
              без диалога выбора
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          data-testid="auto-open-in-app-toggle"
          onClick={toggle}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
            enabled ? "border-accent bg-accent" : "border-line-strong bg-surface-hover"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
              enabled ? "translate-x-5" : "translate-x-1"
            }`}
          />
        </button>
      </div>
    </SectionCard>
  );
}
