package app.flowplan.push

import org.json.JSONObject

/**
 * Which notifications Android stacks together (flowplan#1467): the messages of one chat
 * conversation, or the notifications of one workspace – the same rules as src/notification-group.ts.
 * expo-notifications reads the group from the message's "threadIdentifier", calls setGroup and
 * posts the group's summary itself.
 */
internal object PushGroup {
  // src/notification-group.ts GROUP_HINT and CHAT_PATH.
  private val HINT = Regex("^[A-Za-z0-9_.:-]{1,64}$")
  private val CHAT = Regex("^/#chat/([A-Za-z0-9_-]{1,64})(?:[/?]|$)")

  /** The instance's hint (data.group), else a chat link's conversation; null: no group of ours. */
  fun of(origin: String, path: String?, data: JSONObject?): String? {
    if (origin.isEmpty()) return null
    val hint = data?.opt("group") as? String
    if (hint != null && HINT.matches(hint)) return "$origin|$hint"
    val chat = path?.let { CHAT.find(it)?.groupValues?.get(1) } ?: return null
    return "$origin|chat:$chat"
  }
}
