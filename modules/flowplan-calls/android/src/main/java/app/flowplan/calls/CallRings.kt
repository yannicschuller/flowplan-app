package app.flowplan.calls

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/**
 * Incoming calls on Android (flowplan#955). A ring arrives from the push services of
 * modules/flowplan-push (FCM or UnifiedPush, already decrypted and checked) as the broadcast
 * app.flowplan.calls.RING. It becomes a self-managed call of Android's telecom framework
 * (CallConnectionService): the system then knows a call rings (other calls, the car, Bluetooth
 * headsets), and asks the app to show its call notification (CallNotifications) – full screen
 * over the lock screen where Android lets the app (Android 14+: "Full-screen notifications" may
 * need the person's OK for an APK from outside the Play Store). Without the telecom framework the
 * notification is shown directly.
 *
 * Answering, declining and hanging up go to JavaScript (FlowplanCallsModule's events); what
 * happens before JavaScript runs (the app started by the ring) waits in `pending`.
 */
object CallRings {
  private const val ACCOUNT_ID = "flowplan"
  // The server's ring lives 60 s; the phone rings at most 45 s (src/calls/ring.ts RING_SHOW_MS).
  private const val RING_MS = 45_000L

  // ticket: the ring's one-time answer ticket (flowplan#955), handed to JavaScript only.
  data class Ring(val key: String, val call: String?, val context: String?, val by: String, val origin: String?, val notificationId: String?, val url: String?, val sentAt: Long, val ticket: String? = null) {
    fun toMap(): Map<String, Any?> = mapOf(
      "key" to key, "call" to call, "context" to context, "by" to by, "origin" to origin,
      "notificationId" to notificationId, "url" to url, "sentAt" to sentAt.toDouble(), "type" to "call", "ticket" to ticket,
    )
  }

  @Volatile var listener: ((String, Map<String, Any?>) -> Unit)? = null
  private val rings = LinkedHashMap<String, Ring>()
  // Answered here, with the ring: JavaScript joins with it, also when it starts only now.
  private val answered = LinkedHashMap<String, Ring?>()
  private val seen = LinkedHashMap<String, Long>()
  private val main = Handler(Looper.getMainLooper())
  private val connections = HashMap<String, CallConnectionService.FlowplanConnection>()
  // The calls the telecom framework was told of; true: it runs. Their connections come a moment
  // later – a call that is over by then gets none.
  private val calls = HashMap<String, Boolean>()

  fun ring(key: String): Ring? = synchronized(this) { rings[key] }

  /** Whether the call runs (answered or connected), not only rings. */
  fun runs(key: String): Boolean = synchronized(this) { calls[key] == true }

  /** The system made the call's connection. False: the call is over already. */
  internal fun connect(connection: CallConnectionService.FlowplanConnection): Boolean = synchronized(this) {
    val told = calls.containsKey(connection.key)
    if (told) connections[connection.key] = connection
    told
  }

  private fun running(key: String) {
    val connection = synchronized(this) {
      if (calls.containsKey(key)) calls[key] = true
      connections[key]
    }
    connection?.answered()
  }

  /** The call is over: its connection to end, if the system has made it. */
  private fun over(key: String) = synchronized(this) {
    calls.remove(key)
    connections.remove(key)
  }

  private fun emit(event: String, body: Map<String, Any?>) {
    main.post { listener?.invoke(event, body) }
  }

  fun account(context: Context): PhoneAccountHandle =
    PhoneAccountHandle(ComponentName(context, CallConnectionService::class.java), ACCOUNT_ID)

  private fun telecom(context: Context): TelecomManager? {
    val manager = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager ?: return null
    return try {
      val account = PhoneAccount.builder(account(context), context.getString(R.string.flowplan_calls_app))
        .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED or PhoneAccount.CAPABILITY_VIDEO_CALLING)
        .build()
      manager.registerPhoneAccount(account)
      manager
    } catch (e: Throwable) {
      null
    }
  }

  /** A ring from the push service. */
  fun incoming(context: Context, intent: Intent) {
    val call = intent.getStringExtra("call")
    val url = intent.getStringExtra("url")
    val conversation = url?.substringAfter("#chat/", "")?.takeIf { it.length == 36 }
    val key = call ?: conversation?.let { "conversation:$it" } ?: return
    val now = System.currentTimeMillis()
    synchronized(this) {
      seen.entries.removeAll { now - it.value > 180_000 }
      if (seen.containsKey(key)) return
      seen[key] = now
    }
    val ring = Ring(
      key = key,
      call = call,
      context = intent.getStringExtra("context"),
      by = intent.getStringExtra("by") ?: "Flowplan",
      origin = intent.getStringExtra("origin"),
      notificationId = intent.getStringExtra("notificationId"),
      url = url,
      sentAt = intent.getLongExtra("sentAt", now / 1000),
      ticket = intent.getStringExtra("ticket"),
    )
    synchronized(this) {
      rings[key] = ring
      calls[key] = false
    }
    emit("onRing", ring.toMap())
    val manager = telecom(context)
    val placed = manager != null && try {
      val extras = Bundle().apply {
        putString("key", key)
        putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, Uri.fromParts("flowplan", key, null))
      }
      if (manager.isIncomingCallPermitted(account(context))) {
        manager.addNewIncomingCall(account(context), extras)
        true
      } else false
    } catch (e: Throwable) {
      false
    }
    // Without the telecom framework (or busy with a phone call): the notification alone.
    if (!placed) CallNotifications.showIncoming(context, ring)
    main.postDelayed({ timeout(context, key) }, RING_MS)
  }

  private fun timeout(context: Context, key: String) {
    synchronized(this) {
      // Answered: the call's own end counts – unless the app never started to take it (a headset's
      // button while it was closed): then nobody is in a call.
      if (rings.remove(key) == null && (listener != null || !answered.containsKey(key))) return
      answered.remove(key)
    }
    over(key)?.missed()
    CallNotifications.cancelIncoming(context, key)
    emit("onEnd", mapOf("key" to key, "reason" to "missed"))
  }

  fun answer(context: Context, key: String) {
    // Without the ring (the app's process was restarted in between) the key alone: JavaScript
    // asks the instance which call runs there.
    val ring = synchronized(this) { rings.remove(key) }
    synchronized(this) { if (key !in answered) answered[key] = ring }
    running(key)
    CallNotifications.cancelIncoming(context, key)
    emit("onAnswer", (ring?.toMap() ?: emptyMap()) + mapOf("key" to key))
  }

  fun decline(context: Context, key: String) {
    synchronized(this) { rings.remove(key) }
    over(key)?.declined()
    CallNotifications.cancelIncoming(context, key)
    emit("onDecline", mapOf("key" to key))
  }

  /** Hung up from the system (a headset button, the ongoing notification, the car). */
  fun hangUp(context: Context, key: String) {
    over(key)?.ended()
    emit("onEnd", mapOf("key" to key, "reason" to "local"))
  }

  /** JavaScript joined from the app: the system learns of an outgoing self-managed call. */
  fun outgoing(context: Context, key: String, title: String) {
    val manager = telecom(context) ?: return
    try {
      val extras = Bundle().apply {
        putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, account(context))
        putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, Bundle().apply { putString("key", key); putString("title", title) })
      }
      if (!manager.isOutgoingCallPermitted(account(context))) return
      synchronized(this) { calls[key] = false }
      manager.placeCall(Uri.fromParts("flowplan", key, null), extras)
    } catch (e: Throwable) {
    }
  }

  /**
   * The call runs: one joined from the app, or a ring answered on the app's own ring screen – which
   * then rings no longer, and is not missed when its 45 s are over.
   */
  fun connected(context: Context, key: String) {
    synchronized(this) { rings.remove(key)?.let { if (key !in answered) answered[key] = it } }
    running(key)
    CallNotifications.cancelIncoming(context, key)
  }

  /** The call ended in the app or on the server. */
  fun ended(context: Context, key: String, reason: String) {
    synchronized(this) {
      rings.remove(key)
      answered.remove(key)
    }
    val connection = over(key)
    when (reason) {
      "unanswered" -> connection?.missed()
      "declined" -> connection?.declined()
      else -> connection?.ended()
    }
    CallNotifications.cancelIncoming(context, key)
  }

  /**
   * The ring is over elsewhere (relay PROTOCOL §6.13 `call_end`, from modules/flowplan-push):
   * answered on another device, declined, the caller hung up, the call ended. Only a ring still
   * ringing here stops – a call this phone answered goes on.
   */
  fun remoteEnded(context: Context, intent: Intent) {
    val key = intent.getStringExtra("call") ?: return
    val reason = intent.getStringExtra("reason") ?: "ended"
    synchronized(this) {
      if (key in answered || calls[key] == true) return
      // Not rung yet (the end overtook the ring): it is not shown when it comes.
      seen[key] = System.currentTimeMillis()
    }
    val ring = synchronized(this) { rings.remove(key) }
    val connection = over(key)
    if (ring == null && connection == null) return
    when (reason) {
      "declined" -> connection?.declined()
      "cancelled", "ended" -> connection?.missed()
      else -> connection?.ended()
    }
    CallNotifications.cancelIncoming(context, key)
    emit("onRingEnded", mapOf("key" to key, "reason" to reason))
  }

  fun takePending(): Map<String, Any?> = synchronized(this) {
    val out = mapOf("rings" to (rings.values + answered.values.filterNotNull()).map { it.toMap() }, "answers" to ArrayList(answered.keys))
    answered.clear()
    out
  }
}

/** The push services' rings and their ends (modules/flowplan-push PushRings). */
class CallRingReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      "app.flowplan.calls.RING" -> CallRings.incoming(context.applicationContext, intent)
      "app.flowplan.calls.RING_END" -> CallRings.remoteEnded(context.applicationContext, intent)
    }
  }
}

/** Decline (the ring) and hang up (the ongoing notification). */
class CallActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val key = intent.getStringExtra("key") ?: return
    when (intent.action) {
      CallNotifications.ACTION_DECLINE -> CallRings.decline(context.applicationContext, key)
      CallNotifications.ACTION_HANG_UP -> CallRings.hangUp(context.applicationContext, key)
    }
  }
}
