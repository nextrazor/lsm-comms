const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");
const {
  buildNotificationIconXml,
  buildKeepResourcesXml,
  buildLsmRealtimeServiceKt,
  buildLsmCallActionReceiverKt,
  buildLsmBootReceiverKt,
} = require("./androidRealtimeTemplates");
const {
  buildNotifFilePathsXml,
  buildLsmMessagingHelperKt,
  buildLsmMessageActionReceiverKt,
} = require("./androidMessagingTemplates");

const REALTIME_PROGUARD_MARKER = "# --- LSM.Comms Realtime Notifications keep rules ---";

function buildProguardRules(packageName) {
  return [
    REALTIME_PROGUARD_MARKER,
    `-keep class ${packageName}.LsmRealtimeService { *; }`,
    `-keep class ${packageName}.LsmCallActionReceiver { *; }`,
    `-keep class ${packageName}.LsmMessageActionReceiver { *; }`,
    `-keep class ${packageName}.LsmMessagingHelper { *; }`,
    `-keep class ${packageName}.LsmBootReceiver { *; }`,
    `-keep class ${packageName}.LsmNotificationModule { *; }`,
    `-keep class ${packageName}.LsmNotificationPackage { *; }`,
    `-keep class ${packageName}.LsmNotifFileProvider { *; }`,
    "",
  ].join("\n");
}

function buildLsmNotifFileProviderKt(packageName) {
  return `package ${packageName}

import androidx.core.content.FileProvider

class LsmNotifFileProvider : FileProvider()
`;
}

function buildLsmNotificationModuleKt(packageName) {
  return `package ${packageName}

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class LsmNotificationModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "LsmNotification"

  @ReactMethod
  fun startRealtimeService(serverUrl: String, authToken: String, deviceToken: String) {
    val url = serverUrl.trim().trimEnd('/')
    val auth = authToken.trim()
    val dev = deviceToken.trim()
    if (url.isBlank() || auth.isBlank()) return
    if (LsmRealtimeService.isStreamingWith(url, auth, dev)) return
    val ctx = reactApplicationContext
    val alreadyRunning = LsmRealtimeService.isRunning
    val intent = Intent(ctx, LsmRealtimeService::class.java).apply {
      action = if (alreadyRunning) LsmRealtimeService.ACTION_UPDATE else LsmRealtimeService.ACTION_START
      putExtra(LsmRealtimeService.EXTRA_SERVER_URL, url)
      putExtra(LsmRealtimeService.EXTRA_AUTH_TOKEN, auth)
      putExtra(LsmRealtimeService.EXTRA_DEVICE_TOKEN, dev)
    }
    try {
      if (alreadyRunning) {
        ctx.startService(intent)
      } else {
        ContextCompat.startForegroundService(ctx, intent)
      }
    } catch (_: Throwable) {}
  }

  @ReactMethod
  fun stopRealtimeService() {
    val ctx = reactApplicationContext
    val stopIntent = Intent(ctx, LsmRealtimeService::class.java).apply {
      action = LsmRealtimeService.ACTION_STOP
    }
    try {
      ctx.startService(stopIntent)
    } catch (_: Throwable) {
      ctx.getSharedPreferences(LsmRealtimeService.PREFS_NAME, Context.MODE_PRIVATE)
        .edit().putBoolean(LsmRealtimeService.KEY_ENABLED, false)
        .remove(LsmRealtimeService.KEY_AUTH_TOKEN).apply()
      try { ctx.stopService(Intent(ctx, LsmRealtimeService::class.java)) } catch (_: Throwable) {}
    }
  }

  @ReactMethod
  fun setAppForeground(foreground: Boolean) {
    LsmRealtimeService.isAppForeground = foreground
  }

  @ReactMethod
  fun cancelCallNotification(callId: String?) {
    LsmRealtimeService.cancelIncomingCallNotification(reactApplicationContext, callId)
  }

  @ReactMethod
  fun cancelConversationNotification(conversationId: String?) {
    LsmMessagingHelper.clearConversation(reactApplicationContext, conversationId)
  }

  @ReactMethod
  fun getCapabilities(promise: Promise) {
    val ctx = reactApplicationContext
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val canFullScreen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      nm?.canUseFullScreenIntent() ?: true
    } else {
      true
    }
    val ignoringBattery = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      pm?.isIgnoringBatteryOptimizations(ctx.packageName) ?: false
    } else {
      true
    }
    val statusChannelEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = nm?.getNotificationChannel(LsmRealtimeService.STATUS_CHANNEL_ID)
      ch == null || ch.importance != NotificationManager.IMPORTANCE_NONE
    } else {
      true
    }
    val map = Arguments.createMap().apply {
      putBoolean("canUseFullScreenIntent", canFullScreen)
      putBoolean("isIgnoringBatteryOptimizations", ignoringBattery)
      putBoolean("realtimeServiceRunning", LsmRealtimeService.isRunning)
      putBoolean("statusChannelEnabled", statusChannelEnabled)
      putInt("sdkInt", Build.VERSION.SDK_INT)
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun openFullScreenIntentSettings() {
    val ctx = reactApplicationContext
    val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT
    } else {
      Settings.ACTION_APPLICATION_DETAILS_SETTINGS
    }
    val intent = Intent(action, Uri.fromParts("package", ctx.packageName, null)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try { ctx.startActivity(intent) } catch (_: Throwable) {}
  }

  @ReactMethod
  fun requestIgnoreBatteryOptimizations() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val ctx = reactApplicationContext
    val intent = Intent(
      Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
      Uri.parse("package:" + ctx.packageName),
    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
    try { ctx.startActivity(intent) } catch (_: Throwable) {}
  }

  @ReactMethod
  fun openNotificationSettings() {
    val ctx = reactApplicationContext
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
    } else {
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null))
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { ctx.startActivity(intent) } catch (_: Throwable) {}
  }

  @ReactMethod
  fun openStatusChannelSettings() {
    val ctx = reactApplicationContext
    LsmRealtimeService.ensureStatusChannel(ctx)
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, LsmRealtimeService.STATUS_CHANNEL_ID)
    } else {
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null))
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { ctx.startActivity(intent) } catch (_: Throwable) {}
  }
}
`;
}

function buildLsmNotificationPackageKt(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LsmNotificationPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(LsmNotificationModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

const REQUIRED_PERMS = [
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.VIBRATE",
  "android.permission.WAKE_LOCK",
  "android.permission.POST_NOTIFICATIONS",
];

function withAndroidRealtimeNotifications(config) {
  const pkgName = config.android?.package || "dev.countryclub.lsmcomms";

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest["uses-permission"] = manifest["uses-permission"] || [];
    for (const perm of REQUIRED_PERMS) {
      if (!manifest["uses-permission"].some((p) => p?.$?.["android:name"] === perm)) {
        manifest["uses-permission"].push({ $: { "android:name": perm } });
      }
    }
    const appNode = manifest.application?.[0];
    if (appNode) {
      for (const act of appNode.activity || []) {
        if (act?.$?.["android:name"] === ".MainActivity") {
          act.$["android:showWhenLocked"] = "true";
          act.$["android:turnScreenOn"] = "true";
        }
      }
      appNode.service = appNode.service || [];
      if (!appNode.service.some((s) => s?.$?.["android:name"] === ".LsmRealtimeService")) {
        appNode.service.push({
          $: {
            "android:name": ".LsmRealtimeService",
            "android:exported": "false",
            "android:foregroundServiceType": "remoteMessaging",
          },
        });
      }
      appNode.receiver = appNode.receiver || [];
      if (!appNode.receiver.some((r) => r?.$?.["android:name"] === ".LsmCallActionReceiver")) {
        appNode.receiver.push({
          $: { "android:name": ".LsmCallActionReceiver", "android:exported": "false" },
        });
      }
      if (!appNode.receiver.some((r) => r?.$?.["android:name"] === ".LsmMessageActionReceiver")) {
        appNode.receiver.push({
          $: { "android:name": ".LsmMessageActionReceiver", "android:exported": "false" },
        });
      }
      appNode.provider = appNode.provider || [];
      const appIdPlaceholder = ["$", "{applicationId}"].join("");
      const notifAuthority = `${appIdPlaceholder}.lsmnotif.fileprovider`;
      const existingNotifProvider = appNode.provider.find(
        (p) => p?.$?.["android:authorities"] === notifAuthority,
      );
      if (existingNotifProvider?.$) {
        existingNotifProvider.$["android:name"] = ".LsmNotifFileProvider";
      } else {
        appNode.provider.push({
          $: {
            "android:name": ".LsmNotifFileProvider",
            "android:authorities": notifAuthority,
            "android:exported": "false",
            "android:grantUriPermissions": "true",
          },
          "meta-data": [
            {
              $: {
                "android:name": "android.support.FILE_PROVIDER_PATHS",
                "android:resource": "@xml/lsm_notif_file_paths",
              },
            },
          ],
        });
      }
      if (!appNode.receiver.some((r) => r?.$?.["android:name"] === ".LsmBootReceiver")) {
        appNode.receiver.push({
          $: { "android:name": ".LsmBootReceiver", "android:exported": "true" },
          "intent-filter": [
            {
              action: [
                { $: { "android:name": "android.intent.action.BOOT_COMPLETED" } },
                { $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } },
              ],
            },
          ],
        });
      }
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const projectRoot = cfg.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, "app/src/main/java", ...pkgName.split("."));
      const drawableDir = path.join(projectRoot, "app/src/main/res/drawable");
      const rawDir = path.join(projectRoot, "app/src/main/res/raw");
      const xmlDir = path.join(projectRoot, "app/src/main/res/xml");
      fs.mkdirSync(javaDir, { recursive: true });
      fs.mkdirSync(drawableDir, { recursive: true });
      fs.mkdirSync(rawDir, { recursive: true });
      fs.mkdirSync(xmlDir, { recursive: true });

      fs.writeFileSync(
        path.join(drawableDir, "ic_lsm_notification.xml"),
        buildNotificationIconXml(),
        "utf8",
      );
      fs.writeFileSync(path.join(rawDir, "lsm_keep.xml"), buildKeepResourcesXml(), "utf8");
      fs.writeFileSync(
        path.join(xmlDir, "lsm_notif_file_paths.xml"),
        buildNotifFilePathsXml(),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmRealtimeService.kt"),
        buildLsmRealtimeServiceKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmMessagingHelper.kt"),
        buildLsmMessagingHelperKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmMessageActionReceiver.kt"),
        buildLsmMessageActionReceiverKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmCallActionReceiver.kt"),
        buildLsmCallActionReceiverKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmBootReceiver.kt"),
        buildLsmBootReceiverKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmNotificationModule.kt"),
        buildLsmNotificationModuleKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmNotificationPackage.kt"),
        buildLsmNotificationPackageKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmNotifFileProvider.kt"),
        buildLsmNotifFileProviderKt(pkgName),
        "utf8",
      );

      const proguardPath = path.join(projectRoot, "app/proguard-rules.pro");
      const existing = fs.existsSync(proguardPath) ? fs.readFileSync(proguardPath, "utf8") : "";
      if (!existing.includes(REALTIME_PROGUARD_MARKER)) {
        const sep = existing.length === 0 ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
        fs.writeFileSync(proguardPath, `${existing}${sep}${buildProguardRules(pkgName)}`, "utf8");
      }
      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (!src.includes("add(LsmNotificationPackage())")) {
      cfg.modResults.contents = src.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        "$1\n              add(LsmNotificationPackage())",
      );
    }
    return cfg;
  });

  return config;
}

withAndroidRealtimeNotifications.buildLsmNotificationModuleKt = buildLsmNotificationModuleKt;
module.exports = withAndroidRealtimeNotifications;
