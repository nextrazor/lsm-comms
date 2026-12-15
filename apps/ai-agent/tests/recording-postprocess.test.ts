import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSilentWavBase64,
  formatTimecodeOffset,
  joinSegmentTranscripts,
} from "../src/stt/media-chunks.js";
import { resolveRecordingDownloadUrl } from "../src/stt/postprocess.js";

describe("recording postprocess audio chunking and download URL resolution", () => {
  it("formats timecodes as MM:SS under one hour and HH:MM:SS at/above one hour", () => {
    assert.equal(formatTimecodeOffset(0), "00:00");
    assert.equal(formatTimecodeOffset(180), "03:00");
    assert.equal(formatTimecodeOffset(3665), "01:01:05");
  });

  it("joins single-chunk transcript without timecode prefix and multi-chunk with offsets", () => {
    assert.equal(joinSegmentTranscripts([{ index: 0, text: "  Привет всем  " }], 1), "Привет всем");
    assert.equal(
      joinSegmentTranscripts(
        [
          { index: 0, text: "Начало встречи" },
          { index: 1, text: "   " },
          { index: 2, text: "Итоги и задачи" },
        ],
        3,
        180,
      ),
      "[00:00] Начало встречи\n[06:00] Итоги и задачи",
    );
    assert.equal(joinSegmentTranscripts([{ index: 0, text: "   " }], 1), null);
  });

  it("rewrites connector recording download URL to internal API_PUBLIC_URL origin", () => {
    const prev = process.env.API_PUBLIC_URL;
    process.env.API_PUBLIC_URL = "http://api:4000";
    try {
      const rewritten = resolveRecordingDownloadUrl(
        "https://example.internal/api/v1/connector/recordings/abc-123/download?token=xyz",
      );
      assert.equal(
        rewritten,
        "http://api:4000/api/v1/connector/recordings/abc-123/download?token=xyz",
      );
      const external = resolveRecordingDownloadUrl("https://cdn.example.org/file.mp4");
      assert.equal(external, "https://cdn.example.org/file.mp4");
    } finally {
      if (prev === undefined) delete process.env.API_PUBLIC_URL;
      else process.env.API_PUBLIC_URL = prev;
    }
  });

  it("builds a valid RIFF/WAVE silent PCM buffer", () => {
    const buf = Buffer.from(buildSilentWavBase64(0.25), "base64");
    assert.equal(buf.toString("ascii", 0, 4), "RIFF");
    assert.equal(buf.toString("ascii", 8, 12), "WAVE");
    assert.equal(buf.length, 44 + 8000);
  });
});
