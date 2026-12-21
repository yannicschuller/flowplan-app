package app.flowplan.push

import android.content.Context
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.notifications.model.TextInputNotificationAction
import expo.modules.notifications.notifications.presentation.builders.ExpoNotificationBuilder
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationCategoriesStore
import org.json.JSONArray

/**
 * Watch-friendly notifications (flowplan#1471): Flowplan ships no Wear OS app, so a paired watch
 * shows the phone's notifications, bridged by Wear OS. This makes their buttons work there:
 *
 * - "Done", "Tomorrow", "Mark as read" and "Reject" run in the background (the same broadcast to
 *   expo-notifications and the app's background task as on the phone, src/native/
 *   notification-actions.ts) and say so: `setShowsUserInterface(false)`, so the watch shows its
 *   confirmation instead of "Opened on phone".
 * - "Reply" takes voice, the keyboard, handwriting, the watch's own suggested replies
 *   (`setAllowGeneratedReplies`) and the app's quick replies (RemoteInput choices, in the app's
 *   language, setWearReplies in FlowplanPushModule) – all arrive as the same reply text.
 * - "Approve" still opens the app on the phone: approving needs the fingerprint there
 *   (docs/specs/workflows.md §11.8 in Flowplan), which a watch cannot give.
 * - On the watch a comment's main tap is "Reply" (WearableExtender content action).
 *
 * The hook: FlowplanNotificationsService (expo-notifications' receiver with the app's
 * presentation) builds every notification with [FlowplanNotificationBuilder]. Everything else –
 * channels, categories, taps, the JavaScript handlers – is expo-notifications' as before.
 *
 * [FlowplanNotificationBuilder]: expo-notifications' builder with the category's buttons made for the watch ([WearNotifications]).
 * ExpoNotificationBuilder.build() calls addActionsToBuilder after content and style, for every
 * notification with a category.
 */
class FlowplanNotificationBuilder(
  context: Context,
  notification: Notification,
  private val categories: SharedPreferencesNotificationCategoriesStore,
) : ExpoNotificationBuilder(context, notification, categories) {
  override fun addActionsToBuilder(builder: NotificationCompat.Builder, categoryIdentifier: String) {
    val actions = try {
      categories.getNotificationCategory(categoryIdentifier)?.actions.orEmpty()
    } catch (e: Exception) {
      Log.e("flowplan-push", "Notification category not readable: ${e.javaClass.simpleName}")
      emptyList()
    }
    val built = actions.map { WearNotifications.action(context, notification, it, icon) }
    built.forEach { builder.addAction(it) }
    WearNotifications.extend(builder, categoryIdentifier, built)
  }
}

internal object WearNotifications {
  /** The notification as expo-notifications would build it, with the watch's buttons. */
  suspend fun build(context: Context, notification: Notification, behavior: NotificationBehaviorRecord?): android.app.Notification =
    FlowplanNotificationBuilder(context, notification, SharedPreferencesNotificationCategoriesStore(context)).apply {
      setAllowedBehavior(behavior)
    }.build()

  private const val PREFS = "flowplan.wear"
  private const val REPLIES = "replies"
  // src/notification-buttons.ts BUTTONS / CATEGORIES.
  private const val REPLY = "fp.reply"
  private const val READ = "fp.read"
  private const val COMMENT = "flowplan.comment"

  /** The quick replies in the app's language (setWearReplies); empty: voice and keyboard only. */
  fun setQuickReplies(context: Context, replies: List<String>) {
    val clean = replies.map { PushContent.clean(it, 60) }.filter { it.isNotEmpty() }.distinct().take(6)
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(REPLIES, JSONArray(clean).toString()).apply()
  }

  fun quickReplies(context: Context): Array<CharSequence> = try {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(REPLIES, null)
    val array = JSONArray(raw ?: "[]")
    (0 until array.length()).map { array.optString(it) }.filter { it.isNotEmpty() }.map<String, CharSequence> { it }.toTypedArray()
  } catch (e: Exception) {
    emptyArray()
  }

  /** One button: expo-notifications' PendingIntent (same identifiers, same answer in JavaScript). */
  fun action(context: Context, notification: Notification, action: NotificationAction, icon: Int): NotificationCompat.Action {
    val intent = NotificationsService.createNotificationResponseIntent(context, notification, action)
    val builder = NotificationCompat.Action.Builder(icon, action.title, intent)
      // Background buttons: the watch confirms instead of sending the person to the phone.
      .setShowsUserInterface(action.opensAppToForeground())
    if (action is TextInputNotificationAction) {
      val input = RemoteInput.Builder(NotificationsService.USER_TEXT_RESPONSE_KEY)
        .setLabel(action.placeholder)
        .setAllowFreeFormInput(true)
      if (action.identifier == REPLY) quickReplies(context).takeIf { it.isNotEmpty() }?.let { input.setChoices(it) }
      builder.addRemoteInput(input.build())
        .setAllowGeneratedReplies(true)
        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
    }
    if (action.identifier == READ) builder.setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
    return builder.build()
  }

  /** The watch's own list of buttons (the phone's, in the same order) and its main tap. */
  fun extend(builder: NotificationCompat.Builder, categoryId: String, actions: List<NotificationCompat.Action>) {
    if (actions.isEmpty()) return
    val wear = NotificationCompat.WearableExtender().addActions(actions)
    // A comment's or mention's main tap on the watch: answer it. (A task's stays "open": a tap
    // must not tick it off by accident.)
    if (categoryId == COMMENT) actions.indexOfFirst { it.remoteInputs?.isNotEmpty() == true }.takeIf { it >= 0 }?.let { wear.setContentAction(it) }
    builder.extend(wear)
    // Bridged to the watch: Flowplan never makes these local only.
    builder.setLocalOnly(false)
  }
}
