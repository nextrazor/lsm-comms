import {
  bytesPerSecToMbps,
  formatNetworkRate,
  formatPeakMetricValue,
  formatSystemBytes,
  type SystemAnalyticsThresholdsDTO,
  type SystemLiveSnapshotDTO,
  type SystemPeakCauseCategory,
  type SystemPeakDetailsDTO,
  type SystemPeakMetric,
  type SystemPeakSeverity,
  type SystemRoomSnapshotDTO,
  type SystemTopCallLoadDTO,
} from "@lsm/shared";

export const DEFAULT_SYSTEM_THRESHOLDS: SystemAnalyticsThresholdsDTO = {
  cpuWarnPct: 75,
  cpuCritPct: 90,
  ramWarnPct: 80,
  ramCritPct: 92,
  diskWarnPct: 80,
  diskCritPct: 92,
  netWarnMbps: 40,
  netCritMbps: 120,
};

export function resolveEffectiveThresholds(
  netLinkSpeedMbps: number | null,
): SystemAnalyticsThresholdsDTO {
  if (netLinkSpeedMbps && netLinkSpeedMbps > 0 && netLinkSpeedMbps < 1000) {
    return {
      ...DEFAULT_SYSTEM_THRESHOLDS,
      netWarnMbps: Math.max(10, Math.round(netLinkSpeedMbps * 0.5)),
      netCritMbps: Math.max(20, Math.round(netLinkSpeedMbps * 0.8)),
    };
  }
  return { ...DEFAULT_SYSTEM_THRESHOLDS };
}

function roomLoadWeight(room: SystemRoomSnapshotDTO): number {
  return (
    room.participants * 1.5 +
    room.videoTracks * 3 +
    room.screenShares * 4.5 +
    (room.recording ? 6 : 0) +
    room.aiSessions * 4
  );
}

export function sortRoomsByImpact(rooms: SystemRoomSnapshotDTO[]): SystemRoomSnapshotDTO[] {
  return [...rooms].sort((a, b) => roomLoadWeight(b) - roomLoadWeight(a));
}

function formatRoomBrief(room: SystemRoomSnapshotDTO): string {
  const details: string[] = [`${room.participants} уч.`];
  if (room.videoTracks > 0) details.push(`${room.videoTracks} кам.`);
  if (room.screenShares > 0) details.push(`${room.screenShares} экр.`);
  if (room.recording) details.push("запись");
  if (room.aiSessions > 0) details.push("ИИ");
  return `«${room.title}» (${details.join(", ")})`;
}

export function buildPeakRecordSummary(
  metric: SystemPeakMetric | "participants",
  ctx: {
    activeRooms: number;
    activeParticipants: number;
    activeVideoTracks: number;
    activeScreenShares: number;
    activeRecordings: number;
    activeAiSessions: number;
    rooms: SystemRoomSnapshotDTO[];
    diskUsedBytes?: number;
    diskTotalBytes?: number;
  },
): string {
  if (metric === "disk") {
    const usedStr = ctx.diskUsedBytes ? formatSystemBytes(ctx.diskUsedBytes) : "—";
    const totalStr = ctx.diskTotalBytes ? formatSystemBytes(ctx.diskTotalBytes) : "—";
    return `Занято ${usedStr} из ${totalStr}`;
  }

  const sorted = sortRoomsByImpact(ctx.rooms);
  const top = sorted[0];
  if (!top) {
    if (ctx.activeRecordings > 0) return `Серверная запись (${ctx.activeRecordings})`;
    if (ctx.activeAiSessions > 0) return `Фоновая работа ИИ-агента (${ctx.activeAiSessions})`;
    return "Без активных созвонов (фоновая нагрузка стенда)";
  }

  const extraRooms = sorted.length > 1 ? ` + ещё ${sorted.length - 1} созв.` : "";
  if (metric === "participants") {
    return `${ctx.activeParticipants} уч. в ${ctx.activeRooms} созв., лидер ${formatRoomBrief(top)}`;
  }
  return `Созвон ${formatRoomBrief(top)}${extraRooms}`;
}

export interface TriggeredPeakCandidate {
  metric: SystemPeakMetric;
  severity: SystemPeakSeverity;
  peakValue: number;
  thresholdValue: number;
  causeCategory: SystemPeakCauseCategory;
  summary: string;
  details: SystemPeakDetailsDTO;
}

function analyzePeakAttribution(
  metric: SystemPeakMetric,
  peakValue: number,
  snapshot: SystemLiveSnapshotDTO,
): { causeCategory: SystemPeakCauseCategory; summary: string; details: SystemPeakDetailsDTO } {
  const sortedRooms = sortRoomsByImpact(snapshot.rooms);
  const topRoom = sortedRooms[0] ?? null;
  const factors: string[] = [];
  const recommendations: string[] = [];

  if (snapshot.activeRooms > 0) {
    factors.push(
      `${snapshot.activeRooms} активн. созвон(ов), всего ${snapshot.activeParticipants} участников`,
    );
  }
  if (snapshot.activeVideoTracks > 0) {
    factors.push(`${snapshot.activeVideoTracks} активных видеокамер`);
  }
  if (snapshot.activeScreenShares > 0) {
    factors.push(`${snapshot.activeScreenShares} демонстраций экрана`);
  }
  if (snapshot.activeRecordings > 0) {
    factors.push(`Серверная запись LiveKit Egress (${snapshot.activeRecordings})`);
  }
  if (snapshot.activeAiSessions > 0) {
    factors.push(`Активные сессии ИИ-агента «Плюшкин» (${snapshot.activeAiSessions})`);
  }
  if (snapshot.onlineUsers > 0) {
    factors.push(`Онлайн в системе: ${snapshot.onlineUsers} пользователей`);
  }

  let causeCategory: SystemPeakCauseCategory = "background_or_external";
  let summary = "";

  if (metric === "disk") {
    causeCategory = "storage_growth";
    summary = `Заполнение диска достигло ${peakValue.toFixed(1)}% (${formatSystemBytes(snapshot.diskUsedBytes)} из ${formatSystemBytes(snapshot.diskTotalBytes)})`;
    factors.push(`Свободно на диске: ${formatSystemBytes(snapshot.diskAvailableBytes)}`);
    recommendations.push(
      "Проверьте объём записей встреч и вложений в S3 (вкладка «Квоты и политики») и размер Docker-логов/образов на хосте",
    );
  } else if (metric === "network") {
    const rateLabel = formatPeakMetricValue("network", peakValue);
    if (topRoom) {
      causeCategory =
        snapshot.activeScreenShares > 0 || snapshot.activeVideoTracks >= 6
          ? "high_video_screenshare"
          : "high_network_call";
      const extra = sortedRooms.length > 1 ? ` и ещё ${sortedRooms.length - 1} созв.` : "";
      summary = `Пик сети ${rateLabel} (↓ ${formatNetworkRate(snapshot.netRxBytesPerSec)} / ↑ ${formatNetworkRate(snapshot.netTxBytesPerSec)}) во время созвона ${formatRoomBrief(topRoom)}${extra}`;
      recommendations.push(
        "Для снижения трафика на крупных встречах используйте Simulcast / пониженный видеопресет и ограничивайте одновременные камеры",
      );
    } else {
      causeCategory = "background_or_external";
      summary = `Сетевой всплеск ${rateLabel} вне активных созвонов (загрузка файлов, бэкапы или внешний трафик стенда)`;
      recommendations.push(
        "Проверьте массовые скачивания записей/релизов, синхронизацию Exchange или сторонние сервисы на сервере",
      );
    }
  } else if (metric === "cpu") {
    if (snapshot.activeRecordings > 0 && snapshot.activeParticipants < 12) {
      causeCategory = "recording_egress";
      summary = `Пик процессора ${peakValue.toFixed(1)}% из-за серверной записи (LiveKit Egress)${topRoom ? ` на встрече ${formatRoomBrief(topRoom)}` : ""}`;
      recommendations.push(
        "Для встреч без презентаций используйте лёгкий режим записи «Только звук» (MP3) или ограничьте число одновременных видеозаписей",
      );
    } else if (snapshot.activeAiSessions > 0 && snapshot.activeParticipants < 10) {
      causeCategory = "ai_agent_load";
      summary = `Высокая нагрузка на CPU ${peakValue.toFixed(1)}% при работе ИИ-агента «Плюшкин» (STT/TTS)${topRoom ? ` на встрече ${formatRoomBrief(topRoom)}` : ""}`;
      recommendations.push(
        "При регулярных пиках от локального STT/TTS рассмотрите вынос Whisper/LLM на отдельный узел или внешний API",
      );
    } else if (snapshot.activeParticipants >= 8 || (topRoom && snapshot.activeRooms > 0)) {
      causeCategory =
        snapshot.activeVideoTracks >= 6 || snapshot.activeScreenShares >= 2
          ? "high_video_screenshare"
          : "many_participants";
      const extra = sortedRooms.length > 1 ? ` (+${sortedRooms.length - 1} созв.)` : "";
      summary = `Перегрузка CPU ${peakValue.toFixed(1)}% из-за большого числа участников (${snapshot.activeParticipants} уч.): ${topRoom ? formatRoomBrief(topRoom) : ""}${extra}`;
      recommendations.push(
        "На крупных встречах отключайте лишние камеры/записи и убедитесь, что LiveKit настроен с адекватным лимитом vCPU",
      );
    } else {
      causeCategory = "background_or_external";
      summary = `Всплеск CPU ${peakValue.toFixed(1)}% (load ${snapshot.loadAvg1m}) без активных созвонов — фоновая или внешняя нагрузка хоста`;
      recommendations.push(
        "Проверьте фоновую транскрибацию записей, сборку релизов, бэкапы PostgreSQL или соседние контейнеры на хосте",
      );
    }
  } else if (snapshot.activeRecordings > 0) {
    causeCategory = "recording_egress";
    summary = `Пик оперативной памяти ${peakValue.toFixed(1)}% (${formatSystemBytes(snapshot.ramUsedBytes)} / ${formatSystemBytes(snapshot.ramTotalBytes)}) при активной видеозаписи${topRoom ? ` ${formatRoomBrief(topRoom)}` : ""}`;
    recommendations.push(
      "LiveKit Egress (Chromium) потребляет до 2–3 ГБ RAM на запись — избегайте параллельных видеозаписей на стенде с ограниченной ОЗУ",
    );
  } else if (snapshot.activeAiSessions > 0) {
    causeCategory = "ai_agent_load";
    summary = `Высокое потребление RAM ${peakValue.toFixed(1)}% при активных моделях ИИ-агента «Плюшкин» (${snapshot.activeAiSessions} сесс.)`;
    recommendations.push(
      "Проверьте параметр PLUSHKIN_STT_IDLE_UNLOAD_SEC и лимиты памяти контейнера ai-agent",
    );
  } else if (topRoom) {
    causeCategory = "many_participants";
    summary = `Потребление RAM достигло ${peakValue.toFixed(1)}% во время созвона ${formatRoomBrief(topRoom)}`;
    recommendations.push(
      "Отслеживайте утечки памяти и лимиты контейнеров в docker-compose.prod.yml",
    );
  } else {
    causeCategory = "background_or_external";
    summary = `Высокое потребление RAM ${peakValue.toFixed(1)}% (${formatSystemBytes(snapshot.ramUsedBytes)} / ${formatSystemBytes(snapshot.ramTotalBytes)}) в простое созвонов`;
    recommendations.push(
      "Проверьте кэш PostgreSQL/SeaweedFS, загруженные STT/TTS модели и сторонние процессы на хосте",
    );
  }

  return {
    causeCategory,
    summary,
    details: {
      rooms: sortedRooms.slice(0, 8),
      factors,
      recommendations,
    },
  };
}

export function evaluateSamplePeaks(
  snapshot: SystemLiveSnapshotDTO,
  thresholds: SystemAnalyticsThresholdsDTO,
): TriggeredPeakCandidate[] {
  const candidates: TriggeredPeakCandidate[] = [];

  const checkMetric = (
    metric: SystemPeakMetric,
    value: number,
    warnThreshold: number,
    critThreshold: number,
  ) => {
    if (value < warnThreshold) return;
    const severity: SystemPeakSeverity = value >= critThreshold ? "critical" : "warning";
    const thresholdValue = severity === "critical" ? critThreshold : warnThreshold;
    const attribution = analyzePeakAttribution(metric, value, snapshot);
    candidates.push({
      metric,
      severity,
      peakValue: Number(value.toFixed(2)),
      thresholdValue,
      ...attribution,
    });
  };

  checkMetric("cpu", snapshot.cpuPeakPct, thresholds.cpuWarnPct, thresholds.cpuCritPct);
  checkMetric("ram", snapshot.ramUsagePct, thresholds.ramWarnPct, thresholds.ramCritPct);
  checkMetric("disk", snapshot.diskUsagePct, thresholds.diskWarnPct, thresholds.diskCritPct);
  const netMbps = bytesPerSecToMbps(snapshot.netPeakBytesPerSec);
  checkMetric("network", netMbps, thresholds.netWarnMbps, thresholds.netCritMbps);

  return candidates;
}

export interface SampleForCallAggregation {
  sampledAt: Date;
  cpuPeakPct: number;
  ramUsagePct: number;
  netPeakBytesPerSec: number;
  roomsSnapshot: SystemRoomSnapshotDTO[];
}

export function aggregateTopCallsFromSamples(
  samples: SampleForCallAggregation[],
  thresholds: SystemAnalyticsThresholdsDTO = DEFAULT_SYSTEM_THRESHOLDS,
  limit = 15,
): SystemTopCallLoadDTO[] {
  interface Acc {
    callSessionId: string | null;
    roomName: string;
    title: string;
    kind: SystemRoomSnapshotDTO["kind"];
    samplesCount: number;
    firstSeenAt: Date;
    lastSeenAt: Date;
    maxParticipants: number;
    maxVideoTracks: number;
    maxScreenShares: number;
    hadRecording: boolean;
    hadAiAgent: boolean;
    peakCpuPct: number;
    sumCpuPct: number;
    peakRamPct: number;
    peakNetBps: number;
    sumNetBps: number;
  }

  const map = new Map<string, Acc>();
  for (const s of samples) {
    if (!Array.isArray(s.roomsSnapshot) || s.roomsSnapshot.length === 0) continue;
    for (const room of s.roomsSnapshot) {
      const key = room.callSessionId ?? room.roomName;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          callSessionId: room.callSessionId,
          roomName: room.roomName,
          title: room.title,
          kind: room.kind,
          samplesCount: 1,
          firstSeenAt: s.sampledAt,
          lastSeenAt: s.sampledAt,
          maxParticipants: room.participants,
          maxVideoTracks: room.videoTracks,
          maxScreenShares: room.screenShares,
          hadRecording: room.recording,
          hadAiAgent: room.aiSessions > 0,
          peakCpuPct: s.cpuPeakPct,
          sumCpuPct: s.cpuPeakPct,
          peakRamPct: s.ramUsagePct,
          peakNetBps: s.netPeakBytesPerSec,
          sumNetBps: s.netPeakBytesPerSec,
        });
      } else {
        existing.samplesCount += 1;
        if (s.sampledAt < existing.firstSeenAt) existing.firstSeenAt = s.sampledAt;
        if (s.sampledAt > existing.lastSeenAt) existing.lastSeenAt = s.sampledAt;
        if (room.title && existing.title.startsWith("Комната ")) existing.title = room.title;
        existing.maxParticipants = Math.max(existing.maxParticipants, room.participants);
        existing.maxVideoTracks = Math.max(existing.maxVideoTracks, room.videoTracks);
        existing.maxScreenShares = Math.max(existing.maxScreenShares, room.screenShares);
        existing.hadRecording = existing.hadRecording || room.recording;
        existing.hadAiAgent = existing.hadAiAgent || room.aiSessions > 0;
        existing.peakCpuPct = Math.max(existing.peakCpuPct, s.cpuPeakPct);
        existing.sumCpuPct += s.cpuPeakPct;
        existing.peakRamPct = Math.max(existing.peakRamPct, s.ramUsagePct);
        existing.peakNetBps = Math.max(existing.peakNetBps, s.netPeakBytesPerSec);
        existing.sumNetBps += s.netPeakBytesPerSec;
      }
    }
  }

  const results: SystemTopCallLoadDTO[] = [];
  for (const acc of map.values()) {
    const peakNetMbps = bytesPerSecToMbps(acc.peakNetBps);
    const cpuRatio = acc.peakCpuPct / Math.max(1, thresholds.cpuWarnPct);
    const ramRatio = acc.peakRamPct / Math.max(1, thresholds.ramWarnPct);
    const netRatio = peakNetMbps / Math.max(1, thresholds.netWarnMbps);
    const maxRatio = Math.max(cpuRatio, ramRatio, netRatio);

    let primaryBottleneck: SystemPeakMetric | "balanced" = "balanced";
    let diagnosis = "Штатная нагрузка на ресурсы стенда";

    if (maxRatio >= 0.75) {
      if (netRatio >= cpuRatio && netRatio >= ramRatio) {
        primaryBottleneck = "network";
        diagnosis = `Высокая сетевая нагрузка (${formatNetworkRate(acc.peakNetBps)}): ${acc.maxParticipants} уч., ${acc.maxVideoTracks} кам., ${acc.maxScreenShares} экр.`;
      } else if (cpuRatio >= ramRatio) {
        primaryBottleneck = "cpu";
        const reasons: string[] = [];
        if (acc.maxParticipants >= 8) reasons.push(`${acc.maxParticipants} участников`);
        if (acc.hadRecording) reasons.push("видеозапись Egress");
        if (acc.hadAiAgent) reasons.push("ИИ-агент");
        if (reasons.length === 0) reasons.push(`${acc.maxVideoTracks} видеопотоков`);
        diagnosis = `Нагрузка на CPU (${acc.peakCpuPct.toFixed(1)}%): ${reasons.join(" + ")}`;
      } else {
        primaryBottleneck = "ram";
        diagnosis = `Нагрузка на RAM (${acc.peakRamPct.toFixed(1)}%): ${acc.hadRecording ? "запись Egress" : acc.hadAiAgent ? "модели ИИ" : `${acc.maxParticipants} уч.`}`;
      }
    }

    results.push({
      callSessionId: acc.callSessionId,
      roomName: acc.roomName,
      title: acc.title,
      kind: acc.kind,
      samplesCount: acc.samplesCount,
      firstSeenAt: acc.firstSeenAt.toISOString(),
      lastSeenAt: acc.lastSeenAt.toISOString(),
      maxParticipants: acc.maxParticipants,
      maxVideoTracks: acc.maxVideoTracks,
      maxScreenShares: acc.maxScreenShares,
      hadRecording: acc.hadRecording,
      hadAiAgent: acc.hadAiAgent,
      peakCpuPct: Number(acc.peakCpuPct.toFixed(1)),
      avgCpuPct: Number((acc.sumCpuPct / acc.samplesCount).toFixed(1)),
      peakRamPct: Number(acc.peakRamPct.toFixed(1)),
      peakNetBps: Math.round(acc.peakNetBps),
      avgNetBps: Math.round(acc.sumNetBps / acc.samplesCount),
      primaryBottleneck,
      diagnosis,
    });
  }

  return results
    .sort((a, b) => {
      const scoreA = a.peakCpuPct + bytesPerSecToMbps(a.peakNetBps) * 1.2 + a.maxParticipants * 2;
      const scoreB = b.peakCpuPct + bytesPerSecToMbps(b.peakNetBps) * 1.2 + b.maxParticipants * 2;
      return scoreB - scoreA;
    })
    .slice(0, limit);
}
