import os from "node:os";

export const VIRTUAL_LINUX_IFACE_RE =
  /^(?:lo|docker\d*|br-[0-9a-f]+|veth[0-9a-f]+|virbr\d*|cni\d*|flannel\.\d+|cali[0-9a-f]+|tun\d*|tap\d*|wg\d*|tailscale\d*|podman\d*|kube-[a-z0-9-]+|dummy\d*)$/i;

const VIRTUAL_DARWIN_IFACE_RE =
  /^(?:lo\d*|utun\d*|awdl\d*|llw\d*|bridge\d*|gif\d*|stf\d*|anpi\d*|ap\d*|nan\d*|XHC\d*|pktap\d*)$/i;

export interface CpuSampleCounters {
  idle: number;
  total: number;
}

export interface ParsedMeminfo {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface CollectorState {
  prevCpu: CpuSampleCounters | null;
  prevNet: { rxBytes: number; txBytes: number; atMs: number } | null;
}

export function createCollectorState(): CollectorState {
  return { prevCpu: null, prevNet: null };
}

export function parseProcStatCpu(content: string): CpuSampleCounters | null {
  const firstLine = content.split("\n").find((line) => line.startsWith("cpu "));
  if (!firstLine) return null;
  const fields = firstLine
    .trim()
    .split(/\s+/)
    .slice(1)
    .map((v) => Number.parseInt(v, 10))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (fields.length < 4) return null;
  const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
  const total = fields.reduce((acc, v) => acc + v, 0);
  return { idle, total };
}

export function readOsCpuCounters(): CpuSampleCounters {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

export function computeCpuUsagePct(
  prev: CpuSampleCounters | null,
  curr: CpuSampleCounters,
): number {
  if (!prev) return 0;
  const deltaTotal = curr.total - prev.total;
  const deltaIdle = curr.idle - prev.idle;
  if (deltaTotal <= 0) return 0;
  const pct = ((deltaTotal - Math.max(0, deltaIdle)) / deltaTotal) * 100;
  return Number(Math.max(0, Math.min(100, pct)).toFixed(1));
}

export function parseProcMeminfo(content: string): ParsedMeminfo | null {
  const values = new Map<string, number>();
  for (const line of content.split("\n")) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i.exec(line.trim());
    if (match?.[1] && match[2]) {
      values.set(match[1], Number.parseInt(match[2], 10) * 1024);
    }
  }
  const totalBytes = values.get("MemTotal");
  if (!totalBytes || totalBytes <= 0) return null;
  const memAvailable = values.get("MemAvailable");
  const memFree = values.get("MemFree") ?? 0;
  const buffers = values.get("Buffers") ?? 0;
  const cached = values.get("Cached") ?? 0;
  const reclaimable = values.get("SReclaimable") ?? 0;
  const availableBytes = Math.min(
    totalBytes,
    memAvailable ?? memFree + buffers + cached + reclaimable,
  );
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const swapTotalBytes = values.get("SwapTotal") ?? 0;
  const swapFreeBytes = values.get("SwapFree") ?? swapTotalBytes;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  return { totalBytes, availableBytes, usedBytes, swapTotalBytes, swapUsedBytes };
}

export function parseProcNetDev(content: string): {
  rxBytes: number;
  txBytes: number;
  interfaces: string[];
} {
  const allNonLo: Array<{ name: string; rx: number; tx: number }> = [];
  const physical: Array<{ name: string; rx: number; tx: number }> = [];
  for (const line of content.split("\n")) {
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const name = line.slice(0, colonIdx).trim();
    if (!name || name === "lo") continue;
    const cols = line
      .slice(colonIdx + 1)
      .trim()
      .split(/\s+/);
    const rx = Number.parseInt(cols[0] ?? "", 10);
    const tx = Number.parseInt(cols[8] ?? "", 10);
    if (!Number.isFinite(rx) || !Number.isFinite(tx) || rx < 0 || tx < 0) continue;
    const entry = { name, rx, tx };
    allNonLo.push(entry);
    if (!VIRTUAL_LINUX_IFACE_RE.test(name)) {
      physical.push(entry);
    }
  }
  const chosen = physical.length > 0 ? physical : allNonLo;
  let rxBytes = 0;
  let txBytes = 0;
  for (const item of chosen) {
    rxBytes += item.rx;
    txBytes += item.tx;
  }
  return {
    rxBytes,
    txBytes,
    interfaces: chosen.map((c) => c.name),
  };
}

export function parseDarwinNetstat(output: string): {
  rxBytes: number;
  txBytes: number;
  interfaces: string[];
} {
  const seen = new Map<string, { rx: number; tx: number }>();
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Name")) continue;
    const cols = line.split(/\s+/);
    const rawName = cols[0];
    const network = cols[2] ?? "";
    if (!rawName || rawName.endsWith("*")) continue;
    const name = rawName;
    if (!network.startsWith("<Link#") || VIRTUAL_DARWIN_IFACE_RE.test(name)) continue;
    if (seen.has(name)) continue;
    const hasAddress = cols.length >= 11;
    const ibytesIdx = hasAddress ? 6 : 5;
    const obytesIdx = hasAddress ? 9 : 8;
    const rx = Number.parseInt(cols[ibytesIdx] ?? "", 10);
    const tx = Number.parseInt(cols[obytesIdx] ?? "", 10);
    if (!Number.isFinite(rx) || !Number.isFinite(tx) || rx < 0 || tx < 0) continue;
    seen.set(name, { rx, tx });
  }
  let rxBytes = 0;
  let txBytes = 0;
  for (const v of seen.values()) {
    rxBytes += v.rx;
    txBytes += v.tx;
  }
  return { rxBytes, txBytes, interfaces: Array.from(seen.keys()) };
}
