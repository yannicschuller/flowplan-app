package app.flowplan.push

import android.app.Notification
import android.app.PendingIntent
import android.app.Person
import android.content.Context
import android.content.Intent
import android.content.LocusId
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.util.Log
import expo.modules.notifications.notifications.model.NotificationRequest
import org.json.JSONObject

/**
 * Chat messages and chat mentions as conversations (flowplan#1468): what expo-notifications built
 * for a relay message whose decrypted data carries `chat` (the instance's lib/push-conversation.ts)
 * becomes a MessagingStyle notification – the sender as a Person with their initials, a long-lived
 * conversation shortcut (the "Conversations" section, priority conversations) and a bubble with
 * the conversation (ConversationBubbleActivity). Everything else stays as expo-notifications built
 * it: title, channel, buttons (Reply, Mark as read), taps and the data the app reads.
 *
 * - Only from the data decrypted on this device: the picture is drawn here from the name, no
 *   picture is fetched. End-to-end encrypted conversations never carry `chat` (the instance
 *   cannot read them), so they stay plain notifications.
 * - Several profiles stay apart: shortcut, locus and person keys carry the profile whose key
 *   decrypted the message (PushKeys.profileOf, one profile per instance); the shortcut's link
 *   names the profile, so the app switches to it first.
 * - Android 11 (API 30) and newer, where conversations, conversation shortcuts and bubbles exist
 *   together; older versions keep the plain notification. Whatever fails keeps it, too.
 *
 * Grouping (setGroup) stays expo-notifications' (content.group); this only adds the style.
 */
internal object Conversations {
  private val UUID = Regex("^[0-9a-f-]{36}$")
  private val SENDER_ID = Regex("^[A-Za-z0-9_-]{1,64}$")
  private const val NAME = 80
  private const val TEXT = 1000
  // Bubbles: the height Android starts with (it may choose another).
  private const val BUBBLE_HEIGHT_DP = 600

  class Chat(
    val id: String,
    val message: String,
    val title: String?,
    val group: Boolean,
    val sender: String,
    val senderId: String?,
    val text: String?,
  )

  /** The `chat` object of a decrypted message, checked like the rest of it (PushContent). */
  fun parse(value: Any?): Chat? {
    val json = value as? JSONObject ?: return null
    val id = json.opt("id") as? String ?: return null
    val message = json.opt("message") as? String ?: return null
    if (!UUID.matches(id) || !UUID.matches(message)) return null
    val sender = (json.opt("sender") as? String)?.let { PushContent.clean(it, NAME) }?.takeIf { it.isNotEmpty() } ?: return null
    val title = (json.opt("title") as? String)?.let { PushContent.clean(it, NAME) }?.takeIf { it.isNotEmpty() }
    val senderId = (json.opt("senderId") as? String)?.takeIf { SENDER_ID.matches(it) }
    val text = (json.opt("text") as? String)?.let { PushContent.clean(it, TEXT) }?.takeIf { it.isNotEmpty() }
    return Chat(id, message, title, json.optBoolean("group", false), sender, senderId, text)
  }

  /** The notification as a conversation, or `built` unchanged. */
  fun decorate(context: Context, request: NotificationRequest, built: Notification): Notification {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return built
    val body = request.content.body ?: return built
    val chat = parse(body.opt("chat")) ?: return built
    val origin = body.opt("origin") as? String ?: return built
    val profile = PushKeys.profileOf(context, origin) ?: return built
    val path = (body.opt("url") as? String)?.let { PushContent.safePath(it) } ?: "/#chat/${chat.id}/${chat.message}"
    return try {
      conversation(context, built, chat, profile, origin, path)
    } catch (e: Exception) {
      Log.e("FlowplanPush", "Conversation not shown: ${e.javaClass.simpleName}")
      built
    }
  }

  private fun conversation(context: Context, built: Notification, chat: Chat, profile: String, origin: String, path: String): Notification {
    val shortcutId = "chat:$profile:${chat.id}"
    val senderKey = "$profile:" + (chat.senderId ?: "name:${chat.sender}")
    val sender = Person.Builder()
      .setName(chat.sender)
      .setKey(senderKey)
      .setIcon(Icon.createWithAdaptiveBitmap(initials(chat.sender, senderKey)))
      .build()
    val me = Person.Builder().setName(context.getString(R.string.flowplan_push_me)).setKey("$profile:me").build()
    val title = chat.title ?: chat.sender
    val icon = if (chat.group) Icon.createWithAdaptiveBitmap(initials(title, shortcutId)) else sender.icon!!
    publishShortcut(context, shortcutId, title, icon, sender.takeIf { !chat.group }, profile, path)

    val text = chat.text ?: built.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: ""
    val style = Notification.MessagingStyle(me)
      .setGroupConversation(chat.group)
      .addMessage(Notification.MessagingStyle.Message(text, built.`when`, sender))
    if (chat.group) style.setConversationTitle(title)
    val builder = Notification.Builder.recoverBuilder(context, built)
      .setStyle(style)
      .setShortcutId(shortcutId)
      .setLocusId(LocusId(shortcutId))
      .setCategory(Notification.CATEGORY_MESSAGE)
    bubble(context, chat, origin, path, icon)?.let { builder.setBubbleMetadata(it) }
    return builder.build()
  }

  /**
   * The long-lived conversation shortcut Android needs for the Conversations section. Pushed, not
   * set: the launcher's own dynamic shortcuts (androidshell Shortcuts.set) stay; Android keeps a
   * shortcut that a notification uses even when they replace the dynamic ones.
   */
  private fun publishShortcut(context: Context, id: String, title: String, icon: Icon, sender: Person?, profile: String, path: String) {
    val manager = context.getSystemService(ShortcutManager::class.java) ?: return
    val link = "flowplan://open?path=${Uri.encode(path)}&profile=$profile"
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName)
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.component?.let { intent.component = it }
    val info = ShortcutInfo.Builder(context, id)
      .setShortLabel(title.take(25))
      .setLongLabel(title.take(50))
      .setIcon(icon)
      .setIntent(intent)
      .setLongLived(true)
      .setLocusId(LocusId(id))
      .setCategories(setOf(ShortcutInfo.SHORTCUT_CATEGORY_CONVERSATION))
      .apply { sender?.let { setPerson(it) } }
      .build()
    try {
      manager.pushDynamicShortcut(info)
    } catch (e: Exception) {
      // Rate limited or refused: the notification still shows (as a plain one in the list).
      Log.e("FlowplanPush", "Conversation shortcut not published: ${e.javaClass.simpleName}")
    }
  }

  /** The conversation in a bubble (if the person allows bubbles for it): its page on its instance. */
  private fun bubble(context: Context, chat: Chat, origin: String, path: String, icon: Icon): Notification.BubbleMetadata? {
    val intent = Intent(context, ConversationBubbleActivity::class.java)
      .setAction(Intent.ACTION_VIEW)
      // One task per conversation (documentLaunchMode="always"), told apart by its address.
      .setData(Uri.parse("flowplan-bubble://chat/${chat.id}"))
      .putExtra(ConversationBubbleActivity.ORIGIN, origin)
      .putExtra(ConversationBubbleActivity.PATH, path)
    // Bubbles need a mutable PendingIntent (Android 12+).
    val pending = PendingIntent.getActivity(context, chat.id.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
    val density = context.resources.displayMetrics.density
    return Notification.BubbleMetadata.Builder(pending, icon)
      .setDesiredHeight((BUBBLE_HEIGHT_DP * density).toInt())
      .setSuppressNotification(false)
      .setAutoExpandBubble(false)
      .build()
  }

  /** The sender's (or the conversation's) initials on a colour of its own, as an adaptive icon. */
  fun initials(name: String, key: String): Bitmap {
    // Adaptive icons: 108 dp with the visible circle in the middle 72 dp.
    val size = 216
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(COLORS[Math.floorMod(key.hashCode(), COLORS.size)])
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      textAlign = Paint.Align.CENTER
      textSize = size * 0.28f
      isFakeBoldText = true
    }
    val y = size / 2f - (paint.descent() + paint.ascent()) / 2f
    canvas.drawText(letters(name), size / 2f, y, paint)
    return bitmap
  }

  /** Up to two letters: the first of the first and of the last word ("#design" → "D"). */
  fun letters(name: String): String {
    val words = name.split(Regex("[\\s,]+")).map { it.trimStart('#', '@') }.filter { it.isNotEmpty() }
    val first = words.firstOrNull() ?: return "?"
    val picks = if (words.size > 1) listOf(first, words.last()) else listOf(first)
    return picks.joinToString("") { word -> String(Character.toChars(word.codePointAt(0))) }.uppercase()
  }

  // Calm tones that carry white text (WCAG AA for large text).
  private val COLORS = intArrayOf(
    0xFF4146E6.toInt(), 0xFF1F6FEB.toInt(), 0xFF0F7F85.toInt(), 0xFF2F855A.toInt(),
    0xFFA86B12.toInt(), 0xFFC05621.toInt(), 0xFFB83280.toInt(), 0xFF6B46C1.toInt(),
  )
}
