package app.flowplan.push

import android.app.Notification
import android.content.Context
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import expo.modules.notifications.service.interfaces.PresentationDelegate
import expo.modules.notifications.notifications.model.Notification as ExpoNotification

/**
 * expo-notifications' receiver with the app's presentation: it hands every NOTIFICATION_EVENT to
 * the receiver with the highest priority for that action (NotificationsService
 * findDesignatedBroadcastReceiver), which is this one (priority 10 in the module's manifest; its
 * own has -1). Everything works as before – scheduling, categories, responses, dismissing –
 * except that the buttons are made for a bridged Wear OS watch too (flowplan#1471,
 * WearNotifications) and a chat message's notification is shown as a conversation
 * (flowplan#1468, Conversations). Conversations recovers the builder, so the watch's buttons stay.
 */
class FlowplanNotificationsService : NotificationsService() {
  override fun getPresentationDelegate(context: Context): PresentationDelegate = FlowplanPresentationDelegate(context)
}

internal class FlowplanPresentationDelegate(context: Context) : ExpoPresentationDelegate(context) {
  override suspend fun createNotification(notification: ExpoNotification, notificationBehavior: NotificationBehaviorRecord?): Notification {
    val built = WearNotifications.build(context, notification, notificationBehavior)
    return Conversations.decorate(context, notification.notificationRequest, built)
  }
}
