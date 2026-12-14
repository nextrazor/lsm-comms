import {
  DEFAULT_MIC_HOTKEYS,
  formatMicHotkeyLabel,
  hotkeyFromKeyboardEvent,
  isGlobalHotkeyValid,
  type MicHotkeysConfig,
  sanitizeMicHotkeysConfig,
} from "@lsm/shared/client";
import { AlertCircle, Check, Globe, Keyboard, Monitor, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { Button } from "./Primitives";

export interface MicHotkeySettingsProps {
  value: MicHotkeysConfig | undefined;
  onChange: (next: MicHotkeysConfig) => void;
  testIdPrefix?: string;
}

type CaptureTarget = "inApp" | "global" | null;

function detectPlatform(): string {
  const desktop = getDesktopBridge();
  if (desktop?.platform) return desktop.platform;
  if (typeof navigator !== "undefined") return navigator.platform || navigator.userAgent || "";
  return "";
}

export function MicHotkeySettings({
  value,
  onChange,
  testIdPrefix = "mic-hotkey",
}: MicHotkeySettingsProps) {
  const hotkeys = sanitizeMicHotkeysConfig(value);
  const desktop = getDesktopBridge();
  const supportsGlobalHotkey = Boolean(desktop?.setGlobalMicHotkey);
  const platform = detectPlatform();

  const [capturing, setCapturing] = useState<CaptureTarget>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [globalStatus, setGlobalStatus] = useState<string | null>(null);
  const [globalBusy, setGlobalBusy] = useState(false);

  const latestRef = useRef({ hotkeys, onChange });
  latestRef.current = { hotkeys, onChange };

  // Hydrate global hotkey from Desktop config once on mount
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.getGlobalMicHotkey) return;
    let cancelled = false;
    void bridge
      .getGlobalMicHotkey()
      .then((res) => {
        if (cancelled) return;
        const desktopHotkey = res?.hotkey ?? null;
        const { hotkeys: cur, onChange: emit } = latestRef.current;
        if (desktopHotkey && desktopHotkey !== cur.global) {
          emit({ ...cur, global: desktopHotkey });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const applyGlobalHotkey = useCallback(async (nextGlobal: string | null) => {
    setGlobalError(null);
    setGlobalStatus(null);
    const bridge = getDesktopBridge();
    const { hotkeys: cur, onChange: emit } = latestRef.current;
    if (!bridge?.setGlobalMicHotkey) {
      emit({ ...cur, global: nextGlobal });
      return;
    }
    setGlobalBusy(true);
    try {
      const res = await bridge.setGlobalMicHotkey(nextGlobal);
      if (!res.ok) {
        setGlobalError(res.error || "Не удалось назначить системный хоткей");
        return;
      }
      latestRef.current.onChange({ ...latestRef.current.hotkeys, global: res.hotkey });
      setGlobalStatus(
        res.hotkey ? "Системный хоткей сохранён (работает во время звонка вне фокуса)" : "Отключён",
      );
    } catch {
      setGlobalError("Ошибка связи с Desktop-приложением");
    } finally {
      setGlobalBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === "Escape" || e.key === "Escape") {
        setCapturing(null);
        return;
      }
      const captured = hotkeyFromKeyboardEvent(e);
      if (!captured) return;

      if (capturing === "inApp") {
        setCapturing(null);
        const { hotkeys: cur, onChange: emit } = latestRef.current;
        emit({ ...cur, inApp: captured });
        return;
      }

      if (!isGlobalHotkeyValid(captured)) {
        setGlobalError(
          "Для глобального хоткея используйте модификатор (Ctrl / Alt / ⌘) или клавишу F1–F24",
        );
        setCapturing(null);
        return;
      }
      setCapturing(null);
      void applyGlobalHotkey(captured);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturing, applyGlobalHotkey]);

  const inAppLabel = formatMicHotkeyLabel(hotkeys.inApp, platform);
  const globalLabel = formatMicHotkeyLabel(hotkeys.global, platform);

  return (
    <div className="space-y-3" data-testid={`${testIdPrefix}-section`}>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
        <Keyboard className="h-3.5 w-3.5" />
        <span>Горячие клавиши микрофона</span>
      </div>

      {/* In-app hotkey */}
      <div className="rounded-xl border border-line bg-surface-subtle/40 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-fg">В активном окне приложения</div>
            <div className="text-[11px] text-fg-muted">
              Работает на любой раскладке (EN/RU). С модификатором работает и при свёрнутом звонке.
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={`${testIdPrefix}-inapp-record`}
              onClick={() => {
                setGlobalError(null);
                setCapturing((prev) => (prev === "inApp" ? null : "inApp"));
              }}
              className={`min-w-[116px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                capturing === "inApp"
                  ? "border-indigo-400 bg-indigo-500/20 text-indigo-200 animate-pulse"
                  : "border-line bg-surface text-fg hover:bg-tint"
              }`}
            >
              {capturing === "inApp" ? "Нажмите клавишу…" : inAppLabel}
            </button>
            {hotkeys.inApp !== DEFAULT_MIC_HOTKEYS.inApp && (
              <Button
                variant="ghost"
                size="sm"
                title="Сбросить по умолчанию (M)"
                data-testid={`${testIdPrefix}-inapp-reset`}
                onClick={() => {
                  setCapturing(null);
                  onChange({ ...hotkeys, inApp: DEFAULT_MIC_HOTKEYS.inApp });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}
            {hotkeys.inApp !== null && (
              <Button
                variant="ghost"
                size="sm"
                title="Отключить хоткей"
                data-testid={`${testIdPrefix}-inapp-clear`}
                onClick={() => {
                  setCapturing(null);
                  onChange({ ...hotkeys, inApp: null });
                }}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
        {capturing === "inApp" && (
          <div className="text-[11px] text-indigo-300">
            Нажмите нужную клавишу или сочетание (Esc — отмена).
          </div>
        )}
      </div>

      {/* Global (unfocused) hotkey */}
      <div className="rounded-xl border border-line bg-surface-subtle/40 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
              {supportsGlobalHotkey ? (
                <Monitor className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Globe className="h-3.5 w-3.5 text-fg-muted shrink-0" />
              )}
              <span>Когда приложение не в фокусе</span>
            </div>
            <div className="text-[11px] text-fg-muted">
              {supportsGlobalHotkey
                ? "Отдельный системный хоткей. Активен только во время звонка, когда окно свёрнуто или неактивно."
                : "Браузеры не позволяют перехватывать произвольные клавиши вне фокуса. Вне фокуса работает кнопка микрофона на гарнитуре / в оверлее браузера (Media Session), а настраиваемый системный хоткей доступен в Desktop-приложении."}
            </div>
          </div>

          {supportsGlobalHotkey && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={globalBusy}
                data-testid={`${testIdPrefix}-global-record`}
                onClick={() => {
                  setGlobalError(null);
                  setGlobalStatus(null);
                  setCapturing((prev) => (prev === "global" ? null : "global"));
                }}
                className={`min-w-[116px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  capturing === "global"
                    ? "border-indigo-400 bg-indigo-500/20 text-indigo-200 animate-pulse"
                    : "border-line bg-surface text-fg hover:bg-tint"
                }`}
              >
                {capturing === "global" ? "Нажмите клавиши…" : globalLabel}
              </button>
              {hotkeys.global !== null && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={globalBusy}
                  title="Отключить глобальный хоткей"
                  data-testid={`${testIdPrefix}-global-clear`}
                  onClick={() => {
                    setCapturing(null);
                    void applyGlobalHotkey(null);
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>

        {capturing === "global" && (
          <div className="text-[11px] text-indigo-300">
            Нажмите сочетание с Ctrl / Alt / ⌘ или клавишу F1–F24 (Esc — отмена).
          </div>
        )}
        {globalError && (
          <div
            data-testid={`${testIdPrefix}-global-error`}
            className="flex items-center gap-1.5 text-[11px] text-rose-400"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{globalError}</span>
          </div>
        )}
        {globalStatus && !globalError && (
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{globalStatus}</span>
          </div>
        )}
      </div>
    </div>
  );
}
