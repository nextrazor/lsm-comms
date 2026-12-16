import {
  formatNetworkRate,
  formatSystemBytes,
  type SystemMetricPointDTO,
  type SystemStorageBreakdownDTO,
} from "@lsm/shared/client";
import { Activity, Users, Video } from "lucide-react";
import { ADMIN_CLS } from "./adminPanelUtils";

interface AdminSystemPointInspectorProps {
  series: SystemMetricPointDTO[];
  selectedIdx: number | null;
  onSelectIdx: (idx: number | null) => void;
  storageBreakdown: SystemStorageBreakdownDTO;
}

function formatFullTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminSystemPointInspector({
  series,
  selectedIdx,
  onSelectIdx,
  storageBreakdown,
}: AdminSystemPointInspectorProps) {
  const activePoint =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < series.length
      ? series[selectedIdx]
      : (series[series.length - 1] ?? null);

  const diskTotal = Math.max(1, storageBreakdown.diskTotalBytes);
  const s3RecPct = Math.min(100, (storageBreakdown.s3RecordingsBytes / diskTotal) * 100);
  const s3AttPct = Math.min(100, (storageBreakdown.s3AttachmentsBytes / diskTotal) * 100);
  const pgPct = Math.min(100, (storageBreakdown.postgresDbBytes / diskTotal) * 100);
  const otherUsedBytes = Math.max(
    0,
    storageBreakdown.diskUsedBytes -
      storageBreakdown.s3TotalBytes -
      storageBreakdown.postgresDbBytes,
  );
  const otherPct = Math.min(
    Math.max(0, 100 - s3RecPct - s3AttPct - pgPct),
    (otherUsedBytes / diskTotal) * 100,
  );

  return (
    <div className="space-y-3">
      {activePoint && (
        <div
          data-testid="admin-stand-point-inspector"
          className={`${ADMIN_CLS.card} p-3.5 space-y-2.5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-white">
              <Activity className="h-3.5 w-3.5 text-violet-300" />
              <span>
                Срез момента:{" "}
                <strong className="text-violet-200">{formatFullTime(activePoint.timestamp)}</strong>
              </span>
              <span className="text-[11px] text-slate-400">
                (замеров в бакете: {activePoint.sampleCount})
              </span>
            </div>
            {selectedIdx !== null && (
              <button
                type="button"
                onClick={() => onSelectIdx(null)}
                className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                К последнему замеру
              </button>
            )}
          </div>

          {series.length > 1 && (
            <div className="flex items-center gap-2 text-[10px] text-slate-400">
              <span>Таймлайн:</span>
              <input
                type="range"
                aria-label="Выбор момента на графике"
                min={0}
                max={series.length - 1}
                value={selectedIdx ?? series.length - 1}
                onChange={(e) => onSelectIdx(Number(e.target.value))}
                className="h-1.5 flex-1 accent-violet-400 cursor-pointer"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 text-[11px] tabular-nums">
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">CPU (ср / пик)</div>
              <div className="font-semibold text-white">
                {activePoint.cpuAvgPct}% / {activePoint.cpuMaxPct}%
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">RAM (пик)</div>
              <div className="font-semibold text-white">
                {activePoint.ramMaxPct}% ({formatSystemBytes(activePoint.ramMaxUsedBytes)})
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">Сеть (пик)</div>
              <div className="font-semibold text-emerald-300">
                {formatNetworkRate(activePoint.netTotalMaxBps)}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">Сеть ↓ / ↑</div>
              <div className="font-semibold text-slate-200">
                {formatNetworkRate(activePoint.netRxAvgBps)} /{" "}
                {formatNetworkRate(activePoint.netTxAvgBps)}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">ВКС (комн / уч)</div>
              <div className="font-semibold text-violet-200">
                {activePoint.activeRoomsMax} / {activePoint.activeParticipantsMax}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
              <div className="text-slate-400">Онлайн / Записи / ИИ</div>
              <div className="font-semibold text-slate-200">
                {activePoint.onlineUsersMax} / {activePoint.activeRecordingsMax} /{" "}
                {activePoint.activeAiSessionsMax}
              </div>
            </div>
          </div>

          {activePoint.peakRooms.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                <Video className="h-3.5 w-3.5 text-violet-300" />
                <span>Активные созвоны в этот момент:</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activePoint.peakRooms.map((r) => (
                  <div
                    key={`${r.roomName}-${r.participants}`}
                    className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-violet-400/20 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-100"
                  >
                    <span className="font-medium">{r.title}</span>
                    <span className="inline-flex items-center gap-0.5 text-slate-300">
                      <Users className="h-3 w-3" />
                      {r.participants}
                    </span>
                    {r.videoTracks > 0 && (
                      <span className="rounded bg-sky-500/20 px-1 text-[10px] text-sky-200">
                        {r.videoTracks} кам.
                      </span>
                    )}
                    {r.screenShares > 0 && (
                      <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-200">
                        {r.screenShares} экр.
                      </span>
                    )}
                    {r.recording && (
                      <span className="rounded bg-rose-500/25 px-1 text-[10px] text-rose-200">
                        Запись
                      </span>
                    )}
                    {r.aiSessions > 0 && (
                      <span className="rounded bg-emerald-500/20 px-1 text-[10px] text-emerald-200">
                        ИИ
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-400">
              В этот момент активных ВКС-созвонов не было (наведение на любой график или перемещение
              ползунка обновляет детализацию момента).
            </div>
          )}
        </div>
      )}

      <div className={`${ADMIN_CLS.card} p-3.5 space-y-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-slate-200">Структура использования диска стенда</span>
          <span className="text-[11px] text-slate-400 tabular-nums">
            Занято {formatSystemBytes(storageBreakdown.diskUsedBytes)} из{" "}
            {formatSystemBytes(storageBreakdown.diskTotalBytes)} · Свободно{" "}
            <strong className="text-emerald-300">
              {formatSystemBytes(storageBreakdown.diskAvailableBytes)}
            </strong>
          </span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
          {s3RecPct > 0 && (
            <div
              style={{ width: `${Math.max(0.8, s3RecPct)}%` }}
              className="bg-rose-400"
              title={`Записи встреч (S3): ${formatSystemBytes(storageBreakdown.s3RecordingsBytes)}`}
            />
          )}
          {s3AttPct > 0 && (
            <div
              style={{ width: `${Math.max(0.8, s3AttPct)}%` }}
              className="bg-amber-400"
              title={`Файлы и вложения (S3): ${formatSystemBytes(storageBreakdown.s3AttachmentsBytes)}`}
            />
          )}
          {pgPct > 0 && (
            <div
              style={{ width: `${Math.max(0.8, pgPct)}%` }}
              className="bg-sky-400"
              title={`База PostgreSQL: ${formatSystemBytes(storageBreakdown.postgresDbBytes)}`}
            />
          )}
          {otherPct > 0 && (
            <div
              style={{ width: `${Math.max(0.8, otherPct)}%` }}
              className="bg-slate-500/70"
              title={`ОС / Docker / Прочее: ${formatSystemBytes(otherUsedBytes)}`}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-400" />
            Записи S3: {formatSystemBytes(storageBreakdown.s3RecordingsBytes)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Вложения S3: {formatSystemBytes(storageBreakdown.s3AttachmentsBytes)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            PostgreSQL: {formatSystemBytes(storageBreakdown.postgresDbBytes)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-slate-500/70" />
            ОС / Docker / Прочее: {formatSystemBytes(otherUsedBytes)}
          </span>
        </div>
      </div>
    </div>
  );
}
