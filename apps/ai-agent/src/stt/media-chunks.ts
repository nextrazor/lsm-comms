import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_STT_SEGMENT_SEC = 180;

export function buildSilentWavBase64(sec = 0.5): string {
  const sr = 16_000;
  const dataSize = Math.floor(sr * sec) * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf.toString("base64");
}

export function formatTimecodeOffset(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Extracts ONLY the audio track (`-vn`, ignoring video frames) into 16kHz mono PCM WAV
 * segments of `segmentSec` seconds so long recordings never hit STT/HTTP timeouts.
 */
export async function extractAudioSegmentsForStt(
  mediaPath: string,
  tmpDir: string,
  segmentSec = DEFAULT_STT_SEGMENT_SEC,
): Promise<string[]> {
  const segPattern = path.join(tmpDir, "stt_chunk_%04d.wav");
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        mediaPath,
        "-vn",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        "-f",
        "segment",
        "-segment_time",
        String(segmentSec),
        "-reset_timestamps",
        "1",
        segPattern,
      ],
      { timeout: 300_000 },
    );
    const entries = await fs.readdir(tmpDir);
    const chunks = entries
      .filter((name) => name.startsWith("stt_chunk_") && name.endsWith(".wav"))
      .sort()
      .map((name) => path.join(tmpDir, name));
    if (chunks.length > 0) return chunks;
  } catch (err) {
    console.warn("[plushkin:stt] ffmpeg audio segment extraction failed:", err);
  }
  return [mediaPath];
}

export function joinSegmentTranscripts(
  parts: Array<{ index: number; text: string }>,
  totalChunks: number,
  segmentSec = DEFAULT_STT_SEGMENT_SEC,
): string | null {
  const cleaned = parts
    .map((p) => ({ index: p.index, text: p.text.trim() }))
    .filter((p) => p.text.length > 0);
  if (cleaned.length === 0) return null;
  if (totalChunks <= 1)
    return cleaned
      .map((p) => p.text)
      .join(" ")
      .trim();
  return cleaned
    .map((p) => `[${formatTimecodeOffset(p.index * segmentSec)}] ${p.text}`)
    .join("\n")
    .trim();
}
