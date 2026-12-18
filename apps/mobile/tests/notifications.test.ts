import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire, type ModuleHooks, registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";

const secureStore = new Map<string, string>();
let hooks: ModuleHooks | null = null;
let deepLinks!: typeof import("../src/deep-links.ts");
let storage!: typeof import("../src/storage.ts");
let soundEffects!: typeof import("../src/soundEffects.ts");

before(async () => {
  (globalThis as Record<string, unknown>).__lsmTestStore = secureStore;
  hooks = registerHooks({
    resolve(specifier, _context, nextResolve) {
      if (specifier === "expo-linking") return { url: "mock:nt-linking", shortCircuit: true };
      if (specifier === "expo-secure-store") return { url: "mock:nt-secure", shortCircuit: true };
      if (specifier === "expo-file-system") return { url: "mock:nt-fs", shortCircuit: true };
      if (specifier === "expo-audio") return { url: "mock:nt-audio", shortCircuit: true };
      return nextResolve(specifier, _context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:nt-linking") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            module.exports = {
              parse: (raw) => {
                const u = new URL(raw);
                const queryParams = {};
                for (const [k, v] of u.searchParams.entries()) queryParams[k] = v;
                return {
                  hostname: u.hostname || null,
                  path: u.pathname.replace(/^\\/+/, "") || null,
                  queryParams,
                };
              },
            };
          `,
        };
      }
      if (url === "mock:nt-secure") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const s = globalThis.__lsmTestStore;
            module.exports = {
              getItemAsync: async (k) => s.get(k) ?? null,
              setItemAsync: async (k, v) => { s.set(k, String(v)); },
              deleteItemAsync: async (k) => { s.delete(k); },
            };
          `,
        };
      }
      if (url === "mock:nt-fs") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            class File { exists = false; size = 0; uri = "/tmp/x.wav"; create() {} write() {} }
            module.exports = { Paths: { cache: "/tmp", document: "/tmp" }, File };
          `,
        };
      }
      if (url === "mock:nt-audio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { createAudioPlayer: () => ({ addListener: () => ({ remove() {} }), play() {}, pause() {}, remove() {} }) };`,
        };
      }
      return nextLoad(url, context);
    },
  });

  deepLinks = await import("../src/deep-links.ts");
  storage = await import("../src/storage.ts");
  soundEffects = await import("../src/soundEffects.ts");
});

beforeEach(() => {
  secureStore.clear();
});

after(() => {
  hooks?.deregister();
  delete (globalThis as Record<string, unknown>).__lsmTestStore;
});

test("mobile deep links parse callAction accept/decline, messageId, and mail section", () => {
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openCall/call-77?callAction=accept&conv=conv-5"),
    { kind: "call", callId: "call-77", conversationId: "conv-5", action: "accept" },
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openCall/call-77?callAction=decline"),
    { kind: "call", callId: "call-77", action: "decline" },
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openChat/conv-9?messageId=msg-123"),
    { kind: "chat", conversationId: "conv-9", messageId: "msg-123" },
  );
  assert.deepEqual(deepLinks.extractWorkspaceDeepLink("lsmcomms://workspace?openSection=mail"), {
    kind: "section",
    section: "mail",
  });
});

test("mobile notification storage prefs, persistent deviceId, and ringback WAV synthesis", async () => {
  const id1 = await storage.getOrCreateMobileDeviceId();
  const id2 = await storage.getOrCreateMobileDeviceId();
  assert.ok(id1.length >= 10);
  assert.equal(id1, id2);

  const initial = await storage.getPushPrefs();
  assert.deepEqual(initial, {
    notifyCalls: true,
    notifyMessages: true,
    notifyMail: true,
    notifyMeetings: true,
    privacyHideContent: false,
  });

  const saved = await storage.savePushPrefs({
    notifyMail: false,
    notifyMeetings: false,
    privacyHideContent: true,
  });
  assert.equal(saved.notifyMail, false);
  assert.equal(saved.notifyMeetings, false);
  assert.equal(saved.privacyHideContent, true);
  assert.equal(saved.notifyCalls, true);

  assert.equal(await storage.getBackgroundServiceEnabled(), true);
  assert.equal(await storage.saveBackgroundServiceEnabled(false), false);
  assert.equal(await storage.getBackgroundServiceEnabled(), false);
  assert.equal(await storage.saveBackgroundServiceEnabled(true), true);
  assert.equal(await storage.getBackgroundServiceEnabled(), true);

  const wavB64 = soundEffects.encodeToneProfileWavBase64("ringback");
  const bytes = Buffer.from(wavB64, "base64");
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString("ascii"), "WAVE");
  soundEffects.stopToneProfile();
});

test("Android messaging notification templates include MessagingStyle media, RemoteInput reply, and mark-read", async () => {
  const messagingMod = (await import("../plugins/androidMessagingTemplates.js")) as {
    buildNotifFilePathsXml: () => string;
    buildLsmMessagingHelperKt: (pkg: string) => string;
    buildLsmMessageActionReceiverKt: (pkg: string) => string;
  };
  const realtimeMod = (await import("../plugins/androidRealtimeTemplates.js")) as {
    buildLsmRealtimeServiceKt: (pkg: string) => string;
  };

  const pkg = "dev.countryclub.lsmcomms";
  const helperKt = messagingMod.buildLsmMessagingHelperKt(pkg);
  const receiverKt = messagingMod.buildLsmMessageActionReceiverKt(pkg);
  const serviceKt = realtimeMod.buildLsmRealtimeServiceKt(pkg);
  const pathsXml = messagingMod.buildNotifFilePathsXml();

  assert.match(pathsXml, /path="notif_media\/"/);
  assert.match(helperKt, /NotificationCompat\.MessagingStyle/);
  assert.match(helperKt, /styleMsg\.setData\(msg\.mediaMimeType, msg\.mediaUri\)/);
  assert.match(helperKt, /RemoteInput\.Builder\(KEY_TEXT_REPLY\)/);
  assert.match(helperKt, /PendingIntent\.FLAG_MUTABLE/);
  assert.match(helperKt, /SEMANTIC_ACTION_REPLY/);
  assert.match(helperKt, /SEMANTIC_ACTION_MARK_AS_READ/);
  assert.match(helperKt, /FileProvider\.getUriForFile/);
  assert.match(helperKt, /grantUriPermission\("com\.android\.systemui"/);
  assert.match(receiverKt, /\/api\/v1\/conversations\/.*\/messages/);
  assert.match(receiverKt, /\/api\/v1\/conversations\/.*\/read/);
  assert.match(serviceKt, /LsmMessagingHelper\.postMessageNotification/);
  assert.match(serviceKt, /MEETINGS_CHANNEL_ID = "lsm_meetings_v1"/);
  assert.match(
    serviceKt,
    /"meeting_reminder", "meeting_created", "meeting_rescheduled" -> MEETINGS_CHANNEL_ID/,
  );
});

test("Android realtime status notification is dismissible, deduplicated on resume, and exposes channel settings", async () => {
  const realtimeMod = (await import("../plugins/androidRealtimeTemplates.js")) as {
    buildLsmRealtimeServiceKt: (pkg: string) => string;
  };
  const pluginMod = (await import("../plugins/withAndroidRealtimeNotifications.js")) as {
    default?: { buildLsmNotificationModuleKt: (pkg: string) => string };
    buildLsmNotificationModuleKt?: (pkg: string) => string;
  };
  const buildModuleKt =
    pluginMod.buildLsmNotificationModuleKt ?? pluginMod.default?.buildLsmNotificationModuleKt;
  assert.ok(buildModuleKt, "buildLsmNotificationModuleKt must be exported");

  const pkg = "dev.countryclub.lsmcomms";
  const serviceKt = realtimeMod.buildLsmRealtimeServiceKt(pkg);
  const moduleKt = buildModuleKt(pkg);

  const fgsBlockStart = serviceKt.indexOf("private fun startForegroundCompat()");
  const fgsBlockEnd = serviceKt.indexOf("private fun runSseLoop()");
  assert.ok(fgsBlockStart > 0 && fgsBlockEnd > fgsBlockStart);
  const fgsBlock = serviceKt.slice(fgsBlockStart, fgsBlockEnd);

  assert.match(fgsBlock, /\.setOngoing\(false\)/);
  assert.doesNotMatch(fgsBlock, /\.setOngoing\(true\)/);
  assert.match(fgsBlock, /\.setShowWhen\(false\)/);
  assert.match(fgsBlock, /NotificationCompat\.CATEGORY_SERVICE/);
  assert.match(fgsBlock, /NotificationCompat\.FOREGROUND_SERVICE_DEFERRED/);
  assert.match(serviceKt, /fun isStreamingWith\(/);
  assert.match(serviceKt, /fun ensureStatusChannel\(/);
  assert.match(serviceKt, /ACTION_UPDATE/);

  assert.match(moduleKt, /if \(LsmRealtimeService\.isStreamingWith\(url, auth, dev\)\) return/);
  assert.match(moduleKt, /putBoolean\("statusChannelEnabled", statusChannelEnabled\)/);
  assert.match(moduleKt, /fun openStatusChannelSettings\(\)/);
  assert.match(moduleKt, /Settings\.ACTION_CHANNEL_NOTIFICATION_SETTINGS/);
  assert.match(moduleKt, /LsmRealtimeService\.ensureStatusChannel\(ctx\)/);
});

test("Android updater and notification plugins register distinct FileProvider subclasses", async () => {
  interface ManifestProviderNode {
    $?: Record<string, string>;
    "meta-data"?: Array<{ $?: Record<string, string> }>;
  }
  interface ManifestModConfig {
    modResults: {
      manifest: {
        "uses-permission"?: Array<{ $?: Record<string, string> }>;
        application?: Array<{
          activity?: Array<{ $?: Record<string, string> }>;
          service?: Array<{ $?: Record<string, string> }>;
          receiver?: Array<{ $?: Record<string, string> }>;
          provider?: ManifestProviderNode[];
        }>;
      };
    };
  }
  interface DangerousModConfig {
    modRequest: { platformProjectRoot: string };
  }
  interface ExpoPluginConfig {
    android?: { package?: string };
    mods?: {
      android?: {
        manifest?: (cfg: ManifestModConfig) => Promise<ManifestModConfig> | ManifestModConfig;
        dangerous?: (cfg: DangerousModConfig) => Promise<DangerousModConfig> | DangerousModConfig;
      };
    };
  }
  type ExpoConfigPlugin = (config: ExpoPluginConfig) => ExpoPluginConfig;

  const require = createRequire(import.meta.url);
  const withAndroidUpdater = require("../plugins/withAndroidUpdater.js") as ExpoConfigPlugin;
  const withAndroidRealtimeNotifications =
    require("../plugins/withAndroidRealtimeNotifications.js") as ExpoConfigPlugin;

  const pkgName = "dev.countryclub.lsmcomms";
  let config: ExpoPluginConfig = { android: { package: pkgName } };
  config = withAndroidUpdater(config);
  config = withAndroidRealtimeNotifications(config);

  const manifestMod = config.mods?.android?.manifest;
  assert.ok(manifestMod, "manifest mod must be registered");

  const manifestResult = await manifestMod({
    modResults: {
      manifest: {
        "uses-permission": [],
        application: [{ activity: [{ $: { "android:name": ".MainActivity" } }], provider: [] }],
      },
    },
  });

  const providers = manifestResult.modResults.manifest.application?.[0]?.provider ?? [];
  assert.equal(providers.length, 2, "both updater and notification FileProviders must be present");

  const names = providers.map((p) => p.$?.["android:name"] ?? "");
  const authorities = providers.map((p) => p.$?.["android:authorities"] ?? "");

  assert.equal(
    new Set(names).size,
    names.length,
    `provider android:name values must be unique, got: ${names.join(", ")}`,
  );
  assert.equal(
    new Set(authorities).size,
    authorities.length,
    `provider android:authorities values must be unique, got: ${authorities.join(", ")}`,
  );
  assert.ok(
    !names.includes("androidx.core.content.FileProvider"),
    "plugins must use dedicated FileProvider subclasses instead of bare androidx.core.content.FileProvider",
  );

  const updaterProvider = providers.find((p) =>
    (p.$?.["android:authorities"] ?? "").endsWith(".lsmupdater.fileprovider"),
  );
  const notifProvider = providers.find((p) =>
    (p.$?.["android:authorities"] ?? "").endsWith(".lsmnotif.fileprovider"),
  );
  assert.equal(updaterProvider?.$?.["android:name"], ".LsmUpdaterFileProvider");
  assert.equal(notifProvider?.$?.["android:name"], ".LsmNotifFileProvider");

  const dangerousMod = config.mods?.android?.dangerous;
  assert.ok(dangerousMod, "dangerous mod must be registered");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-android-fp-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "app"), { recursive: true });
    await dangerousMod({ modRequest: { platformProjectRoot: tmpRoot } });

    const javaDir = path.join(tmpRoot, "app/src/main/java", ...pkgName.split("."));
    const updaterProviderKt = fs.readFileSync(
      path.join(javaDir, "LsmUpdaterFileProvider.kt"),
      "utf8",
    );
    const notifProviderKt = fs.readFileSync(path.join(javaDir, "LsmNotifFileProvider.kt"), "utf8");
    const proguard = fs.readFileSync(path.join(tmpRoot, "app/proguard-rules.pro"), "utf8");

    assert.match(updaterProviderKt, /class LsmUpdaterFileProvider : FileProvider\(\)/);
    assert.match(notifProviderKt, /class LsmNotifFileProvider : FileProvider\(\)/);
    assert.ok(proguard.includes(`-keep class ${pkgName}.LsmUpdaterFileProvider { *; }`));
    assert.ok(proguard.includes(`-keep class ${pkgName}.LsmNotifFileProvider { *; }`));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("routeNotificationTapData routes meeting_rescheduled to calendar even when meetingId is present", async () => {
  const { routeNotificationTapData } = await import("../src/hooks/notificationTapHandler.ts");
  const navigated: string[] = [];
  const preJoined: string[] = [];
  let minimized = false;

  const handlers = {
    getActiveCall: () => ({ directCallId: null, session: { meeting: { id: "active-1" } } }),
    setIsCallMinimized: (v: boolean) => {
      minimized = v;
    },
    setPendingOpenCall: () => {},
    setPendingMeetingSlug: () => {},
    openConversationFromOutside: () => {},
    navigateTab: (tab: string) => {
      navigated.push(tab);
    },
    onOpenPreJoin: (opts: { meetingId: string }) => {
      preJoined.push(opts.meetingId);
    },
    applyIncomingUrl: () => {},
  };

  routeNotificationTapData(
    {
      type: "meeting_rescheduled",
      meetingId: "mtg-99",
      url: "/?openSection=calendar&meetingId=mtg-99",
    },
    handlers,
  );
  assert.deepEqual(navigated, ["calendar"]);
  assert.deepEqual(preJoined, []);
  assert.equal(minimized, true);

  routeNotificationTapData({ type: "meeting_reminder", meetingId: "mtg-99" }, handlers);
  assert.deepEqual(preJoined, ["mtg-99"]);
});
