package app.flowplan.push

import android.content.Context
import android.content.Intent
import org.json.JSONObject

/**
 * A ring of an incoming call (flowplan#955): a relay message with `type: "call"` (FCM, or the body
 * of a UnifiedPush message, relay PROTOCOL.md §6.12). Decrypted and checked like every message, then
 * handed to the call service of modules/flowplan-calls as a broadcast to this app only
 * (app.flowplan.calls.RING) – that one shows the self-managed call with the full-screen
 * notification. A ring that does not decrypt or check out rings nothing.
 */
internal object PushRings {
  const val ACTION = "app.flowplan.calls.RING"
  private val UUID = Regex("^[0-9a-fA-F-]{36}$")
  private val CONTEXT = Regex("^(page|channel|direct|meeting):[0-9a-fA-F-]{36}$")

  fun isRing(type: String?) = type == "call"

  /** true when the message was a ring (shown or not). */
  fun handle(context: Context, type: String?, payload: String?): Boolean {
    if (!isRing(type)) return false
    if (payload == null) return true
    val opened = try {
      PushKeys.open(context, payload)
    } catch (e: Exception) {
      null
    } ?: return true
    val nowSeconds = System.currentTimeMillis() / 1000
    val message = PushContent.parse(opened.plaintext, opened.origin, nowSeconds)
    val sentAt = try {
      JSONObject(String(opened.plaintext, Charsets.UTF_8)).optLong("sentAt", nowSeconds)
    } catch (e: Exception) {
      nowSeconds
    }
    opened.plaintext.fill(0)
    if (message == null) return true
    // A repeated message of the relay rings once.
    if (PushKeys.shownBefore(context, opened.origin, message.id)) return true
    // Older than a minute: the call is over or answered (the server's TTL is 60 s).
    if (nowSeconds - sentAt > 60) return true
    val data = message.data ?: JSONObject()
    val call = data.optString("call").takeIf { UUID.matches(it) }
    val ringContext = data.optString("context").takeIf { CONTEXT.matches(it) }
    val by = PushContent.clean(data.optString("by"), 100).ifEmpty { message.title }
    val intent = Intent(ACTION).setPackage(context.packageName)
      .putExtra("call", call)
      .putExtra("context", ringContext)
      .putExtra("by", by)
      .putExtra("title", message.title)
      .putExtra("body", message.body)
      .putExtra("url", message.path)
      .putExtra("origin", opened.origin)
      .putExtra("notificationId", message.id)
      .putExtra("sentAt", sentAt)
    context.sendBroadcast(intent)
    return true
  }
}
