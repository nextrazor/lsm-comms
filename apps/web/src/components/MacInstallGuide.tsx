import type { ClientReleaseDTO } from "@lsm/shared/client";
import { Check, Copy, ShieldCheck, Terminal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildMacTerminalInstallCommand, MAC_UNLOCK_COMMAND } from "../lib/clientDownloads";

interface MacInstallGuideProps {
  release: Pick<ClientReleaseDTO, "downloadUrl" | "sha256">;
}

export function MacInstallGuide({ release }: MacInstallGuideProps) {
  const [copiedKind, setCopiedKind] = useState<"install" | "unlock" | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const terminalInstallCommand = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : "https://localhost";
    return buildMacTerminalInstallCommand(origin, release);
  }, [release]);

  const handleCopy = async (kind: "install" | "unlock", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedKind(null), 2000);
    } catch {
      /* ignore clipboard deny */
    }
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-surface/75 p-3 text-xs">
      <div className="flex items-start gap-2 text-fg-secondary">
        <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-fg">
              Установка в 1 команду через Терминал (без предупреждений Gatekeeper)
            </span>
            <button
              type="button"
              data-testid="copy-mac-terminal-install-btn"
              onClick={() => void handleCopy("install", terminalInstallCommand)}
              className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface-elevated px-2 py-1 text-[11px] text-fg-secondary transition hover:bg-surface-hover hover:text-fg cursor-pointer"
            >
              {copiedKind === "install" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Копировать команду</span>
                </>
              )}
            </button>
          </div>
          <code className="block max-h-20 overflow-x-auto rounded-lg border border-line bg-canvas/80 px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed text-fg-secondary select-all">
            {terminalInstallCommand}
          </code>
        </div>
      </div>

      <div className="flex items-start gap-2 border-t border-line pt-2.5 text-[11px] text-fg-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="font-medium text-fg">
            Если после установки из .dmg macOS показывает «Not Opened» / «Apple could not verify…»
          </div>
          <p className="text-fg-secondary">
            Без Терминала: нажмите «Done» (не «Move to Bin») → откройте Системные настройки →
            Конфиденциальность и безопасность (Privacy &amp; Security) → прокрутите вниз и нажмите
            «Всё равно открыть» (Open Anyway).
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span>Или снимите карантин в Терминале:</span>
            <button
              type="button"
              data-testid="copy-mac-unlock-btn"
              onClick={() => void handleCopy("unlock", MAC_UNLOCK_COMMAND)}
              className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface-elevated px-2 py-0.5 text-[11px] text-fg-secondary transition hover:bg-surface-hover hover:text-fg cursor-pointer"
            >
              {copiedKind === "unlock" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Копировать</span>
                </>
              )}
            </button>
          </div>
          <code className="block overflow-x-auto rounded-lg border border-line bg-canvas/80 px-2.5 py-1 font-mono text-[10.5px] text-fg-secondary select-all">
            {MAC_UNLOCK_COMMAND}
          </code>
          <p className="text-[10.5px] text-fg-dim">
            После первого запуска последующие автообновления внутри приложения работают без этих
            предупреждений.
          </p>
        </div>
      </div>
    </div>
  );
}
