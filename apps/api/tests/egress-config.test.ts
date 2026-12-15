import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  EGRESS_CLIENT_REQUEST_TIMEOUT_SEC,
  isLivekitEgressErrorStatus,
} from "../src/services/livekit.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

function extractNumericField(yaml: string, key: string): number {
  const match = new RegExp(`^\\s*${key}:\\s*([0-9]+(?:\\.[0-9]+)?)\\s*$`, "m").exec(yaml);
  assert.ok(match, `Expected numeric YAML field "${key}"`);
  return Number(match[1]);
}

function extractComposeServiceBlock(yaml: string, serviceName: string): string {
  const start = yaml.indexOf(`  ${serviceName}:`);
  assert.notEqual(start, -1, `Expected service "${serviceName}" in compose file`);
  const rest = yaml.slice(start + 1);
  const nextService = /\n {2}[a-z0-9_-]+:\n/.exec(rest);
  return nextService ? yaml.slice(start, start + 1 + nextService.index) : yaml.slice(start);
}

describe("LiveKit Egress recording config and error status classification", () => {
  it("uses an EgressClient request timeout long enough for Chrome composite startup", () => {
    assert.ok(EGRESS_CLIENT_REQUEST_TIMEOUT_SEC >= 25);
    assert.ok(EGRESS_CLIENT_REQUEST_TIMEOUT_SEC <= 60);
  });

  it("classifies LiveKit Egress webhook error statuses (FAILED=4, ABORTED=5, LIMIT_REACHED=6)", () => {
    assert.equal(isLivekitEgressErrorStatus(0, ""), false);
    assert.equal(isLivekitEgressErrorStatus(1, ""), false);
    assert.equal(isLivekitEgressErrorStatus(2, ""), false);
    assert.equal(isLivekitEgressErrorStatus(3, ""), false);
    assert.equal(isLivekitEgressErrorStatus(3, "upload failed"), true);
    assert.equal(isLivekitEgressErrorStatus(4, ""), true);
    assert.equal(isLivekitEgressErrorStatus(5, ""), true);
    assert.equal(isLivekitEgressErrorStatus(6, ""), true);
  });

  it("keeps livekit-egress CPU budget above room_composite_cpu_cost and configures shm_size", () => {
    const prodCompose = readFileSync(resolve(REPO_ROOT, "docker-compose.prod.yml"), "utf8");
    const devCompose = readFileSync(resolve(REPO_ROOT, "docker-compose.yml"), "utf8");
    const prodEgressBlock = extractComposeServiceBlock(prodCompose, "livekit-egress");
    const devEgressBlock = extractComposeServiceBlock(devCompose, "livekit-egress");

    const prodCpus = extractNumericField(prodEgressBlock, "cpus");
    assert.ok(prodCpus >= 3, `livekit-egress cpus (${prodCpus}) must be >= 3`);
    assert.match(prodEgressBlock, /^\s*shm_size:\s*\d+m\s*$/m);
    assert.match(devEgressBlock, /^\s*shm_size:\s*\d+m\s*$/m);

    for (const relPath of ["infra/livekit/egress.yaml", "infra/livekit/egress.prod.yaml.example"]) {
      const cfg = readFileSync(resolve(REPO_ROOT, relPath), "utf8");
      const roomCost = extractNumericField(cfg, "room_composite_cpu_cost");
      const audioCost = extractNumericField(cfg, "audio_room_composite_cpu_cost");
      const sdkAudioCost = extractNumericField(cfg, "sdk_audio_room_composite_cpu_cost");
      assert.ok(
        roomCost <= prodCpus,
        `${relPath}: room_composite_cpu_cost (${roomCost}) exceeds prod cpus (${prodCpus})`,
      );
      assert.ok(
        audioCost <= roomCost,
        `${relPath}: audio_room_composite_cpu_cost (${audioCost}) should be <= room_composite_cpu_cost (${roomCost})`,
      );
      assert.ok(
        sdkAudioCost <= audioCost,
        `${relPath}: sdk_audio_room_composite_cpu_cost (${sdkAudioCost}) should be <= audio_room_composite_cpu_cost (${audioCost})`,
      );
    }
  });
});
