package app.flowplan.push

import android.content.Context
import android.content.Intent
import org.json.JSONObject

/**
 * A ring of an incoming call (flowplan#955): a relay message with `type: "call"` (FCM, or the body
 * of a UnifiedPush message, relay PROTOCOL.md §6.12). Decrypted and checked like every message, then
 * handed to the call service of modules/flowplan-calls as a broadcast to this app only
 * (app.flowplan.calls.RING) – that one shows the self-managed call with the full-screen
 * notification. A ring that does not decrypt or check out rings nothing. Its end (`type:
 * "call_end"`, §6.13) goes the same way as app.flowplan.calls.RING_END: the phone stops ringing.
 */
internal object PushRings {
  const val ACTION = "app.flowplan.calls.RING"
  // PROTOCOL §6.13: the ring is over elsewhere (`type: "call_end"`).
  const val ACTION_END = "app.flowplan.calls.RING_END"
  private val TICKET = Regex("^fpa_[A-Za-z0-9_-]{40}$")
  private val REASONS = setOf("answered", "declined", "cancelled", "ended")
  private val UUID = Regex("^[0-9a-fA-F-]{36}$")
  private val CONTEXT = Regex("^(page|channel|direct|meeting):[0-9a-fA-F-]{36}$")

  fun isRing(type: String?) = type == "call" || type == "call_end"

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
    if (type == "call_end") {
      val data = message.data ?: return true
      if (data.optString("type") != "call_end") return true
      val call = data.optString("call").takeIf { UUID.matches(it) }?.lowercase() ?: return true
      val reason = data.optString("reason").takeIf { it in REASONS } ?: "ended"
      context.sendBroadcast(Intent(ACTION_END).setPackage(context.packageName).putExtra("call", call).putExtra("reason", reason))
      return true
    }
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
      .putExtra("ticket", data.optString("ticket").takeIf { TICKET.matches(it) })
    context.sendBroadcast(intent)
    return true
  }
}
