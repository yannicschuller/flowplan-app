package app.flowplan.push

import android.content.Context
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.delegates.FirebaseMessagingDelegate
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/**
 * UnifiedPush (flowplan#955): for phones without Google services the distributor (ntfy,
 * NextPush …) delivers the relay's messages here instead of FCM (relay PROTOCOL.md §6.12). The
 * body is the same JSON an FCM data message carries – `fp` end-to-end encrypted, `type`,
 * `category`, `collapseId`, `badge` – so it takes the same way: rings to the call service, every
 * other message decrypted and handed to expo-notifications (FirebaseMessagingDelegate, the logic
 * behind its FCM service), with the same channels, buttons and taps.
 *
 * The endpoint the distributor hands out is kept in the app's preferences and told to
 * JavaScript (src/native/push.ts registers it with the relay as platform "unifiedpush").
 */
class UnifiedPushService : PushService() {
  override fun onMessage(message: PushMessage, instance: String) {
    val json = try {
      JSONObject(String(message.content, Charsets.UTF_8))
    } catch (e: Exception) {
      return
    }
    val data = HashMap<String, String>()
    for (key in listOf("fp", "type", "category", "collapseId", "badge")) {
      (json.opt(key) as? String)?.let { data[key] = it }
    }
    val payload = data["fp"] ?: return
    val context = applicationContext
    if (PushRings.handle(context, data["type"], payload)) return
    val original = RemoteMessage.Builder("${context.packageName}@unifiedpush").setData(data).build()
    // The widgets' push (flowplan#1147), as with FCM.
    if (WidgetPush.isWidgets(context, original, payload)) {
      WidgetPush.refresh(context)
      return
    }
    val shown = PushContent.notification(context, original, payload) ?: return
    FirebaseMessagingDelegate(context).onMessageReceived(shown)
  }

  override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
    UnifiedPushState.setEndpoint(applicationContext, endpoint.url)
  }

  override fun onRegistrationFailed(reason: FailedReason, instance: String) {
    UnifiedPushState.setEndpoint(applicationContext, null, failed = true)
  }

  override fun onUnregistered(instance: String) {
    UnifiedPushState.setEndpoint(applicationContext, null)
  }
}

/** The endpoint, kept across starts, and whoever listens in JavaScript. */
internal object UnifiedPushState {
  private const val PREFS = "flowplan.unifiedpush"
  private const val ENDPOINT = "endpoint"
  @Volatile var listener: ((String?, Boolean) -> Unit)? = null

  fun endpoint(context: Context): String? =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(ENDPOINT, null)

  fun setEndpoint(context: Context, value: String?, failed: Boolean = false) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
      if (value == null) remove(ENDPOINT) else putString(ENDPOINT, value)
    }.apply()
    listener?.invoke(value, failed)
  }
}
