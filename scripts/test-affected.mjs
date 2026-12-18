#!/usr/bin/env node
/**
 * Deterministic affected-test planner for the lsm-comms monorepo.
 *
 * Maps changed repository files to exact `test:unit` filters and `test:e2e:*` / `test:audit`
 * scripts defined in root `package.json`, validating every referenced script at runtime.
 *
 * Usage:
 *   node scripts/test-affected.mjs [--base <ref>] [--files <paths>] [--json] [--run] [--help]
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ROOT_PACKAGE_JSON_PATH = path.join(REPO_ROOT, "package.json");

export function normalizeRelPath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

const splitWords = (value) => (value ? value.trim().split(/\s+/).filter(Boolean) : []);
/** `suite:<id>` targets run `node scripts/e2e.mjs <id>` directly (no root package.json alias). */
const SUITE_PREFIX = "suite:";
const isSuiteTarget = (name) => name.startsWith(SUITE_PREFIX);
const toE2eName = (name) =>
  name === "e2e"
    ? "test:e2e"
    : name === "audit"
      ? "test:audit"
      : name.startsWith("test:") || isSuiteTarget(name)
        ? name
        : `test:e2e:${name}`;
const suiteFileExists = (name) =>
  fs.existsSync(path.join(REPO_ROOT, "scripts/e2e", `${name.slice(SUITE_PREFIX.length)}.mjs`));

function defaultReason(id) {
  const [head, ...rest] = id.split("-");
  return `${head[0].toUpperCase()}${head.slice(1)} ${rest.join(" ")}`.trim();
}

/**
 * Parse the declarative affected-test rule manifest.
 * Directives: `@scope <pathPrefix|-> | <defaultUnits|->`
 * Rows: `id | regexSuffix(or -) | e2eWords(or -) [| unitOverride(or -)]`
 * In unitOverride, `@name` expands to `<pathPrefix>tests/<name>.test.ts`.
 */
function parseRuleManifest(manifest) {
  let prefix = "";
  let defaultUnits = "";
  const rules = [];
  for (const rawLine of manifest.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("@scope")) {
      const [rawPrefix = "-", rawUnits = "-"] = line
        .slice("@scope".length)
        .split("|")
        .map((c) => c.trim());
      prefix = rawPrefix === "-" ? "" : rawPrefix;
      defaultUnits = rawUnits === "-" ? "" : rawUnits;
      continue;
    }
    const [id, rawPat, rawE2e = "-", rawUnits] = line.split(" | ").map((c) => c.trim());
    const pat = rawPat === "-" ? "" : rawPat;
    const e2e = rawE2e === "-" ? [] : splitWords(rawE2e).map(toE2eName);
    const unitSpec = rawUnits === undefined ? defaultUnits : rawUnits === "-" ? "" : rawUnits;
    const unitFilters = splitWords(unitSpec).map((tok) =>
      tok.startsWith("@") ? `${prefix}tests/${tok.slice(1)}.test.ts` : tok,
    );
    rules.push({
      id,
      reason: defaultReason(id),
      match: new RegExp(prefix ? `^${prefix}${pat}` : pat),
      unitFilters,
      e2eScripts: e2e,
    });
  }
  return rules;
}

const RULE_MANIFEST = String.raw`
@scope - | -
docs-and-meta | ^(?:docs/|assets/|\.editorconfig$|\.gitignore$|\.dockerignore$)|(?:^|/)(?:AGENTS|README(?:\.[a-z-]+)?)\.md$ | - | -

@scope packages/shared/ | packages/shared
shared-breakouts | (?:src|tests)/breakouts(?:\.test)?\.ts$ | breakouts | @breakouts apps/api/tests/breakouts.test.ts apps/web/tests/breakoutRooms.test.ts
shared-whiteboard | (?:src/whiteboard-[a-z-]+|tests/whiteboard\.test)\.ts$ | whiteboard | @whiteboard apps/api/tests/whiteboard.test.ts
shared-upload-queue | (?:src|tests)/upload-queue(?:\.test)?\.ts$ | async-uploads | @upload-queue apps/web/tests/chatUploadQueue.test.ts apps/mobile/tests/chatUploadQueue.test.ts
shared-video-presets | (?:src|tests)/video-presets(?:\.test)?\.ts$ | video-streaming | @video-presets apps/web/tests/videoStreaming.test.ts apps/mobile/tests/videoPresets.test.ts
shared-url-guard | (?:src|tests)/url-guard(?:\.test)?\.ts$ | audit | @url-guard
shared-recurrence | src/recurrence\.ts$ | calendar reschedule | packages/shared apps/api/tests/services.test.ts
shared-ai-contracts | src/(?:agent|ai-pricing|barge-in|speech-text|tts-voices|wake-word)\.ts$ | ai-agent plushkin-v2 | packages/shared apps/ai-agent
shared-chat-telegram | (?:src|tests)/chat-telegram(?:-[a-z]+)?(?:\.test)?\.ts$ | chat-telegram messenger | @chat-telegram apps/api/tests/chat-telegram-routes.test.ts
shared-chat-formatting | (?:src/(?:chat-utils|markdown|text-formatting|quick-reactions|emoji-catalog)|tests/chat-utils\.test)\.ts$ | chat-v2 moderation-formatting | @chat-utils @shared
shared-virtual-backgrounds | src/virtual-backgrounds\.ts$ | e2e audit
shared-core | - | e2e messenger audit | *

@scope apps/web/ | apps/web
web-theme-and-ux-chrome | (?:index\.html|src/(?:index\.css|main\.tsx|lib/theme\.ts|components/(?:LsmLogoMark|CommandPalette|EmptyState|Skeletons|WorkspaceToastStack)\.tsx|components/ui/Primitives\.tsx))$ | ux-perf
web-auth-gate | src/components/app/AppAuthGate\.tsx$ | ux-perf audit
web-workspace-shell | src/components/(?:app/(?:WorkspaceApp|WorkspaceShellNav)|NotificationCenterPopover|NotificationSettingsModal)\.tsx$ | ux-perf user-fixes
web-profile | src/components/(?:ProfileSettingsModal|UserProfileModal|UserAvatar|ConversationInfoModal)\.tsx$ | profile
web-contacts | src/components/(?:ContactsPanel|ui/ContactChipPicker)\.tsx$ | ux
web-chat-folders | src/components/ChatFoldersModal\.tsx$ | folders
web-chat-voice-scheduled | src/components/(?:VoiceMessagePlayer|ScheduleMessageModal)\.tsx$ | voice-scheduled
web-chat-uploads | (?:src/(?:lib/(?:chatUploadQueue|imageUpload)\.ts|components/(?:AttachmentComposerModal|chat/UploadingMessageRow)\.tsx)|tests/chatUploadQueue\.test\.ts)$ | async-uploads chat | @chatUploadQueue
web-chat-moderation-formatting | src/components/chat/(?:TextFormattingMenu|PostDiscussionDrawer)\.tsx$ | moderation-formatting
web-chat-v2 | src/(?:components/chat/(?:CreatePollModal|PollCard|GlobalSearchModal|MarkdownMessage|SharedMediaDrawer|ForwardModal)\.tsx|lib/chatDrafts\.ts)$ | chat-v2
web-chat-core | src/(?:components/(?:ChatPanel|ConversationModals|EmojiStickerGifPicker|FullEmojiPicker|app/ConversationListItem|chat/(?:MessageComposer|MessageFeedList|MessageRow|chatUtils))\.tsx?|hooks/useMessengerDomain\.ts|lib/(?:useConversationMessages|emojiStorage)\.ts)$ | messenger chat chat-v2
web-calendar | (?:src/(?:components/(?:CalendarPanel\.tsx|calendar/.*)|hooks/useCalendarDomain\.ts|lib/(?:calendarViewMode|dateTime)\.ts)|tests/calendarViewMode\.test\.ts)$ | calendar reschedule | @calendarViewMode @lib
web-scheduling | src/components/SchedulingAssistant\.tsx$ | scheduling
web-exchange | src/components/ExchangeSettingsModal\.tsx$ | exchange
web-mail | src/(?:components/(?:MailPanel\.tsx|mail/)|hooks/useMailDomain\.ts) | mail
web-breakouts | (?:src/(?:components/(?:BreakoutRoomsPanel|BreakoutOverlays|meeting/useBreakoutSession)\.tsx?|lib/breakoutRooms\.ts)|tests/breakoutRooms\.test\.ts)$ | breakouts | @breakoutRooms
web-whiteboard | (?:src/components/(?:whiteboard/|meeting/useWhiteboardSession\.ts|egressDemoScenarios\.tsx)|tests/whiteboard\.test\.ts) | whiteboard | @whiteboard
web-recording-studio | (?:src/(?:components/EgressRecorderPage\.tsx|lib/egressLayout\.ts)|tests/egressLayout\.test\.ts)$ | recording-studio | @egressLayout
web-video-streaming | (?:src/(?:components/VideoStreamSettingsPanel\.tsx|lib/(?:videoStreaming|videoGridLayout)\.ts)|tests/videoStreaming\.test\.ts)$ | video-streaming | @videoStreaming
web-noise-suppression-media | (?:src/(?:lib/(?:noiseSuppression|audioGainGraph|mediaStudio)\.ts|components/(?:MediaEffectsModal|ui/MediaControls)\.tsx)|public/(?:rnnoise|mediapipe|worklets)/) | noise-suppression
web-minimized-call | src/components/MinimizedCallOverlay\.tsx$ | minimized-call
web-clown-mask-reactions | src/components/(?:ClownMaskOverlay|CallReactionsLayer)\.tsx$ | ux
web-direct-calls | src/(?:components/(?:CallInviteModal|IncomingCallModal)\.tsx|hooks/useDirectCalls\.ts|lib/soundEffects\.ts)$ | in-call-invite user-fixes
web-meetings-core | (?:src/(?:components/(?:MeetingRoom|PreJoinScreen|MeetingModal|DeviceSettingsPopover|app/MeetingDetailsPane|meeting/(?:CallParticipantTile|MeetingChrome|MeetingContext|MeetingVolumeRow|ParticipantSideStrip|ParticipantsPanel|VideoStage|ZoomableVideoViewport|meetingTypes|tilePopoverPosition))\.tsx?|hooks/useMeetingsDomain\.ts|lib/(?:mediaPrefs|meetingStripPref|participantAudioVolume)\.ts)|tests/(?:participantAudioVolume|participantModeration|meetingStripPref)\.test\.ts)$ | e2e user-fixes | @participantAudioVolume @participantModeration @meetingStripPref @lib
web-call-resilience | src/lib/(?:livekitResilience|socketResilience|screenWakeLock)\.ts$ | mobile-call | @lib
web-pwa-push | (?:src/lib/pushClient\.ts|public/(?:manifest|sw|service-worker).*)$ | pwa
web-autoupdate | (?:src/(?:lib/webAutoUpdater\.ts|components/WebAutoUpdateBanner\.tsx)|tests/webAutoUpdater\.test\.ts)$ | web-autoupdate | @webAutoUpdater
web-desktop-bridge | src/lib/desktopBridge\.ts$ | desktop
web-plushkin-admin-ux | src/components/AdminAi(?:ConfigTab|UsageSection)\.tsx$ | plushkin-ux ai-agent
web-plushkin | src/(?:components/(?:PlushkinDrawer|AiMeetingModal|meeting/usePlushkinSession)\.tsx?|lib/(?:agentAudioPlayer|clientStt)\.ts)$ | ai-agent plushkin-v2 server-stt
web-admin-panel | src/components/AdminPanel\.tsx$ | admin updates
web-realtime-store | src/(?:hooks/useWorkspaceSocket\.ts|lib/(?:sharedSocket|workspaceLiveStore|uiHelpers)\.ts)$ | messenger chat-v2 user-fixes
web-general | - | ux-perf

@scope apps/api/ | apps/api
api-chat-telegram | (?:src/(?:routes/(?:chat-bots|chat-invites|chat-topics|group-video-chat)|services/(?:chat-bot-(?:dispatch|registry|webhook)|chat-invites|chat-topics|conversation-summary|group-video-chat|rate-limit)|db/schema-chat-telegram)|tests/chat-(?:telegram-pg|telegram-routes|topics-invites|bots-video)\.test)\.ts$ | chat-telegram messenger | @chat-telegram-pg @chat-telegram-routes @chat-topics-invites @chat-bots-video
api-exchange-ews | (?:src/(?:routes/exchange(?:-mail(?:-(?:actions|eml|folders|scheduled))?)?|services/(?:ews(?:-mail(?:-parse)?)?|exchange-(?:mail-)?sync|ical))\.ts|tests/ews-mail-parse\.test\.ts)$ | exchange mail scheduling | @services @ews-mail-parse @exchange-auth
api-calendar-availability | src/services/(?:availability|calendar-expansion)\.ts$ | calendar reschedule scheduling | @services
api-whiteboard | (?:src/(?:routes/whiteboard[a-z-]*|services/whiteboard-[a-z-]+|realtime/socket-whiteboard|db/(?:schema|ensure)-whiteboards)|tests/whiteboard\.test)\.ts$ | whiteboard | @whiteboard
api-breakouts | (?:src/(?:routes/breakouts|services/breakout-rooms)|tests/breakouts\.test)\.ts$ | breakouts | @breakouts
api-recording-control | src/services/recording-control\.ts$ | recording-studio admin
api-meetings | src/(?:routes/meetings|services/(?:livekit|meeting-control|meeting-ops|meeting-security))\.ts$ | e2e calendar reschedule audit
api-calls | (?:src/routes/calls|tests/presence-calls\.test)\.ts$ | in-call-invite user-fixes messenger | @presence-calls
api-folders | src/routes/folders\.ts$ | folders
api-attachments-s3 | src/(?:routes/attachments|services/s3)\.ts$ | chat async-uploads audit
api-messenger | src/(?:routes/(?:conversations|messenger|media-library|notifications)|services/(?:link-preview|scheduler|system-message|url-guard))\.ts$ | messenger chat-v2 moderation-formatting voice-scheduled
api-profile | src/(?:routes/(?:profile|avatar-factory)|services/user-profile)\.ts$ | profile user-fixes
api-admin | src/(?:routes/admin|services/(?:audit|quotas))\.ts$ | admin audit
api-auth | src/(?:routes/auth|services/auth)\.ts$ | audit ux-perf
api-ai-connector | src/(?:routes/(?:ai-config|connector(?:-helpers)?)|services/(?:ai-config|ai-connector|ai-meeting-draft|ai-usage|llm-client))\.ts$ | ai-agent plushkin-v2 server-stt | apps/api apps/ai-agent
api-updates | src/routes/updates\.ts$ | updates web-autoupdate
api-push-devices | src/(?:routes/(?:push|devices)|services/web-push)\.ts$ | pwa
api-realtime-socket | src/realtime/socket\.ts$ | messenger chat-v2 in-call-invite user-fixes
api-core-db | src/(?:(?:index|env)\.ts|(?:db|lib)/) | e2e messenger audit
api-general | - | audit

@scope apps/ai-agent/ | apps/ai-agent
ai-agent-stt | (?:scripts/(?:test_)?stt_worker\.py|src/stt/) | server-stt ai-agent | apps/ai-agent/scripts/test_stt_worker.py @agent
ai-agent-tts | (?:scripts/(?:test_)?tts_worker\.py|src/tts/) | ai-agent | apps/ai-agent/scripts/test_tts_worker.py @agent
ai-agent-core | - | ai-agent plushkin-v2

@scope apps/mock-ai-agent/ | -
mock-ai-agent | - | e2e

@scope apps/desktop/ | apps/desktop
desktop-updater | (?:src/updater\.ts|src/call-update-guard\.ts|tests/updater\.test\.ts|src/ui/updater\.html)$ | desktop updates
desktop-mac-assets | build/(?:icon\.icns|tray-mac.*\.png|trayTemplate.*\.png)$ | desktop:mac
desktop-core | - | desktop

@scope apps/mobile/ | apps/mobile packages/shared
mobile-breakouts | src/components/MobileBreakoutModal\.tsx$ | breakouts | apps/mobile packages/shared/tests/breakouts.test.ts
mobile-whiteboard | (?:src/(?:components/whiteboard/|screens/WhiteboardsScreen\.tsx|hooks/useMeetingWhiteboards\.ts|hooks/mobileWhiteboardNav\.ts)|tests/whiteboard\.test\.ts)$ | whiteboard | @whiteboard packages/shared/tests/whiteboard.test.ts
mobile-uploads | (?:src|tests)/chatUploadQueue(?:\.test)?\.ts$ | async-uploads | @chatUploadQueue packages/shared/tests/upload-queue.test.ts
mobile-video-presets | (?:(?:src|tests)/videoPresets(?:\.test)?\.ts|src/components/MobileVideoStreamPicker\.tsx)$ | video-streaming | @videoPresets packages/shared/tests/video-presets.test.ts
mobile-socket | (?:(?:src|tests)/socket(?:\.test)?\.ts|src/hooks/useAppSocket\.ts)$ | mobile-call messenger | @socket
mobile-updater | (?:src/updater\.ts|src/lib/callUpdateGuard\.ts|tests/callUpdateGuard\.test\.ts|src/components/UpdateModal\.tsx)$ | updates
mobile-call-resilience | src/(?:callResilience\.ts|hooks/useMeetingSession\.ts)$ | mobile-call
mobile-core | - | pwa mobile-call

@scope infra/deploy/ | -
infra-deploy-guard | \.sh$ | - | scripts/tests/deploy-call-guard.test.mjs

@scope scripts/ | -
scripts-harness | (?:guardrails\.mjs|guardrails-baseline\.json|test-affected\.mjs|run-unit-tests\.mjs|tests/) | - | scripts/tests

@scope scripts/e2e/ | -
scripts-e2e-vcs-core | vcs-core\.mjs$ | e2e in-call-invite
scripts-e2e-vcs-media | vcs-media\.mjs$ | video-streaming noise-suppression recording-studio minimized-call
scripts-e2e-vcs-breakouts | vcs-breakouts\.mjs$ | breakouts
scripts-e2e-mobile-pwa | mobile-pwa\.mjs$ | pwa mobile-call
scripts-e2e-chat-core | chat-core\.mjs$ | messenger chat folders voice-scheduled async-uploads
scripts-e2e-chat-v2 | chat-v2-moderation\.mjs$ | chat-v2 moderation-formatting
scripts-e2e-chat-telegram | chat-telegram\.mjs$ | chat-telegram
scripts-e2e-calendar-exchange | calendar-exchange\.mjs$ | calendar exchange reschedule scheduling mail
scripts-e2e-plushkin | plushkin-core\.mjs$ | ai-agent plushkin-v2 server-stt
scripts-e2e-ux-profile | ux-profile-audit\.mjs$ | ux-perf plushkin-ux profile ux user-fixes
scripts-e2e-admin-security | admin-security\.mjs$ | audit admin
scripts-e2e-updates | updates\.mjs$ | updates web-autoupdate
scripts-e2e-desktop | desktop\.mjs$ | desktop
scripts-e2e-whiteboard | whiteboard\.mjs$ | whiteboard

@scope - | -
scripts-e2e-shared | ^scripts/(?:e2e\.mjs|lib/) | e2e ux-perf
infra-egress | ^infra/livekit/egress | recording-studio
infra-livekit | ^infra/livekit/ | e2e recording-studio
infra-and-docker | ^(?:infra/|docker-compose(?:\.[^/]+)?\.yml$|Dockerfile(?:\.[^/]+)?$|\.env\.example$) | e2e audit | *
root-workspace-config | ^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.base\.json|biome\.json|knip\.json|ruff\.toml|pyrightconfig\.json|\.githooks/|\.github/|scripts/) | e2e ux-perf | *
`;

/**
 * Ordered first-match-wins rules mapping repo paths to unit test filters & root E2E scripts.
 * More specific rules MUST precede broader package/app fallbacks.
 */
export const AFFECTED_RULES = parseRuleManifest(RULE_MANIFEST);

export function readRootScripts(pkgPath = ROOT_PACKAGE_JSON_PATH) {
  const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (typeof parsed !== "object" || parsed === null || typeof parsed.scripts !== "object") {
    throw new Error(`Invalid package.json at ${pkgPath}: missing "scripts" object.`);
  }
  return parsed.scripts;
}

/**
 * Validate that "test:unit" and EVERY E2E script referenced by AFFECTED_RULES exist in package.json.
 */
export function validateRulesAgainstPackageJson(scripts, rules = AFFECTED_RULES) {
  const missing = Object.hasOwn(scripts, "test:unit")
    ? []
    : [{ rule: "<core>", script: "test:unit" }];
  for (const rule of rules) {
    for (const scriptName of rule.e2eScripts) {
      const exists = isSuiteTarget(scriptName)
        ? suiteFileExists(scriptName)
        : Object.hasOwn(scripts, scriptName);
      if (!exists) missing.push({ rule: rule.id, script: scriptName });
    }
  }
  if (missing.length > 0) {
    const details = missing
      .map((m) => `  - rule "${m.rule}" -> missing script "${m.script}"`)
      .join("\n");
    throw new Error(
      `Stale script mapping(s) in scripts/test-affected.mjs not found in root package.json:\n${details}`,
    );
  }
}

function collapseUnitFilters(filters) {
  const unique = [...new Set(filters)];
  if (unique.includes("*")) return ["*"];
  return unique.filter(
    (candidate) =>
      !unique.some((other) => other !== candidate && candidate.startsWith(`${other}/`)),
  );
}

export function planAffectedTests(
  inputFiles,
  { scripts = readRootScripts(), rules = AFFECTED_RULES } = {},
) {
  validateRulesAgainstPackageJson(scripts, rules);
  const changedFiles = [...new Set(inputFiles.map(normalizeRelPath).filter(Boolean))].sort();
  const matchedByRule = new Map();

  for (const file of changedFiles) {
    const rule = rules.find((r) => r.match.test(file));
    if (!rule) continue;
    const existing = matchedByRule.get(rule.id);
    if (existing) existing.files.push(file);
    else {
      matchedByRule.set(rule.id, {
        rule: rule.id,
        reason: rule.reason,
        files: [file],
        unitFilters: [...rule.unitFilters],
        e2eScripts: [...rule.e2eScripts],
      });
    }
  }

  const reasons = rules.map((r) => matchedByRule.get(r.id)).filter(Boolean);
  return {
    changedFiles,
    unitFilters: collapseUnitFilters(reasons.flatMap((entry) => entry.unitFilters)),
    e2eScripts: [...new Set(reasons.flatMap((entry) => entry.e2eScripts))],
    reasons,
  };
}

function runGit(args, cwd = REPO_ROOT) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function parsePorcelainZ(output) {
  const tokens = output.split("\0");
  const files = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (filePath) files.push(normalizeRelPath(filePath));
    // Renamed or copied entries emit an additional NUL-terminated original path token.
    if (status.includes("R") || status.includes("C")) i += 1;
  }
  return files;
}

export function detectChangedFiles({ baseRef = null, cwd = REPO_ROOT } = {}) {
  const gitNul = (args) => runGit(args, cwd).split("\0").filter(Boolean).map(normalizeRelPath);
  if (baseRef) {
    let diffTarget = baseRef;
    try {
      const mergeBase = runGit(["merge-base", baseRef, "HEAD"], cwd).trim();
      if (mergeBase) diffTarget = mergeBase;
    } catch {
      // Fall back to direct ref diff (e.g. shallow clone or commit hash)
    }
    const files = [
      ...new Set([
        ...gitNul(["diff", "--name-only", "-z", diffTarget]),
        ...gitNul(["ls-files", "--others", "--exclude-standard", "-z"]),
      ]),
    ].sort();
    return { source: `diff against ${baseRef}`, files };
  }

  const porcelain = parsePorcelainZ(runGit(["status", "--porcelain=v1", "-uall", "-z"], cwd));
  if (porcelain.length > 0) {
    return {
      source: "working tree (staged + unstaged + untracked)",
      files: [...new Set(porcelain)].sort(),
    };
  }
  try {
    return {
      source: "HEAD~1..HEAD (clean working tree fallback)",
      files: [...new Set(gitNul(["diff", "--name-only", "-z", "HEAD~1..HEAD"]))].sort(),
    };
  } catch {
    return { source: "clean working tree (no previous commit)", files: [] };
  }
}

export function buildCommands(plan) {
  return [
    ...plan.unitFilters.map((filter) =>
      filter === "*"
        ? { label: "test:unit (all)", cmd: "pnpm", args: ["run", "test:unit"] }
        : { label: `test:unit (${filter})`, cmd: "pnpm", args: ["run", "test:unit", filter] },
    ),
    ...plan.e2eScripts.map((script) =>
      isSuiteTarget(script)
        ? {
            label: script,
            cmd: "node",
            args: ["scripts/e2e.mjs", script.slice(SUITE_PREFIX.length)],
          }
        : { label: script, cmd: "pnpm", args: ["run", script] },
    ),
  ];
}

function printHumanPlan(plan, source) {
  console.log(`[test-affected] Source: ${source}`);
  console.log(`[test-affected] Changed files (${plan.changedFiles.length}):`);
  if (plan.changedFiles.length === 0) console.log("  (none)");
  else {
    for (const file of plan.changedFiles.slice(0, 25)) console.log(`  - ${file}`);
    if (plan.changedFiles.length > 25) {
      console.log(`  ... (+${plan.changedFiles.length - 25} more; pass --json for the full list)`);
    }
  }
  if (plan.reasons.length > 0) {
    console.log("\nMatched rules:");
    for (const entry of plan.reasons) {
      const targets = [
        ...entry.unitFilters.map((f) => (f === "*" ? "test:unit(all)" : `test:unit:${f}`)),
        ...entry.e2eScripts,
      ];
      const files =
        entry.files.length > 6
          ? `${entry.files.slice(0, 6).join(", ")} (+${entry.files.length - 6} more)`
          : entry.files.join(", ");
      console.log(
        `  • [${entry.rule}] ${entry.reason}\n    files: ${files}\n    tests: ${targets.join(", ") || "(no tests required)"}`,
      );
    }
  }
  const commands = buildCommands(plan);
  if (commands.length === 0) {
    console.log("\n[test-affected] No unit or E2E test suites matched the changed files.");
    return;
  }
  console.log("\nVerification commands:");
  for (const c of commands) console.log(`  ${c.cmd} ${c.args.join(" ")}`);
  console.log("\nTip: re-run with --run to execute all planned commands sequentially.");
}

function executePlan(plan) {
  const commands = buildCommands(plan);
  if (commands.length === 0) {
    console.log("[test-affected] No tests matched the changed files; nothing to run.");
    return;
  }
  console.log(`[test-affected] Executing ${commands.length} test command(s) sequentially...`);
  for (const c of commands) {
    const display = `${c.cmd} ${c.args.join(" ")}`;
    console.log(`\n==> ${display}`);
    const res = spawnSync(c.cmd, c.args, { cwd: REPO_ROOT, stdio: "inherit", env: process.env });
    if (res.error) {
      console.error(`[test-affected] Failed to spawn "${display}": ${res.error.message}`);
      process.exit(1);
    }
    if (res.status !== 0) {
      console.error(`[test-affected] Command failed (${res.status ?? 1}): ${display}`);
      process.exit(res.status ?? 1);
    }
  }
  console.log(`\n[test-affected] PASS: all ${commands.length} command(s) succeeded.`);
}

function parseCliArgs(argv) {
  const opts = { baseRef: null, explicitFiles: null, json: false, run: false, help: false };
  const addCsv = (value) => {
    const parsed = value
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    opts.explicitFiles = [...(opts.explicitFiles ?? []), ...parsed];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const readFlagValue = (prefix) => {
      if (arg.startsWith(`${prefix}=`)) return arg.slice(prefix.length + 1);
      i += 1;
      return argv[i];
    };
    if (arg === "--") continue;
    if (arg === "--json") opts.json = true;
    else if (arg === "--run") opts.run = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--base" || arg.startsWith("--base=")) {
      const value = readFlagValue("--base");
      if (!value || value.startsWith("-")) {
        throw new Error("--base requires a git ref argument (e.g. --base origin/main).");
      }
      opts.baseRef = value;
    } else if (arg === "--files" || arg.startsWith("--files=")) {
      const value = readFlagValue("--files");
      if (value === undefined) {
        throw new Error("--files requires a comma-separated list of file paths.");
      }
      addCsv(value);
    } else {
      throw new Error(
        `Unknown argument "${arg}". Supported flags: --base <ref>, --files <paths>, --json, --run, --help`,
      );
    }
  }
  return opts;
}

const HELP_TEXT = [
  "Usage: node scripts/test-affected.mjs [options]",
  "",
  "Options:",
  "  --base <ref>     Diff against git <ref> (e.g. --base origin/main)",
  "  --files <paths>  Comma-separated relative file paths instead of git diff",
  "  --json           Emit JSON { changedFiles, unitFilters, e2eScripts, reasons }",
  "                   (e2eScripts are root scripts or suite:<id> = node scripts/e2e.mjs <id>)",
  "  --run            Execute planned unit & E2E test commands sequentially",
  "  --help, -h       Show this help message",
].join("\n");

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[test-affected] ${err.message}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP_TEXT);
    return;
  }
  const scripts = readRootScripts();
  validateRulesAgainstPackageJson(scripts);
  const { source, files } =
    opts.explicitFiles !== null
      ? { source: "--files", files: opts.explicitFiles }
      : detectChangedFiles({ baseRef: opts.baseRef });
  const plan = planAffectedTests(files, { scripts });
  if (opts.json) console.log(JSON.stringify(plan, null, 2));
  else printHumanPlan(plan, source);
  if (opts.run) executePlan(plan);
}

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) main();
