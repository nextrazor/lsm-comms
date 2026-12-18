function buildNotificationIconXml() {
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M12,2C6.48,2 2,6.04 2,11.02C2,13.86 3.46,16.4 5.75,18.06L4.8,21.4C4.69,21.79 5.1,22.12 5.46,21.92L9.28,19.83C10.16,20.05 11.07,20.17 12,20.17C17.52,20.17 22,16.13 22,11.15C22,6.17 17.52,2 12,2ZM10,14.5H8V12.5H10V14.5ZM13,14.5H11V12.5H13V14.5ZM16,14.5H14V12.5H16V14.5Z" />
</vector>
`;
}

function buildKeepResourcesXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@drawable/ic_lsm_notification" />
`;
}

function buildLsmRealtimeServiceKt(packageName) {
  return `package ${packageName}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.math.abs

class LsmRealtimeService : Service() {

  companion object {
    const val PREFS_NAME = "lsm_realtime_prefs"
    const val KEY_SERVER_URL = "server_url"
    const val KEY_AUTH_TOKEN = "auth_token"
    const val KEY_DEVICE_TOKEN = "device_token"
    const val KEY_ENABLED = "enabled"

    const val ACTION_START = "${packageName}.action.START_REALTIME_SERVICE"
    const val ACTION_UPDATE = "${packageName}.action.UPDATE_REALTIME_SERVICE"
    const val ACTION_STOP = "${packageName}.action.STOP_REALTIME_SERVICE"
    const val ACTION_CANCEL_CALL = "${packageName}.action.CANCEL_CALL_NOTIF"

    const val EXTRA_SERVER_URL = "serverUrl"
    const val EXTRA_AUTH_TOKEN = "authToken"
    const val EXTRA_DEVICE_TOKEN = "deviceToken"
    const val EXTRA_CALL_ID = "callId"

    const val STATUS_NOTIF_ID = 4301
    const val STATUS_CHANNEL_ID = "lsm_realtime_status"
    const val CALL_CHANNEL_ID = "lsm_incoming_calls_v2"
    const val MSG_CHANNEL_ID = "lsm_messages_v2"
    const val MAIL_CHANNEL_ID = "lsm_mail_v2"
    const val MEETINGS_CHANNEL_ID = "lsm_meetings_v1"

    @Volatile var isRunning = false
    @Volatile var isWorkerAlive = false
    @Volatile var isAppForeground = false
    @Volatile var activeServerUrl = ""
    @Volatile var activeAuthToken = ""
    @Volatile var activeDeviceToken = ""

    fun isStreamingWith(url: String, auth: String, dev: String): Boolean =
      isRunning && isWorkerAlive && activeServerUrl == url && activeAuthToken == auth && activeDeviceToken == dev

    fun ensureStatusChannel(ctx: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (mgr.getNotificationChannel(STATUS_CHANNEL_ID) == null) {
        mgr.createNotificationChannel(
          NotificationChannel(STATUS_CHANNEL_ID, "Фоновое подключение уведомлений", NotificationManager.IMPORTANCE_MIN).apply {
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
          },
        )
      }
    }

    fun callNotificationId(callId: String): Int =
      45000 + (abs(callId.hashCode()) % 10000)

    fun cancelIncomingCallNotification(ctx: Context, callId: String?) {
      if (callId.isNullOrBlank()) return
      val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      mgr.cancel(callNotificationId(callId))
    }
  }

  private val workerLock = Any()
  private var workerThread: Thread? = null
  @Volatile private var shouldStream = false
  @Volatile private var activeConn: HttpURLConnection? = null
  @Volatile private var currentServerUrl = ""
  @Volatile private var currentAuthToken = ""
  @Volatile private var currentDeviceToken = ""

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    when (intent?.action) {
      ACTION_STOP -> {
        prefs.edit().putBoolean(KEY_ENABLED, false).remove(KEY_AUTH_TOKEN).apply()
        stopSelfSafely()
        return START_NOT_STICKY
      }
      ACTION_CANCEL_CALL -> {
        cancelIncomingCallNotification(this, intent.getStringExtra(EXTRA_CALL_ID))
        return if (isRunning) START_STICKY else START_NOT_STICKY
      }
      ACTION_START, ACTION_UPDATE -> {
        val url = intent.getStringExtra(EXTRA_SERVER_URL)?.trim()?.trimEnd('/') ?: ""
        val auth = intent.getStringExtra(EXTRA_AUTH_TOKEN)?.trim() ?: ""
        val dev = intent.getStringExtra(EXTRA_DEVICE_TOKEN)?.trim() ?: ""
        if (url.isBlank() || auth.isBlank()) {
          stopSelfSafely()
          return START_NOT_STICKY
        }
        prefs.edit()
          .putString(KEY_SERVER_URL, url)
          .putString(KEY_AUTH_TOKEN, auth)
          .putString(KEY_DEVICE_TOKEN, dev)
          .putBoolean(KEY_ENABLED, true)
          .apply()
        beginStreaming(url, auth, dev, promoteForeground = intent.action == ACTION_START || !isRunning)
        return START_STICKY
      }
      else -> {
        val enabled = prefs.getBoolean(KEY_ENABLED, false)
        val url = prefs.getString(KEY_SERVER_URL, "") ?: ""
        val auth = prefs.getString(KEY_AUTH_TOKEN, "") ?: ""
        val dev = prefs.getString(KEY_DEVICE_TOKEN, "") ?: ""
        if (!enabled || url.isBlank() || auth.isBlank()) {
          stopSelfSafely()
          return START_NOT_STICKY
        }
        beginStreaming(url, auth, dev)
        return START_STICKY
      }
    }
  }

  private fun beginStreaming(url: String, auth: String, dev: String, promoteForeground: Boolean = true) {
    ensureChannels()
    if (promoteForeground) startForegroundCompat()
    isRunning = true

    val changed = url != currentServerUrl || auth != currentAuthToken || dev != currentDeviceToken
    currentServerUrl = url
    currentAuthToken = auth
    currentDeviceToken = dev
    activeServerUrl = url
    activeAuthToken = auth
    activeDeviceToken = dev

    synchronized(workerLock) {
      if (workerThread?.isAlive == true && !changed) return
      shouldStream = false
      try { activeConn?.disconnect() } catch (_: Throwable) {}
      workerThread?.interrupt()

      shouldStream = true
      val t = Thread({ runSseLoop() }, "LsmRealtimeSse")
      t.isDaemon = true
      workerThread = t
      t.start()
    }
  }

  private fun ensureChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    ensureStatusChannel(this)
    val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (mgr.getNotificationChannel(CALL_CHANNEL_ID) == null) {
      val ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      val audioAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
      mgr.createNotificationChannel(
        NotificationChannel(CALL_CHANNEL_ID, "Входящие звонки", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Уведомления о входящих звонках на весь экран и звук вызова"
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          enableVibration(true)
          vibrationPattern = longArrayOf(0L, 700L, 500L, 700L)
          setSound(ringtoneUri, audioAttrs)
        },
      )
    }
    if (mgr.getNotificationChannel(MSG_CHANNEL_ID) == null) {
      mgr.createNotificationChannel(
        NotificationChannel(MSG_CHANNEL_ID, "Сообщения в чатах", NotificationManager.IMPORTANCE_HIGH).apply {
          enableVibration(true)
        },
      )
    }
    if (mgr.getNotificationChannel(MAIL_CHANNEL_ID) == null) {
      mgr.createNotificationChannel(
        NotificationChannel(MAIL_CHANNEL_ID, "Корпоративная почта", NotificationManager.IMPORTANCE_DEFAULT),
      )
    }
    if (mgr.getNotificationChannel(MEETINGS_CHANNEL_ID) == null) {
      mgr.createNotificationChannel(
        NotificationChannel(MEETINGS_CHANNEL_ID, "Встречи и напоминания", NotificationManager.IMPORTANCE_HIGH).apply {
          enableVibration(true)
        },
      )
    }
  }

  private fun resolveSmallIcon(): Int {
    val icRes = resources.getIdentifier("ic_lsm_notification", "drawable", packageName)
    return if (icRes != 0) icRes else (applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.stat_notify_chat)
  }

  private fun pendingFlags(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }

  private fun startForegroundCompat() {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val pi = launchIntent?.let { PendingIntent.getActivity(this, 10, it, pendingFlags()) }
    val notif = NotificationCompat.Builder(this, STATUS_CHANNEL_ID)
      .setContentTitle("LSM.Comms на связи")
      .setContentText("Ожидание звонков и сообщений")
      .setSmallIcon(resolveSmallIcon())
      .setOngoing(false)
      .setShowWhen(false)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .apply { if (pi != null) setContentIntent(pi) }
      .build()
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(STATUS_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(STATUS_NOTIF_ID, notif)
      }
    } catch (_: Throwable) {
      // Ignore foreground restrictions on restricted background launches
    }
  }

  private fun runSseLoop() {
    isWorkerAlive = true
    var backoffMs = 2000L
    try {
      while (shouldStream) {
      var conn: HttpURLConnection? = null
      try {
        val baseUrl = currentServerUrl
        val auth = currentAuthToken
        val dev = currentDeviceToken
        if (baseUrl.isBlank() || auth.isBlank()) break
        val encDev = URLEncoder.encode(dev, "UTF-8")
        val endpoint = URL("$baseUrl/api/v1/devices/stream?deviceToken=$encDev")
        conn = (endpoint.openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          connectTimeout = 15000
          readTimeout = 70000
          useCaches = false
          setRequestProperty("Accept", "text/event-stream")
          setRequestProperty("Authorization", "Bearer $auth")
        }
        activeConn = conn
        val code = conn.responseCode
        if (code == 401) {
          getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putBoolean(KEY_ENABLED, false).remove(KEY_AUTH_TOKEN).apply()
          stopSelfSafely()
          return
        }
        if (code in 200..299) {
          backoffMs = 2000L
          BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
            val dataBuf = StringBuilder()
            var eventName = ""
            while (shouldStream) {
              val line = reader.readLine() ?: break
              when {
                line.startsWith(":") -> Unit
                line.startsWith("event:") -> eventName = line.substring(6).trim()
                line.startsWith("data:") -> {
                  if (dataBuf.isNotEmpty()) dataBuf.append("\\n")
                  dataBuf.append(line.substring(5).trimStart())
                }
                line.isEmpty() -> {
                  if (dataBuf.isNotEmpty()) {
                    if (eventName.isEmpty() || eventName == "notification") {
                      handlePayloadJson(dataBuf.toString())
                    }
                    dataBuf.setLength(0)
                  }
                  eventName = ""
                }
              }
            }
          }
        }
      } catch (_: Throwable) {
        // Reconnect with backoff below
      } finally {
        activeConn = null
        try { conn?.disconnect() } catch (_: Throwable) {}
      }
      if (!shouldStream) break
      try {
        Thread.sleep(backoffMs)
      } catch (_: InterruptedException) {
        if (!shouldStream) break
      }
      backoffMs = (backoffMs * 2).coerceAtMost(30000L)
      }
    } finally {
      isWorkerAlive = false
    }
  }

  private fun handlePayloadJson(raw: String) {
    try {
      val obj = JSONObject(raw)
      val type = obj.optString("type", "")
      val title = obj.optString("title", "LSM.Comms").ifBlank { "LSM.Comms" }
      val body = obj.optString("body", "")
      val tag = obj.optString("tag", "")
      val url = obj.optString("url", "/")
      val callId = obj.optString("callId", "")
      val convId = obj.optString("conversationId", "")
      val callerName = obj.optString("callerName", title).ifBlank { title }

      if (type == "call_ended") {
        cancelIncomingCallNotification(this, callId)
        return
      }
      if (type == "incoming_call" && callId.isNotBlank()) {
        if (isAppForeground) return
        postIncomingCallNotification(callId, convId, callerName, title, body)
        return
      }

      val channelId = when (type) {
        "new_mail", "mail" -> MAIL_CHANNEL_ID
        "meeting_reminder", "meeting_created", "meeting_rescheduled" -> MEETINGS_CHANNEL_ID
        else -> MSG_CHANNEL_ID
      }
      val deepUri = buildDeepLinkUri(url)
      val senderName = obj.optString("senderName", "").trim()
      if (type == "message" && convId.isNotBlank() && senderName.isNotBlank()) {
        val convTitle = obj.optString("conversationTitle", title).ifBlank { title }
        val convType = obj.optString("conversationType", "dm").ifBlank { "dm" }
        val senderId = obj.optString("senderId", "")
        val senderAvatarUrl = obj.optString("senderAvatarUrl", "").takeIf { it.isNotBlank() }
        val mediaUrl = obj.optString("mediaUrl", "").takeIf { it.isNotBlank() }
        val mediaMimeType = obj.optString("mediaMimeType", "").takeIf { it.isNotBlank() }
        LsmMessagingHelper.postMessageNotification(
          ctx = this,
          serverUrl = currentServerUrl,
          authToken = currentAuthToken,
          conversationId = convId,
          conversationTitle = convTitle,
          conversationType = convType,
          senderId = senderId,
          senderName = senderName,
          senderAvatarUrl = senderAvatarUrl,
          body = body,
          mediaUrl = mediaUrl,
          mediaMimeType = mediaMimeType,
          deepLinkUrl = deepUri,
          smallIconRes = resolveSmallIcon(),
        )
        return
      }
      val tapIntent = Intent(Intent.ACTION_VIEW, Uri.parse(deepUri)).apply {
        setPackage(packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val notifId = if (tag.isNotBlank()) 60000 + (abs(tag.hashCode()) % 20000) else 61000
      val tapPi = PendingIntent.getActivity(this, notifId, tapIntent, pendingFlags())
      val notif = NotificationCompat.Builder(this, channelId)
        .setSmallIcon(resolveSmallIcon())
        .setContentTitle(title)
        .setContentText(body.ifBlank { "Новое уведомление" })
        .setStyle(NotificationCompat.BigTextStyle().bigText(body.ifBlank { "Новое уведомление" }))
        .setAutoCancel(true)
        .setContentIntent(tapPi)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .build()
      val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      mgr.notify(notifId, notif)
    } catch (_: Throwable) {
      // Ignore malformed SSE frame
    }
  }

  private fun postIncomingCallNotification(
    callId: String,
    convId: String,
    callerName: String,
    title: String,
    body: String,
  ) {
    val encCall = URLEncoder.encode(callId, "UTF-8")
    val encConv = URLEncoder.encode(convId, "UTF-8")
    val openUri = "lsmcomms://openCall/$encCall?conv=$encConv"
    val acceptUri = "lsmcomms://openCall/$encCall?callAction=accept&conv=$encConv"

    val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse(openUri)).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val acceptIntent = Intent(Intent.ACTION_VIEW, Uri.parse(acceptUri)).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val declineIntent = Intent(this, LsmCallActionReceiver::class.java).apply {
      action = LsmCallActionReceiver.ACTION_DECLINE_CALL
      putExtra(EXTRA_CALL_ID, callId)
    }

    val notifId = callNotificationId(callId)
    val openPi = PendingIntent.getActivity(this, notifId, openIntent, pendingFlags())
    val acceptPi = PendingIntent.getActivity(this, notifId + 10001, acceptIntent, pendingFlags())
    val declinePi = PendingIntent.getBroadcast(this, notifId + 20002, declineIntent, pendingFlags())

    val caller = Person.Builder().setName(callerName).setImportant(true).build()
    val notif = NotificationCompat.Builder(this, CALL_CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon())
      .setContentTitle(title)
      .setContentText(body.ifBlank { "Входящий звонок в LSM.Comms" })
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(45000L)
      .setContentIntent(openPi)
      .setFullScreenIntent(openPi, true)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, acceptPi))
      .build()
    notif.flags = notif.flags or Notification.FLAG_INSISTENT

    val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    mgr.notify(notifId, notif)
  }

  private fun buildDeepLinkUri(rawUrl: String): String {
    val trimmed = rawUrl.trim()
    if (trimmed.startsWith("lsmcomms://")) return trimmed
    val clean = trimmed.trimStart('/')
    return if (clean.startsWith("?")) "lsmcomms://workspace$clean" else "lsmcomms://$clean"
  }

  private fun stopSelfSafely() {
    shouldStream = false
    isRunning = false
    isWorkerAlive = false
    activeServerUrl = ""
    activeAuthToken = ""
    activeDeviceToken = ""
    synchronized(workerLock) {
      try { activeConn?.disconnect() } catch (_: Throwable) {}
      workerThread?.interrupt()
      workerThread = null
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
    } catch (_: Throwable) {}
    stopSelf()
  }

  override fun onDestroy() {
    shouldStream = false
    isRunning = false
    isWorkerAlive = false
    activeServerUrl = ""
    activeAuthToken = ""
    activeDeviceToken = ""
    synchronized(workerLock) {
      try { activeConn?.disconnect() } catch (_: Throwable) {}
      workerThread?.interrupt()
      workerThread = null
    }
    super.onDestroy()
  }
}
`;
}

function buildLsmCallActionReceiverKt(packageName) {
  return `package ${packageName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class LsmCallActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_DECLINE_CALL = "${packageName}.action.DECLINE_CALL"
  }

  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != ACTION_DECLINE_CALL) return
    val callId = intent.getStringExtra(LsmRealtimeService.EXTRA_CALL_ID) ?: return
    LsmRealtimeService.cancelIncomingCallNotification(context, callId)

    val prefs = context.getSharedPreferences(LsmRealtimeService.PREFS_NAME, Context.MODE_PRIVATE)
    val serverUrl = prefs.getString(LsmRealtimeService.KEY_SERVER_URL, "")?.trim()?.trimEnd('/') ?: ""
    val authToken = prefs.getString(LsmRealtimeService.KEY_AUTH_TOKEN, "")?.trim() ?: ""
    if (serverUrl.isBlank() || authToken.isBlank()) return

    val pendingResult = goAsync()
    Thread({
      var conn: HttpURLConnection? = null
      try {
        val encCallId = URLEncoder.encode(callId, "UTF-8")
        conn = (URL("$serverUrl/api/v1/calls/$encCallId/decline").openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          connectTimeout = 8000
          readTimeout = 8000
          doOutput = true
          setRequestProperty("Authorization", "Bearer $authToken")
          setRequestProperty("Content-Type", "application/json")
        }
        conn.outputStream.use { it.write("{}".toByteArray(Charsets.UTF_8)) }
        conn.responseCode
      } catch (_: Throwable) {
        // Ignore network errors while declining from background notification
      } finally {
        try { conn?.disconnect() } catch (_: Throwable) {}
        pendingResult.finish()
      }
    }, "LsmDeclineCall").start()
  }
}
`;
}

function buildLsmBootReceiverKt(packageName) {
  return `package ${packageName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class LsmBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val prefs = context.getSharedPreferences(LsmRealtimeService.PREFS_NAME, Context.MODE_PRIVATE)
    val enabled = prefs.getBoolean(LsmRealtimeService.KEY_ENABLED, false)
    val url = prefs.getString(LsmRealtimeService.KEY_SERVER_URL, "") ?: ""
    val auth = prefs.getString(LsmRealtimeService.KEY_AUTH_TOKEN, "") ?: ""
    val dev = prefs.getString(LsmRealtimeService.KEY_DEVICE_TOKEN, "") ?: ""
    if (!enabled || url.isBlank() || auth.isBlank()) return

    val svcIntent = Intent(context, LsmRealtimeService::class.java).apply {
      this.action = LsmRealtimeService.ACTION_START
      putExtra(LsmRealtimeService.EXTRA_SERVER_URL, url)
      putExtra(LsmRealtimeService.EXTRA_AUTH_TOKEN, auth)
      putExtra(LsmRealtimeService.EXTRA_DEVICE_TOKEN, dev)
    }
    try {
      ContextCompat.startForegroundService(context, svcIntent)
    } catch (_: Throwable) {
      // Android 15 may disallow FGS start directly on boot on restricted devices
    }
  }
}
`;
}

module.exports = {
  buildNotificationIconXml,
  buildKeepResourcesXml,
  buildLsmRealtimeServiceKt,
  buildLsmCallActionReceiverKt,
  buildLsmBootReceiverKt,
};
