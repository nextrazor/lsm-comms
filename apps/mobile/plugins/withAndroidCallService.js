const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");

const CALL_SERVICE_PROGUARD_MARKER = "# --- LSM.Comms Call Foreground Service keep rules ---";

function buildCallServiceProguardRules(packageName) {
  return [
    CALL_SERVICE_PROGUARD_MARKER,
    `-keep class ${packageName}.LsmCallForegroundService { *; }`,
    `-keep class ${packageName}.LsmCallServiceModule { *; }`,
    `-keep class ${packageName}.LsmCallServicePackage { *; }`,
    "",
  ].join("\n");
}

function buildLsmCallForegroundServiceKt(packageName) {
  return `package ${packageName}

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class LsmCallForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "lsm_active_call_channel"
    const val NOTIFICATION_ID = 4201
    const val ACTION_START = "dev.countryclub.lsmcomms.action.START_CALL_SERVICE"
    const val ACTION_STOP = "dev.countryclub.lsmcomms.action.STOP_CALL_SERVICE"
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
    private const val WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L
  }

  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelfSafely()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }
      ?: "LSM.Comms — Активный звонок"
    val body = intent?.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() }
      ?: "Нажмите, чтобы вернуться во встречу"

    ensureNotificationChannel()
    val notification = buildNotification(title, body)
    startForegroundCompat(notification)
    acquirePartialWakeLock()

    return START_NOT_STICKY
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Активный звонок",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Удерживает аудиосвязь и микрофон активными при сворачивании приложения"
      setShowBadge(false)
      setSound(null, null)
    }
    mgr.createNotificationChannel(channel)
  }

  private fun buildNotification(title: String, body: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(this, 0, it, pendingFlags)
    }
    val icRes = resources.getIdentifier("ic_lsm_notification", "drawable", packageName)
    val smallIcon = icRes.takeIf { it != 0 }
      ?: applicationInfo.icon.takeIf { it != 0 }
      ?: android.R.drawable.stat_sys_phone_call
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(body)
      .setSmallIcon(smallIcon)
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setSilent(true)
      .apply {
        if (contentIntent != null) setContentIntent(contentIntent)
      }
      .build()
  }

  private fun startForegroundCompat(notification: Notification) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val hasMicPermission = ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.RECORD_AUDIO,
      ) == PackageManager.PERMISSION_GRANTED
      val fgsType = if (hasMicPermission) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      } else {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      }
      startForeground(NOTIFICATION_ID, notification, fgsType)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun acquirePartialWakeLock() {
    try {
      if (wakeLock?.isHeld == true) return
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LsmComms::ActiveCallWakeLock")
      wl.setReferenceCounted(false)
      wl.acquire(WAKE_LOCK_TIMEOUT_MS)
      wakeLock = wl
    } catch (_: Throwable) {
      // Ignore wake lock failures on restricted devices
    }
  }

  private fun releasePartialWakeLock() {
    try {
      wakeLock?.let { wl ->
        if (wl.isHeld) wl.release()
      }
    } catch (_: Throwable) {
      // Ignore
    } finally {
      wakeLock = null
    }
  }

  private fun stopSelfSafely() {
    releasePartialWakeLock()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
    } catch (_: Throwable) {
      // Ignore
    }
    stopSelf()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelfSafely()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    releasePartialWakeLock()
    super.onDestroy()
  }
}
`;
}

function buildLsmCallServiceModuleKt(packageName) {
  return `package ${packageName}

import android.content.Intent
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class LsmCallServiceModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "LsmCallService"

  @ReactMethod
  fun startCallService(title: String?, body: String?) {
    val ctx = reactApplicationContext
    val intent = Intent(ctx, LsmCallForegroundService::class.java).apply {
      action = LsmCallForegroundService.ACTION_START
      if (!title.isNullOrBlank()) putExtra(LsmCallForegroundService.EXTRA_TITLE, title)
      if (!body.isNullOrBlank()) putExtra(LsmCallForegroundService.EXTRA_BODY, body)
    }
    try {
      ContextCompat.startForegroundService(ctx, intent)
    } catch (_: Throwable) {
      // Ignore OS background start restrictions (Android 12+ ForegroundServiceStartNotAllowedException)
    }
  }

  @ReactMethod
  fun stopCallService() {
    val ctx = reactApplicationContext
    try {
      ctx.stopService(Intent(ctx, LsmCallForegroundService::class.java))
    } catch (_: Throwable) {
      // Ignore
    }
  }
}
`;
}

function buildLsmCallServicePackageKt(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LsmCallServicePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(LsmCallServiceModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

function withAndroidCallService(config) {
  const pkgName = config.android?.package || "dev.countryclub.lsmcomms";

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest["uses-permission"] = manifest["uses-permission"] || [];
    const requiredPerms = [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_MICROPHONE",
      "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "android.permission.WAKE_LOCK",
    ];
    for (const perm of requiredPerms) {
      const hasPerm = manifest["uses-permission"].some((p) => p?.$?.["android:name"] === perm);
      if (!hasPerm) {
        manifest["uses-permission"].push({ $: { "android:name": perm } });
      }
    }

    const appNode = manifest.application?.[0];
    if (appNode) {
      appNode.service = appNode.service || [];
      const serviceName = ".LsmCallForegroundService";
      const hasService = appNode.service.some((s) => s?.$?.["android:name"] === serviceName);
      if (!hasService) {
        appNode.service.push({
          $: {
            "android:name": serviceName,
            "android:exported": "false",
            "android:foregroundServiceType": "microphone|mediaPlayback",
          },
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
      fs.mkdirSync(javaDir, { recursive: true });
      fs.writeFileSync(
        path.join(javaDir, "LsmCallForegroundService.kt"),
        buildLsmCallForegroundServiceKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmCallServiceModule.kt"),
        buildLsmCallServiceModuleKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmCallServicePackage.kt"),
        buildLsmCallServicePackageKt(pkgName),
        "utf8",
      );

      const proguardPath = path.join(projectRoot, "app/proguard-rules.pro");
      const existingProguard = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, "utf8")
        : "";
      if (!existingProguard.includes(CALL_SERVICE_PROGUARD_MARKER)) {
        const separator =
          existingProguard.length === 0 ? "" : existingProguard.endsWith("\n") ? "\n" : "\n\n";
        fs.writeFileSync(
          proguardPath,
          `${existingProguard}${separator}${buildCallServiceProguardRules(pkgName)}`,
          "utf8",
        );
      }
      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes("add(LsmCallServicePackage())")) {
      src = src.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        "$1\n              add(LsmCallServicePackage())",
      );
      cfg.modResults.contents = src;
    }
    return cfg;
  });

  return config;
}

module.exports = withAndroidCallService;
