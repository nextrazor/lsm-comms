function buildNotifFilePathsXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <cache-path name="lsm_notif_media" path="notif_media/" />
</paths>
`;
}

function buildLsmMessagingHelperKt(packageName) {
  return `package ${packageName}

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.FileProvider
import androidx.core.graphics.drawable.IconCompat
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs

object LsmMessagingHelper {
  const val KEY_TEXT_REPLY = "lsm_reply_text"
  private const val MAX_MESSAGES_PER_CONV = 8
  private const val MAX_MEDIA_BYTES = 5 * 1024 * 1024
  private const val MAX_AVATAR_BYTES = 1024 * 1024
  private const val MAX_CACHE_FILES = 40
  private const val MAX_AVATAR_CACHE = 32

  data class StoredMessage(
    val text: String,
    val timestampMs: Long,
    val isSelf: Boolean,
    val senderKey: String,
    val senderName: String,
    val senderAvatarUrl: String?,
    val mediaUri: Uri?,
    val mediaMimeType: String?,
  )

  data class ConversationThread(
    var conversationTitle: String,
    var conversationType: String,
    var deepLinkUrl: String,
    val messages: MutableList<StoredMessage> = mutableListOf(),
  )

  private val threads = ConcurrentHashMap<String, ConversationThread>()
  private val avatarCache = ConcurrentHashMap<String, Bitmap>()

  fun conversationNotificationId(conversationId: String): Int {
    val tag = "chat-$conversationId"
    return 60000 + (abs(tag.hashCode()) % 20000)
  }

  fun clearConversation(ctx: Context, conversationId: String?) {
    if (conversationId.isNullOrBlank()) return
    threads.remove(conversationId)
    val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    mgr.cancel(conversationNotificationId(conversationId))
  }

  fun postMessageNotification(
    ctx: Context,
    serverUrl: String,
    authToken: String,
    conversationId: String,
    conversationTitle: String,
    conversationType: String,
    senderId: String,
    senderName: String,
    senderAvatarUrl: String?,
    body: String,
    mediaUrl: String?,
    mediaMimeType: String?,
    deepLinkUrl: String,
    smallIconRes: Int,
  ) {
    val resolvedMedia = if (!mediaUrl.isNullOrBlank()) {
      downloadMediaToContentUri(ctx, serverUrl, authToken, mediaUrl, mediaMimeType)
    } else {
      null
    }
    val entry = StoredMessage(
      text = body.ifBlank { "Новое сообщение" },
      timestampMs = System.currentTimeMillis(),
      isSelf = false,
      senderKey = senderId.ifBlank { senderName },
      senderName = senderName.ifBlank { conversationTitle.ifBlank { "LSM.Comms" } },
      senderAvatarUrl = senderAvatarUrl?.takeIf { it.isNotBlank() },
      mediaUri = resolvedMedia?.first,
      mediaMimeType = resolvedMedia?.second,
    )
    val thread = threads.compute(conversationId) { _, existing ->
      val current = existing ?: ConversationThread(
        conversationTitle = conversationTitle.ifBlank { senderName },
        conversationType = conversationType.ifBlank { "dm" },
        deepLinkUrl = deepLinkUrl,
      )
      if (conversationTitle.isNotBlank()) current.conversationTitle = conversationTitle
      if (conversationType.isNotBlank()) current.conversationType = conversationType
      if (deepLinkUrl.isNotBlank()) current.deepLinkUrl = deepLinkUrl
      synchronized(current.messages) {
        current.messages.add(entry)
        while (current.messages.size > MAX_MESSAGES_PER_CONV) {
          current.messages.removeAt(0)
        }
      }
      current
    } ?: return

    renderThreadNotification(
      ctx = ctx,
      serverUrl = serverUrl,
      authToken = authToken,
      conversationId = conversationId,
      thread = thread,
      smallIconRes = smallIconRes,
      onlyAlertOnce = false,
    )
  }

  fun appendOwnReplyAndRefresh(
    ctx: Context,
    serverUrl: String,
    authToken: String,
    conversationId: String,
    replyText: String?,
    smallIconRes: Int,
  ) {
    val thread = threads[conversationId]
    if (thread == null) {
      val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      mgr.cancel(conversationNotificationId(conversationId))
      return
    }
    if (!replyText.isNullOrBlank()) {
      synchronized(thread.messages) {
        thread.messages.add(
          StoredMessage(
            text = replyText,
            timestampMs = System.currentTimeMillis(),
            isSelf = true,
            senderKey = "self",
            senderName = "Вы",
            senderAvatarUrl = null,
            mediaUri = null,
            mediaMimeType = null,
          ),
        )
        while (thread.messages.size > MAX_MESSAGES_PER_CONV) {
          thread.messages.removeAt(0)
        }
      }
    }
    renderThreadNotification(
      ctx = ctx,
      serverUrl = serverUrl,
      authToken = authToken,
      conversationId = conversationId,
      thread = thread,
      smallIconRes = smallIconRes,
      onlyAlertOnce = true,
    )
  }

  private fun renderThreadNotification(
    ctx: Context,
    serverUrl: String,
    authToken: String,
    conversationId: String,
    thread: ConversationThread,
    smallIconRes: Int,
    onlyAlertOnce: Boolean,
  ) {
    val snapshot = synchronized(thread.messages) { thread.messages.toList() }
    if (snapshot.isEmpty()) return

    val mePerson = Person.Builder().setName("Вы").setKey("self").build()
    val style = NotificationCompat.MessagingStyle(mePerson)
    val isGroup = thread.conversationType != "dm"
    style.isGroupConversation = isGroup
    if (isGroup && thread.conversationTitle.isNotBlank()) {
      style.conversationTitle = thread.conversationTitle
    }

    var latestRemoteAvatar: Bitmap? = null
    for (msg in snapshot) {
      val person = if (msg.isSelf) {
        mePerson
      } else {
        val avatar = msg.senderAvatarUrl?.let { loadAvatarBitmap(serverUrl, authToken, it) }
        if (avatar != null) latestRemoteAvatar = avatar
        Person.Builder()
          .setKey(msg.senderKey)
          .setName(msg.senderName)
          .apply { if (avatar != null) setIcon(IconCompat.createWithBitmap(avatar)) }
          .build()
      }
      val styleMsg = NotificationCompat.MessagingStyle.Message(msg.text, msg.timestampMs, person)
      if (msg.mediaUri != null && !msg.mediaMimeType.isNullOrBlank()) {
        styleMsg.setData(msg.mediaMimeType, msg.mediaUri)
      }
      style.addMessage(styleMsg)
    }

    val notifId = conversationNotificationId(conversationId)
    val tapIntent = Intent(Intent.ACTION_VIEW, Uri.parse(thread.deepLinkUrl)).apply {
      setPackage(ctx.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val immutableFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val mutableFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val tapPi = PendingIntent.getActivity(ctx, notifId, tapIntent, immutableFlags)

    val replyIntent = Intent(ctx, LsmMessageActionReceiver::class.java).apply {
      action = LsmMessageActionReceiver.ACTION_REPLY
      putExtra(LsmMessageActionReceiver.EXTRA_CONVERSATION_ID, conversationId)
    }
    val replyPi = PendingIntent.getBroadcast(ctx, notifId + 30001, replyIntent, mutableFlags)
    val remoteInput = RemoteInput.Builder(KEY_TEXT_REPLY)
      .setLabel("Ответить...")
      .build()
    val replyAction = NotificationCompat.Action.Builder(smallIconRes, "Ответить", replyPi)
      .addRemoteInput(remoteInput)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setAllowGeneratedReplies(true)
      .setShowsUserInterface(false)
      .build()

    val markReadIntent = Intent(ctx, LsmMessageActionReceiver::class.java).apply {
      action = LsmMessageActionReceiver.ACTION_MARK_READ
      putExtra(LsmMessageActionReceiver.EXTRA_CONVERSATION_ID, conversationId)
    }
    val markReadPi = PendingIntent.getBroadcast(ctx, notifId + 40001, markReadIntent, immutableFlags)
    val markReadAction = NotificationCompat.Action.Builder(smallIconRes, "Прочитано", markReadPi)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
      .setShowsUserInterface(false)
      .build()

    val lastMsg = snapshot.last()
    val builder = NotificationCompat.Builder(ctx, LsmRealtimeService.MSG_CHANNEL_ID)
      .setSmallIcon(smallIconRes)
      .setContentTitle(thread.conversationTitle.ifBlank { lastMsg.senderName })
      .setContentText(lastMsg.text)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setOnlyAlertOnce(onlyAlertOnce)
      .setContentIntent(tapPi)
      .addAction(replyAction)
      .addAction(markReadAction)

    if (latestRemoteAvatar != null) {
      builder.setLargeIcon(latestRemoteAvatar)
    }

    val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    mgr.notify(notifId, builder.build())
  }

  private fun isSameOrigin(base: URL, target: URL): Boolean {
    if (!base.host.equals(target.host, ignoreCase = true)) return false
    val basePort = if (base.port != -1) base.port else base.defaultPort
    val targetPort = if (target.port != -1) target.port else target.defaultPort
    return basePort == targetPort
  }

  private fun downloadBytes(
    serverUrl: String,
    authToken: String,
    rawUrl: String,
    maxBytes: Int,
  ): Pair<ByteArray, String?>? {
    try {
      val baseUrl = URL(serverUrl.trimEnd('/') + "/")
      var currentUrl = if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
        URL(rawUrl)
      } else {
        URL(baseUrl, rawUrl.trimStart('/'))
      }
      var redirects = 0
      while (redirects < 4) {
        val conn = (currentUrl.openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          connectTimeout = 6000
          readTimeout = 8000
          instanceFollowRedirects = false
          useCaches = true
          if (authToken.isNotBlank() && isSameOrigin(baseUrl, currentUrl)) {
            setRequestProperty("Authorization", "Bearer $authToken")
          }
        }
        try {
          val code = conn.responseCode
          if (code in 300..399) {
            val loc = conn.getHeaderField("Location") ?: return null
            currentUrl = URL(currentUrl, loc)
            redirects++
            continue
          }
          if (code !in 200..299) return null
          val contentType = conn.contentType?.substringBefore(';')?.trim()?.lowercase()
          val out = ByteArrayOutputStream()
          conn.inputStream.use { input ->
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
              val n = input.read(buf)
              if (n == -1) break
              total += n
              if (total > maxBytes) return null
              out.write(buf, 0, n)
            }
          }
          return Pair(out.toByteArray(), contentType)
        } finally {
          try { conn.disconnect() } catch (_: Throwable) {}
        }
      }
    } catch (_: Throwable) {
      return null
    }
    return null
  }

  private fun extensionForMime(mime: String): String =
    when {
      mime.contains("webp") -> "webp"
      mime.contains("gif") -> "gif"
      mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
      else -> "png"
    }

  private fun sha256Short(input: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
    return digest.take(12).joinToString("") { "%02x".format(it) }
  }

  private fun downloadMediaToContentUri(
    ctx: Context,
    serverUrl: String,
    authToken: String,
    mediaUrl: String,
    hintMimeType: String?,
  ): Pair<Uri, String>? {
    val res = downloadBytes(serverUrl, authToken, mediaUrl, MAX_MEDIA_BYTES) ?: return null
    val bytes = res.first
    if (bytes.isEmpty()) return null
    val mime = res.second?.takeIf { it.startsWith("image/") }
      ?: hintMimeType?.takeIf { it.startsWith("image/") }
      ?: "image/png"
    val ext = extensionForMime(mime)
    return try {
      val dir = File(ctx.cacheDir, "notif_media").apply { mkdirs() }
      val file = File(dir, "\${sha256Short(mediaUrl)}.$ext")
      if (!file.exists() || file.length() == 0L) {
        FileOutputStream(file).use { it.write(bytes) }
      }
      pruneCacheDir(dir)
      val uri = FileProvider.getUriForFile(ctx, "\${ctx.packageName}.lsmnotif.fileprovider", file)
      try {
        ctx.grantUriPermission("com.android.systemui", uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      } catch (_: Throwable) {}
      Pair(uri, mime)
    } catch (_: Throwable) {
      null
    }
  }

  private fun pruneCacheDir(dir: File) {
    val files = dir.listFiles() ?: return
    if (files.size <= MAX_CACHE_FILES) return
    files.sortedBy { it.lastModified() }.take(files.size - MAX_CACHE_FILES).forEach {
      try { it.delete() } catch (_: Throwable) {}
    }
  }

  private fun loadAvatarBitmap(serverUrl: String, authToken: String, avatarUrl: String): Bitmap? {
    avatarCache[avatarUrl]?.let { return it }
    val res = downloadBytes(serverUrl, authToken, avatarUrl, MAX_AVATAR_BYTES) ?: return null
    val decoded = BitmapFactory.decodeByteArray(res.first, 0, res.first.size) ?: return null
    val circular = toCircularBitmap(decoded, 96)
    if (decoded != circular) decoded.recycle()
    if (avatarCache.size >= MAX_AVATAR_CACHE) {
      val firstKey = avatarCache.keys.firstOrNull()
      if (firstKey != null) avatarCache.remove(firstKey)
    }
    avatarCache[avatarUrl] = circular
    return circular
  }

  private fun toCircularBitmap(src: Bitmap, sizePx: Int): Bitmap {
    val scaled = Bitmap.createScaledBitmap(src, sizePx, sizePx, true)
    val output = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(output)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val rect = Rect(0, 0, sizePx, sizePx)
    canvas.drawARGB(0, 0, 0, 0)
    canvas.drawCircle(sizePx / 2f, sizePx / 2f, sizePx / 2f, paint)
    paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
    canvas.drawBitmap(scaled, rect, rect, paint)
    if (scaled != src) scaled.recycle()
    return output
  }
}
`;
}

function buildLsmMessageActionReceiverKt(packageName) {
  return `package ${packageName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class LsmMessageActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_REPLY = "${packageName}.action.REPLY_MESSAGE"
    const val ACTION_MARK_READ = "${packageName}.action.MARK_READ"
    const val EXTRA_CONVERSATION_ID = "conversationId"
  }

  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val convId = intent.getStringExtra(EXTRA_CONVERSATION_ID)?.trim() ?: ""
    if (convId.isBlank()) return

    val prefs = context.getSharedPreferences(LsmRealtimeService.PREFS_NAME, Context.MODE_PRIVATE)
    val serverUrl = prefs.getString(LsmRealtimeService.KEY_SERVER_URL, "")?.trim()?.trimEnd('/') ?: ""
    val authToken = prefs.getString(LsmRealtimeService.KEY_AUTH_TOKEN, "")?.trim() ?: ""

    val smallIconRes = context.resources.getIdentifier("ic_lsm_notification", "drawable", context.packageName)
      .takeIf { it != 0 } ?: (context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.stat_notify_chat)

    if (action == ACTION_MARK_READ) {
      LsmMessagingHelper.clearConversation(context, convId)
      if (serverUrl.isBlank() || authToken.isBlank()) return
      val pendingResult = goAsync()
      Thread({
        postJson("$serverUrl/api/v1/conversations/\${URLEncoder.encode(convId, "UTF-8")}/read", authToken, "{}")
        pendingResult.finish()
      }, "LsmMarkRead").start()
      return
    }

    if (action == ACTION_REPLY) {
      val replyText = RemoteInput.getResultsFromIntent(intent)
        ?.getCharSequence(LsmMessagingHelper.KEY_TEXT_REPLY)
        ?.toString()
        ?.trim() ?: ""
      if (replyText.isBlank()) {
        LsmMessagingHelper.appendOwnReplyAndRefresh(context, serverUrl, authToken, convId, null, smallIconRes)
        return
      }
      if (serverUrl.isBlank() || authToken.isBlank()) {
        LsmMessagingHelper.clearConversation(context, convId)
        return
      }
      val pendingResult = goAsync()
      Thread({
        val bodyJson = JSONObject()
          .put("type", "text")
          .put("content", replyText)
          .toString()
        val ok = postJson(
          "$serverUrl/api/v1/conversations/\${URLEncoder.encode(convId, "UTF-8")}/messages",
          authToken,
          bodyJson,
        )
        LsmMessagingHelper.appendOwnReplyAndRefresh(
          ctx = context,
          serverUrl = serverUrl,
          authToken = authToken,
          conversationId = convId,
          replyText = if (ok) replyText else null,
          smallIconRes = smallIconRes,
        )
        pendingResult.finish()
      }, "LsmDirectReply").start()
    }
  }

  private fun postJson(urlStr: String, authToken: String, jsonBody: String): Boolean {
    var conn: HttpURLConnection? = null
    return try {
      conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 8000
        readTimeout = 10000
        doOutput = true
        setRequestProperty("Authorization", "Bearer $authToken")
        setRequestProperty("Content-Type", "application/json; charset=utf-8")
      }
      conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
      conn.responseCode in 200..299
    } catch (_: Throwable) {
      false
    } finally {
      try { conn?.disconnect() } catch (_: Throwable) {}
    }
  }
}
`;
}

module.exports = {
  buildNotifFilePathsXml,
  buildLsmMessagingHelperKt,
  buildLsmMessageActionReceiverKt,
};
