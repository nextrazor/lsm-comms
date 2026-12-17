function buildLsmAudioRouteModuleKt(packageName) {
  return `package ${packageName}

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

private data class RouteEntry(
  val id: String,
  val kind: String,
  val label: String,
  val deviceInfo: AudioDeviceInfo?,
)

class LsmAudioRouteModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val TAG = "LsmAudioRoute"
    private const val EVENT_ROUTE_CHANGED = "lsmAudioRouteChanged"
    private const val EVENT_INTERRUPTION = "lsmAudioInterruption"
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val audioManager: AudioManager
    get() = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private var sessionActive = false
  private var preferredFallback = "auto"
  private var manualDeviceId: String? = null
  private var legacySelectedKind: String? = null
  private var savedAudioMode = AudioManager.MODE_NORMAL
  private var savedSpeakerphone = false
  private var savedMicMute = false
  private var audioFocusRequest: AudioFocusRequest? = null
  private var toneGenerator: ToneGenerator? = null
  private var toneReleaseRunnable: Runnable? = null

  private var deviceCallback: AudioDeviceCallback? = null
  private var commListener: Any? = null
  private var modeListener: Any? = null
  private var legacyReceiver: BroadcastReceiver? = null
  private var focusInterrupted = false
  private var phoneModeInterrupted = false
  private var focusRecoveryRunnable: Runnable? = null

  private fun emitInterruptionLocked(state: String, reason: String) {
    try {
      if (!reactApplicationContext.hasActiveReactInstance()) return
      val map = Arguments.createMap().apply {
        putString("state", state)
        putString("reason", reason)
      }
      reactApplicationContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT_INTERRUPTION, map)
    } catch (_: Throwable) {
      // Ignore if JS bridge is detached
    }
  }

  private fun schedulePostInterruptionRestoreLocked(reason: String) {
    focusRecoveryRunnable?.let { mainHandler.removeCallbacks(it) }
    val restore = Runnable {
      if (!sessionActive || focusInterrupted || phoneModeInterrupted) return@Runnable
      applyCommunicationModeLocked()
      applyBestRouteLocked(preserveManual = true)
      emitRouteStateLocked()
      emitInterruptionLocked("resumed", reason)
    }
    focusRecoveryRunnable = restore
    mainHandler.postDelayed(restore, 350L)
  }

  private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
    mainHandler.post {
      if (!sessionActive) return@post
      Log.d(TAG, "onAudioFocusChange: $focusChange")
      when (focusChange) {
        AudioManager.AUDIOFOCUS_LOSS,
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
          focusRecoveryRunnable?.let { mainHandler.removeCallbacks(it) }
          focusInterrupted = true
          val mode = audioManager.mode
          val reason = if (mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE) {
            "phone_call"
          } else {
            "audio_focus_loss"
          }
          emitInterruptionLocked("interrupted", reason)
        }
        AudioManager.AUDIOFOCUS_GAIN -> {
          val wasInterrupted = focusInterrupted
          focusInterrupted = false
          applyCommunicationModeLocked()
          applyBestRouteLocked(preserveManual = true)
          emitRouteStateLocked()
          if (wasInterrupted) {
            emitInterruptionLocked("resumed", "audio_focus_gain")
            schedulePostInterruptionRestoreLocked("audio_focus_gain")
          }
        }
      }
    }
  }

  override fun getName(): String = "LsmAudioRoute"

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for React Native NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for React Native NativeEventEmitter
  }

  @ReactMethod
  fun startCallAudioSession(preferredRoute: String?, promise: Promise) {
    mainHandler.post {
      try {
        preferredFallback = normalizePreference(preferredRoute)
        if (!sessionActive) {
          val am = audioManager
          savedAudioMode = am.mode
          @Suppress("DEPRECATION")
          savedSpeakerphone = am.isSpeakerphoneOn
          savedMicMute = am.isMicrophoneMute
          sessionActive = true
          manualDeviceId = null
          legacySelectedKind = null
          registerListenersLocked()
        }
        requestAudioFocusLocked()
        applyCommunicationModeLocked()
        applyBestRouteLocked(preserveManual = true)
        val snap = buildSnapshotLocked()
        emitRouteStateLocked()
        Log.i(TAG, "startCallAudioSession ok pref=$preferredFallback active=\${snap.getString("activeId")} mode=\${audioManager.mode}")
        promise.resolve(snap)
      } catch (e: Throwable) {
        Log.e(TAG, "startCallAudioSession failed", e)
        promise.reject("AUDIO_SESSION_START_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun recoverCallAudioSession(preferredRoute: String?, manualId: String?, promise: Promise) {
    mainHandler.post {
      try {
        if (!preferredRoute.isNullOrBlank()) {
          preferredFallback = normalizePreference(preferredRoute)
        }
        if (!manualId.isNullOrBlank()) {
          manualDeviceId = manualId
        }
        if (!sessionActive) {
          val am = audioManager
          savedAudioMode = am.mode
          @Suppress("DEPRECATION")
          savedSpeakerphone = am.isSpeakerphoneOn
          savedMicMute = am.isMicrophoneMute
          sessionActive = true
          registerListenersLocked()
        }
        requestAudioFocusLocked()
        applyCommunicationModeLocked()
        applyBestRouteLocked(preserveManual = true)
        val snap = buildSnapshotLocked()
        emitRouteStateLocked()
        Log.i(TAG, "recoverCallAudioSession ok active=\${snap.getString("activeId")} mode=\${audioManager.mode}")
        promise.resolve(snap)
      } catch (e: Throwable) {
        Log.e(TAG, "recoverCallAudioSession failed", e)
        promise.reject("AUDIO_SESSION_RECOVER_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun stopCallAudioSession(promise: Promise) {
    mainHandler.post {
      try {
        stopSessionInternalLocked()
        promise.resolve(true)
      } catch (e: Throwable) {
        Log.e(TAG, "stopCallAudioSession failed", e)
        promise.reject("AUDIO_SESSION_STOP_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getAudioRouteState(promise: Promise) {
    mainHandler.post {
      try {
        promise.resolve(buildSnapshotLocked())
      } catch (e: Throwable) {
        Log.e(TAG, "getAudioRouteState failed", e)
        promise.reject("AUDIO_ROUTE_STATE_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun selectAudioDevice(deviceIdOrKind: String, promise: Promise) {
    mainHandler.post {
      try {
        if (!sessionActive) {
          val am = audioManager
          savedAudioMode = am.mode
          @Suppress("DEPRECATION")
          savedSpeakerphone = am.isSpeakerphoneOn
          savedMicMute = am.isMicrophoneMute
          sessionActive = true
          registerListenersLocked()
          requestAudioFocusLocked()
        }
        applyCommunicationModeLocked()
        val entries = enumerateEntriesLocked()
        val target = findEntryByIdOrKind(entries, deviceIdOrKind)
        if (target == null) {
          Log.w(TAG, "selectAudioDevice: target '$deviceIdOrKind' not found among \${entries.map { it.id + ":" + it.kind }}")
          promise.resolve(buildSnapshotLocked())
          return@post
        }
        manualDeviceId = target.id
        val ok = activateEntryLocked(target)
        Log.i(TAG, "selectAudioDevice target=\${target.id} (\${target.kind}/\${target.label}) ok=$ok mode=\${audioManager.mode}")
        val snap = buildSnapshotLocked(if (ok) target else null)
        emitRouteStateLocked(if (ok) target else null)
        promise.resolve(snap)
      } catch (e: Throwable) {
        Log.e(TAG, "selectAudioDevice failed", e)
        promise.reject("AUDIO_SELECT_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun ensureMicUnmuted(promise: Promise) {
    mainHandler.post {
      try {
        val am = audioManager
        if (sessionActive && am.mode != AudioManager.MODE_IN_COMMUNICATION) {
          am.mode = AudioManager.MODE_IN_COMMUNICATION
        }
        if (am.isMicrophoneMute) {
          am.isMicrophoneMute = false
        }
        promise.resolve(buildSnapshotLocked())
      } catch (e: Throwable) {
        Log.e(TAG, "ensureMicUnmuted failed", e)
        promise.reject("MIC_UNMUTE_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun playCallTone(toneType: String) {
    mainHandler.post {
      try {
        val (tone, durationMs) = when (toneType) {
          "mic_unmute" -> Pair(ToneGenerator.TONE_PROP_ACK, 85)
          "mic_mute" -> Pair(ToneGenerator.TONE_PROP_NACK, 85)
          "ringback" -> Pair(ToneGenerator.TONE_SUP_RINGTONE, 420)
          "lobby" -> Pair(ToneGenerator.TONE_PROP_BEEP2, 160)
          "recording" -> Pair(ToneGenerator.TONE_PROP_BEEP, 130)
          "recording_stop" -> Pair(ToneGenerator.TONE_PROP_NACK, 130)
          else -> Pair(ToneGenerator.TONE_PROP_BEEP, 90)
        }
        toneReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
        if (toneGenerator == null) {
          toneGenerator = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 42)
        }
        toneGenerator?.startTone(tone, durationMs)
        val releaseTask = Runnable {
          try {
            toneGenerator?.release()
          } catch (_: Throwable) {
            // Ignore release errors
          } finally {
            toneGenerator = null
            toneReleaseRunnable = null
          }
        }
        toneReleaseRunnable = releaseTask
        mainHandler.postDelayed(releaseTask, durationMs.toLong() + 180L)
      } catch (e: Throwable) {
        Log.w(TAG, "playCallTone ignored: \${e.message}")
      }
    }
  }

  override fun invalidate() {
    mainHandler.post {
      stopSessionInternalLocked()
    }
    super.invalidate()
  }

  private fun normalizePreference(raw: String?): String = when (raw?.lowercase()) {
    "earpiece" -> "earpiece"
    "speaker" -> "speaker"
    else -> "auto"
  }

  private fun hasBluetoothPermission(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    return ContextCompat.checkSelfPermission(
      reactApplicationContext,
      Manifest.permission.BLUETOOTH_CONNECT,
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun hasRecordAudioPermission(): Boolean =
    ContextCompat.checkSelfPermission(
      reactApplicationContext,
      Manifest.permission.RECORD_AUDIO,
    ) == PackageManager.PERMISSION_GRANTED

  private fun requestAudioFocusLocked() {
    val am = audioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (audioFocusRequest == null) {
        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
        audioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(attrs)
          .setOnAudioFocusChangeListener(audioFocusListener, mainHandler)
          .build()
      }
      audioFocusRequest?.let { am.requestAudioFocus(it) }
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(
        audioFocusListener,
        AudioManager.STREAM_VOICE_CALL,
        AudioManager.AUDIOFOCUS_GAIN,
      )
    }
  }

  private fun abandonAudioFocusLocked() {
    val am = audioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      audioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
      audioFocusRequest = null
    } else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(audioFocusListener)
    }
  }

  private fun applyCommunicationModeLocked() {
    val am = audioManager
    if (am.mode != AudioManager.MODE_IN_COMMUNICATION) {
      am.mode = AudioManager.MODE_IN_COMMUNICATION
    }
    if (am.isMicrophoneMute) {
      am.isMicrophoneMute = false
    }
  }

  private fun registerListenersLocked() {
    val am = audioManager
    if (deviceCallback == null) {
      val cb = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
          if (!sessionActive) return
          val addedExternal = addedDevices.any { isExternalHeadsetType(it.type) }
          if (addedExternal) {
            // Auto-switch to newly plugged/connected headset unless user locked another headset
            val currentManual = manualDeviceId
            val currentManualIsHeadset = currentManual != null &&
              enumerateEntriesLocked().any { it.id == currentManual && isExternalKind(it.kind) }
            if (!currentManualIsHeadset) {
              manualDeviceId = null
            }
            applyBestRouteLocked(preserveManual = true)
          }
          emitRouteStateLocked()
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
          if (!sessionActive) return
          val entries = enumerateEntriesLocked()
          if (manualDeviceId != null && entries.none { it.id == manualDeviceId }) {
            manualDeviceId = null
          }
          applyBestRouteLocked(preserveManual = true)
          emitRouteStateLocked()
        }
      }
      deviceCallback = cb
      am.registerAudioDeviceCallback(cb, mainHandler)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commListener == null) {
      val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
        if (!sessionActive) return@OnCommunicationDeviceChangedListener
        Log.d(TAG, "onCommunicationDeviceChanged: \${device?.type} / \${device?.id}")
        emitRouteStateLocked()
      }
      commListener = listener
      am.addOnCommunicationDeviceChangedListener(reactApplicationContext.mainExecutor, listener)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && modeListener == null) {
      val mListener = AudioManager.OnModeChangedListener { mode ->
        mainHandler.post {
          if (!sessionActive) return@post
          val inExternalCall =
            mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE
          if (inExternalCall && !phoneModeInterrupted) {
            focusRecoveryRunnable?.let { mainHandler.removeCallbacks(it) }
            phoneModeInterrupted = true
            emitInterruptionLocked("interrupted", "phone_call")
          } else if (!inExternalCall && phoneModeInterrupted) {
            phoneModeInterrupted = false
            schedulePostInterruptionRestoreLocked("phone_call_ended")
          }
        }
      }
      modeListener = mListener
      am.addOnModeChangedListener(reactApplicationContext.mainExecutor, mListener)
    }

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && legacyReceiver == null) {
      val rx = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          if (!sessionActive) return
          emitRouteStateLocked()
        }
      }
      legacyReceiver = rx
      val filter = IntentFilter().apply {
        addAction(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED)
        addAction(AudioManager.ACTION_HEADSET_PLUG)
      }
      reactApplicationContext.registerReceiver(rx, filter)
    }
  }

  private fun unregisterListenersLocked() {
    val am = audioManager
    deviceCallback?.let {
      try {
        am.unregisterAudioDeviceCallback(it)
      } catch (_: Throwable) {
        // Ignore
      }
      deviceCallback = null
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      (commListener as? AudioManager.OnCommunicationDeviceChangedListener)?.let {
        try {
          am.removeOnCommunicationDeviceChangedListener(it)
        } catch (_: Throwable) {
          // Ignore
        }
      }
      commListener = null
      (modeListener as? AudioManager.OnModeChangedListener)?.let {
        try {
          am.removeOnModeChangedListener(it)
        } catch (_: Throwable) {
          // Ignore
        }
      }
      modeListener = null
    }
    legacyReceiver?.let {
      try {
        reactApplicationContext.unregisterReceiver(it)
      } catch (_: Throwable) {
        // Ignore
      }
      legacyReceiver = null
    }
  }

  private fun stopSessionInternalLocked() {
    focusRecoveryRunnable?.let { mainHandler.removeCallbacks(it) }
    focusRecoveryRunnable = null
    focusInterrupted = false
    phoneModeInterrupted = false
    toneReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
    toneReleaseRunnable = null
    try {
      toneGenerator?.release()
    } catch (_: Throwable) {
      // Ignore
    }
    toneGenerator = null

    if (!sessionActive) return
    sessionActive = false
    manualDeviceId = null
    legacySelectedKind = null
    unregisterListenersLocked()
    val am = audioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        am.clearCommunicationDevice()
      } catch (_: Throwable) {
        // Ignore
      }
    } else {
      @Suppress("DEPRECATION")
      try {
        if (am.isBluetoothScoOn) {
          am.stopBluetoothSco()
          am.isBluetoothScoOn = false
        }
        am.isSpeakerphoneOn = savedSpeakerphone
      } catch (_: Throwable) {
        // Ignore
      }
    }
    try {
      am.isMicrophoneMute = savedMicMute
      am.mode = savedAudioMode
    } catch (_: Throwable) {
      // Ignore
    }
    abandonAudioFocusLocked()
  }

  private fun isExternalHeadsetType(type: Int): Boolean = when (type) {
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_DEVICE -> true
    else -> (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET) ||
      (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID) ||
      (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && type == AudioDeviceInfo.TYPE_BLE_HEADSET)
  }

  private fun isExternalKind(kind: String): Boolean = kind == "bluetooth" || kind == "headset"

  private fun mapDeviceKind(type: Int): String? = when (type) {
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth"
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "headset"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
    else -> when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && type == AudioDeviceInfo.TYPE_BLE_HEADSET -> "bluetooth"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID -> "bluetooth"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET -> "headset"
      type == AudioDeviceInfo.TYPE_USB_DEVICE -> "headset"
      else -> null
    }
  }

  private fun formatDeviceLabel(kind: String, info: AudioDeviceInfo?): String {
    val rawName = info?.productName?.toString()?.trim().orEmpty()
    val model = Build.MODEL?.trim().orEmpty()
    val hasFriendlyName = rawName.isNotEmpty() &&
      !rawName.equals(model, ignoreCase = true) &&
      !rawName.equals("Android", ignoreCase = true)
    return when (kind) {
      "bluetooth" -> if (hasFriendlyName) rawName else "Bluetooth-гарнитура"
      "headset" -> when {
        info != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
          (info.type == AudioDeviceInfo.TYPE_USB_HEADSET || info.type == AudioDeviceInfo.TYPE_USB_DEVICE) ->
          if (hasFriendlyName) "$rawName (USB)" else "USB-гарнитура"
        else -> "Проводная гарнитура"
      }
      "speaker" -> "Громкая связь (динамик)"
      "earpiece" -> "Телефон (ушной динамик)"
      else -> rawName.ifEmpty { kind }
    }
  }

  private fun enumerateEntriesLocked(): List<RouteEntry> {
    val am = audioManager
    val rawDevices: List<AudioDeviceInfo> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      am.availableCommunicationDevices
    } else {
      am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
    }

    val result = mutableListOf<RouteEntry>()
    val seenIds = HashSet<String>()
    val seenKindsForBuiltin = HashSet<String>()
    val seenBtAddresses = HashSet<String>()

    for (dev in rawDevices) {
      val kind = mapDeviceKind(dev.type) ?: continue
      val isBuiltin = kind == "speaker" || kind == "earpiece"
      val entryId = if (isBuiltin) kind else "dev:\${dev.id}:$kind"
      if (isBuiltin) {
        if (!seenKindsForBuiltin.add(kind)) continue
      } else {
        if (kind == "bluetooth" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          val addr = dev.address?.trim().orEmpty()
          if (addr.isNotEmpty() && addr != "00:00:00:00:00:00" && !seenBtAddresses.add(addr.lowercase())) {
            continue
          }
        }
        if (!seenIds.add(entryId)) continue
      }
      result.add(
        RouteEntry(
          id = entryId,
          kind = kind,
          label = formatDeviceLabel(kind, dev),
          deviceInfo = dev,
        ),
      )
    }

    if (result.none { it.kind == "speaker" }) {
      result.add(RouteEntry("speaker", "speaker", formatDeviceLabel("speaker", null), null))
    }
    val hasWired = result.any { it.kind == "headset" }
    val hasTelephony = reactApplicationContext.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)
    val hasEarpieceInHal = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      .any { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
    if (!hasWired && hasTelephony && hasEarpieceInHal && result.none { it.kind == "earpiece" }) {
      result.add(RouteEntry("earpiece", "earpiece", formatDeviceLabel("earpiece", null), null))
    }

    val order = priorityOrderLocked()
    return result.sortedBy { entry ->
      val idx = order.indexOf(entry.kind)
      if (idx >= 0) idx else 99
    }
  }

  private fun priorityOrderLocked(): List<String> = if (preferredFallback == "earpiece") {
    listOf("bluetooth", "headset", "earpiece", "speaker")
  } else {
    listOf("bluetooth", "headset", "speaker", "earpiece")
  }

  private fun findEntryByIdOrKind(entries: List<RouteEntry>, idOrKind: String): RouteEntry? {
    val normalized = idOrKind.trim().lowercase()
    return entries.firstOrNull { it.id.equals(idOrKind, ignoreCase = true) }
      ?: entries.firstOrNull { it.kind.equals(normalized, ignoreCase = true) }
  }

  private fun applyBestRouteLocked(preserveManual: Boolean) {
    val entries = enumerateEntriesLocked()
    if (entries.isEmpty()) return
    val target = if (preserveManual && manualDeviceId != null) {
      findEntryByIdOrKind(entries, manualDeviceId!!)
    } else {
      null
    } ?: run {
      val order = priorityOrderLocked()
      order.firstNotNullOfOrNull { kind -> entries.firstOrNull { it.kind == kind } } ?: entries.first()
    }
    activateEntryLocked(target)
  }

  private fun activateEntryLocked(entry: RouteEntry): Boolean {
    val am = audioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val dev = entry.deviceInfo
      if (dev != null) {
        var applied = try {
          am.setCommunicationDevice(dev)
        } catch (e: Throwable) {
          Log.w(TAG, "setCommunicationDevice(\${dev.type}) threw: \${e.message}")
          false
        }
        if (!applied) {
          try {
            am.clearCommunicationDevice()
            applied = am.setCommunicationDevice(dev)
          } catch (_: Throwable) {
            applied = false
          }
        }
        if (applied) return true
      } else if (entry.kind == "earpiece" || entry.kind == "headset") {
        // On Android 12+ (API 31+), clearing communication device releases speakerphone
        // pin and lets the system route to default earpiece / wired headset.
        try {
          am.clearCommunicationDevice()
          return true
        } catch (e: Throwable) {
          Log.w(TAG, "clearCommunicationDevice threw: \${e.message}")
        }
      }
    }

    // Legacy API 24-30 (or fallback if OEM setCommunicationDevice returned false)
    legacySelectedKind = entry.kind
    @Suppress("DEPRECATION")
    return try {
      when (entry.kind) {
        "bluetooth" -> {
          am.isSpeakerphoneOn = false
          am.startBluetoothSco()
          am.isBluetoothScoOn = true
          true
        }
        "speaker" -> {
          if (am.isBluetoothScoOn) {
            am.stopBluetoothSco()
            am.isBluetoothScoOn = false
          }
          am.isSpeakerphoneOn = true
          true
        }
        else -> {
          if (am.isBluetoothScoOn) {
            am.stopBluetoothSco()
            am.isBluetoothScoOn = false
          }
          am.isSpeakerphoneOn = false
          true
        }
      }
    } catch (e: Throwable) {
      Log.w(TAG, "legacy audio route activation failed: \${e.message}")
      false
    }
  }

  private fun resolveActiveEntryLocked(entries: List<RouteEntry>, optimistic: RouteEntry? = null): RouteEntry? {
    val am = audioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val comm = am.communicationDevice
      if (comm != null) {
        val byDeviceId = entries.firstOrNull { it.deviceInfo?.id == comm.id }
        if (byDeviceId != null) return byDeviceId
        val mappedKind = mapDeviceKind(comm.type)
        if (mappedKind != null) {
          val byKind = entries.firstOrNull { it.kind == mappedKind }
          if (byKind != null) return byKind
        }
      }
      if (optimistic != null && entries.any { it.id == optimistic.id }) {
        return optimistic
      }
    }
    if (optimistic != null && entries.any { it.id == optimistic.id }) {
      return optimistic
    }
    @Suppress("DEPRECATION")
    val inferredKind = when {
      am.isBluetoothScoOn -> "bluetooth"
      am.isSpeakerphoneOn -> "speaker"
      entries.any { it.kind == "headset" } -> "headset"
      legacySelectedKind != null -> legacySelectedKind!!
      else -> "earpiece"
    }
    return entries.firstOrNull { it.kind == inferredKind } ?: entries.firstOrNull()
  }

  private fun buildSnapshotLocked(optimistic: RouteEntry? = null): WritableMap {
    val am = audioManager
    val entries = enumerateEntriesLocked()
    val active = resolveActiveEntryLocked(entries, optimistic)
    val devicesArray = Arguments.createArray()
    for (entry in entries) {
      val item = Arguments.createMap().apply {
        putString("id", entry.id)
        putString("kind", entry.kind)
        putString("label", entry.label)
        putBoolean("isActive", active?.id == entry.id)
      }
      devicesArray.pushMap(item)
    }
    return Arguments.createMap().apply {
      putString("activeId", active?.id ?: "speaker")
      putString("activeKind", active?.kind ?: "speaker")
      putString("activeLabel", active?.label ?: formatDeviceLabel("speaker", null))
      putArray("devices", devicesArray)
      putInt("audioMode", am.mode)
      putBoolean("isMicrophoneMute", am.isMicrophoneMute)
      putBoolean("hasRecordAudioPermission", hasRecordAudioPermission())
      putBoolean("hasBluetoothPermission", hasBluetoothPermission())
      putBoolean("sessionActive", sessionActive)
    }
  }

  private fun emitRouteStateLocked(optimistic: RouteEntry? = null) {
    val ctx = reactApplicationContext
    if (!ctx.hasActiveReactInstance()) return
    try {
      ctx
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT_ROUTE_CHANGED, buildSnapshotLocked(optimistic))
    } catch (_: Throwable) {
      // Ignore if Catalyst instance is tearing down
    }
  }
}
`;
}

function buildLsmAudioRoutePackageKt(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LsmAudioRoutePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(LsmAudioRouteModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

module.exports = {
  buildLsmAudioRouteModuleKt,
  buildLsmAudioRoutePackageKt,
};
