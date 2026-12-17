function buildLsmTelecomConnectionServiceKt(packageName) {
  return `package ${packageName}

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.util.Log
import androidx.annotation.RequiresApi

/**
 * Self-managed Android Telecom ConnectionService.
 * Registers an active LSM.Comms conference with Android Telecom so incoming cellular/VoIP
 * calls see our call, show the native "Answer & switch / Hold current call" prompt, and
 * notify us via onHold() / onUnhold() instead of silently killing our audio pipeline.
 */
@RequiresApi(Build.VERSION_CODES.O)
class LsmTelecomConnectionService : ConnectionService() {

  companion object {
    private const val TAG = "LsmTelecom"
    const val ACCOUNT_ID = "lsm_comms_voip_account"
    const val EXTRA_CALL_ID = "lsm_call_id"
    const val EXTRA_CALL_TITLE = "lsm_call_title"

    @Volatile
    var activeConnection: LsmTelecomConnection? = null

    @Volatile
    var onHoldStateChanged: ((held: Boolean, reason: String) -> Unit)? = null

    @Volatile
    var onSystemDisconnectRequested: (() -> Unit)? = null

    fun buildAccountHandle(ctx: Context): PhoneAccountHandle =
      PhoneAccountHandle(
        ComponentName(ctx, LsmTelecomConnectionService::class.java),
        ACCOUNT_ID,
      )

    fun ensurePhoneAccountRegistered(ctx: Context): PhoneAccountHandle? {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
      return try {
        val tm = ctx.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager ?: return null
        val handle = buildAccountHandle(ctx)
        val account = PhoneAccount.builder(handle, "LSM.Comms")
          .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
          .addSupportedUriScheme(PhoneAccount.SCHEME_SIP)
          .build()
        tm.registerPhoneAccount(account)
        handle
      } catch (e: Throwable) {
        Log.w(TAG, "ensurePhoneAccountRegistered unavailable: \${e.message}")
        null
      }
    }
  }

  override fun onCreateOutgoingConnection(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?,
  ): Connection {
    val extras = request?.extras
    val callId = extras?.getString(EXTRA_CALL_ID) ?: "meeting"
    val title = extras?.getString(EXTRA_CALL_TITLE)?.takeIf { it.isNotBlank() } ?: "Конференция LSM.Comms"
    val conn = createManagedConnection(callId, title)
    conn.setActive()
    return conn
  }

  override fun onCreateOutgoingConnectionFailed(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?,
  ) {
    Log.w(TAG, "onCreateOutgoingConnectionFailed — falling back to AudioFocus-only session")
  }

  override fun onCreateIncomingConnection(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?,
  ): Connection {
    val extras = request?.extras
    val callId = extras?.getString(EXTRA_CALL_ID) ?: "meeting"
    val title = extras?.getString(EXTRA_CALL_TITLE)?.takeIf { it.isNotBlank() } ?: "Конференция LSM.Comms"
    val conn = createManagedConnection(callId, title)
    conn.setActive()
    return conn
  }

  private fun createManagedConnection(callId: String, title: String): LsmTelecomConnection {
    activeConnection?.let { prev ->
      try {
        prev.setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
        prev.destroy()
      } catch (_: Throwable) {
        // Ignore stale connection teardown error
      }
    }
    val conn = LsmTelecomConnection(callId, title).apply {
      connectionProperties = Connection.PROPERTY_SELF_MANAGED
      connectionCapabilities = Connection.CAPABILITY_HOLD or Connection.CAPABILITY_SUPPORT_HOLD
      setAudioModeIsVoip(true)
      setCallerDisplayName(title, TelecomManager.PRESENTATION_ALLOWED)
      setAddress(Uri.fromParts(PhoneAccount.SCHEME_SIP, callId, null), TelecomManager.PRESENTATION_ALLOWED)
    }
    activeConnection = conn
    return conn
  }
}

@RequiresApi(Build.VERSION_CODES.O)
class LsmTelecomConnection(
  val callId: String,
  val callTitle: String,
) : Connection() {

  companion object {
    private const val TAG = "LsmTelecomConn"
  }

  override fun onShowIncomingCallUi() {
    // Self-managed UI is handled inside LSM.Comms
  }

  override fun onHold() {
    Log.i(TAG, "System requested HOLD for callId=$callId")
    setOnHold()
    LsmTelecomConnectionService.onHoldStateChanged?.invoke(true, "telecom_hold")
  }

  override fun onUnhold() {
    Log.i(TAG, "System requested UNHOLD for callId=$callId")
    setActive()
    LsmTelecomConnectionService.onHoldStateChanged?.invoke(false, "telecom_unhold")
  }

  override fun onAnswer() {
    setActive()
    LsmTelecomConnectionService.onHoldStateChanged?.invoke(false, "telecom_answer")
  }

  override fun onDisconnect() {
    Log.i(TAG, "System requested DISCONNECT for callId=$callId")
    if (LsmTelecomConnectionService.activeConnection === this) {
      LsmTelecomConnectionService.activeConnection = null
    }
    setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
    destroy()
    LsmTelecomConnectionService.onSystemDisconnectRequested?.invoke()
  }

  override fun onAbort() {
    if (LsmTelecomConnectionService.activeConnection === this) {
      LsmTelecomConnectionService.activeConnection = null
    }
    setDisconnected(DisconnectCause(DisconnectCause.CANCELED))
    destroy()
  }

  fun releaseLocally() {
    if (LsmTelecomConnectionService.activeConnection === this) {
      LsmTelecomConnectionService.activeConnection = null
    }
    try {
      setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
      destroy()
    } catch (_: Throwable) {
      // Ignore already destroyed connection
    }
  }
}
`;
}

function buildLsmTelecomModuleKt(packageName) {
  return `package ${packageName}

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.telecom.PhoneAccount
import android.telecom.TelecomManager
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class LsmTelecomModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val TAG = "LsmTelecomModule"
    private const val EVENT_TELECOM = "lsmTelecomEvent"
  }

  private val mainHandler = Handler(Looper.getMainLooper())

  override fun getName(): String = "LsmTelecom"

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for React Native NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for React Native NativeEventEmitter
  }

  private fun emitEvent(state: String, reason: String) {
    mainHandler.post {
      try {
        if (!reactApplicationContext.hasActiveReactInstance()) return@post
        val map = Arguments.createMap().apply {
          putString("state", state)
          putString("reason", reason)
        }
        reactApplicationContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(EVENT_TELECOM, map)
      } catch (_: Throwable) {
        // Ignore when JS bridge is detached
      }
    }
  }

  @ReactMethod
  fun startTelecomCall(callId: String?, title: String?, promise: Promise) {
    mainHandler.post {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        promise.resolve(false)
        return@post
      }
      try {
        val ctx = reactApplicationContext
        val hasPerm = ContextCompat.checkSelfPermission(
          ctx,
          Manifest.permission.MANAGE_OWN_CALLS,
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasPerm) {
          promise.resolve(false)
          return@post
        }
        val handle = LsmTelecomConnectionService.ensurePhoneAccountRegistered(ctx)
        if (handle == null) {
          promise.resolve(false)
          return@post
        }
        LsmTelecomConnectionService.onHoldStateChanged = { held, reason ->
          emitEvent(if (held) "interrupted" else "resumed", reason)
        }
        LsmTelecomConnectionService.onSystemDisconnectRequested = {
          // Do not kick the user out of the conference automatically — hold instead so user can resume.
          emitEvent("interrupted", "telecom_hold")
        }
        val tm = ctx.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
        if (tm == null) {
          promise.resolve(false)
          return@post
        }
        val safeCallId = callId?.takeIf { it.isNotBlank() } ?: "meeting"
        val safeTitle = title?.takeIf { it.isNotBlank() } ?: "Конференция LSM.Comms"
        val callExtras = Bundle().apply {
          putString(LsmTelecomConnectionService.EXTRA_CALL_ID, safeCallId)
          putString(LsmTelecomConnectionService.EXTRA_CALL_TITLE, safeTitle)
        }
        val extras = Bundle().apply {
          putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
          putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, callExtras)
        }
        val uri = Uri.fromParts(PhoneAccount.SCHEME_SIP, safeCallId, null)
        tm.placeCall(uri, extras)
        Log.i(TAG, "startTelecomCall registered callId=$safeCallId")
        promise.resolve(true)
      } catch (e: Throwable) {
        Log.w(TAG, "startTelecomCall fallback (Telecom rejected): \${e.message}")
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun setTelecomHold(held: Boolean, promise: Promise) {
    mainHandler.post {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        promise.resolve(false)
        return@post
      }
      try {
        val conn = LsmTelecomConnectionService.activeConnection
        if (conn == null) {
          promise.resolve(false)
          return@post
        }
        if (held) conn.setOnHold() else conn.setActive()
        promise.resolve(true)
      } catch (e: Throwable) {
        Log.w(TAG, "setTelecomHold ignored: \${e.message}")
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun stopTelecomCall(promise: Promise) {
    mainHandler.post {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        promise.resolve(true)
        return@post
      }
      try {
        LsmTelecomConnectionService.onHoldStateChanged = null
        LsmTelecomConnectionService.onSystemDisconnectRequested = null
        LsmTelecomConnectionService.activeConnection?.releaseLocally()
      } catch (_: Throwable) {
        // Ignore teardown errors
      }
      promise.resolve(true)
    }
  }

  override fun invalidate() {
    mainHandler.post {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        LsmTelecomConnectionService.onHoldStateChanged = null
        LsmTelecomConnectionService.onSystemDisconnectRequested = null
        LsmTelecomConnectionService.activeConnection?.releaseLocally()
      }
    }
    super.invalidate()
  }
}
`;
}

function buildLsmTelecomPackageKt(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LsmTelecomPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(LsmTelecomModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

module.exports = {
  buildLsmTelecomConnectionServiceKt,
  buildLsmTelecomModuleKt,
  buildLsmTelecomPackageKt,
};
