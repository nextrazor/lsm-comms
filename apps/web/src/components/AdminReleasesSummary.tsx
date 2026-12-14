import type { ClientReleaseDTO, ClientReleasePlatform } from "@lsm/shared/client";
import { Upload } from "lucide-react";
import {
  CLIENT_PLATFORM_INFO,
  CLIENT_PLATFORMS_ORDERED,
  formatBytesMb,
} from "../lib/clientDownloads";

export interface AdminReleasesSummaryProps {
  releases: ClientReleaseDTO[];
  onSelectPlatform: (platform: ClientReleasePlatform) => void;
}

function formatDateRu(iso: string): string {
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

/**
 * Compact 6-platform status matrix at the top of the Admin Releases tab.
 */
export function AdminReleasesSummary({ releases, onSelectPlatform }: AdminReleasesSummaryProps) {
  return (
    <div
      data-testid="admin-releases-summary"
      className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
    >
      {CLIENT_PLATFORMS_ORDERED.map((platform) => {
        const info = CLIENT_PLATFORM_INFO[platform];
        const active = releases.find((r) => r.platform === platform && r.isActive) ?? null;

        return (
          <div
            key={platform}
            data-testid={`admin-release-summary-${platform}`}
            className="flex flex-col justify-between gap-2.5 rounded-xl border border-white/[0.06] bg-surface p-3"
          >
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-white">{info.label}</span>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    info.autoBuiltByWorker
                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                      : "border-amber-500/35 bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {info.autoBuiltByWorker ? "Авто-воркер" : "Загрузка админом"}
                </span>
              </div>
              {active ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                    v{active.version}
                  </span>
                  <span>{formatBytesMb(active.sizeBytes)}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">{formatDateRu(active.createdAt)}</span>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">Не загружена</div>
              )}
            </div>
            <div>
              <button
                type="button"
                data-testid={`admin-release-select-${platform}`}
                onClick={() => {
                  onSelectPlatform(platform);
                  document.getElementById("admin-release-file-input")?.focus();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <Upload className="h-3 w-3" />
                <span>Загрузить для этой ОС</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
