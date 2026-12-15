package app.flowplan.push

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * The app's only FCM service (plugins/with-push-android.js removes expo-notifications' own from
 * the manifest). A message of the push relay – data-only, its content encrypted in `fp` – is
 * decrypted here (PushKeys, PushCrypto) and handed to expo-notifications as the message it would
 * have shown, so channels, the categories' buttons (Done, Tomorrow, Reply, Mark as read), taps and
 * the JavaScript handlers work as before. A ring of a call (`type: "call"`, flowplan#955) goes to
 * the call service instead (PushRings), a background message for the widgets (flowplan#1147) updates
 * them (WidgetPush). Everything else (new tokens, Expo's pushes for older
 * instances) goes to expo-notifications unchanged.
 */
class FlowplanMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val payload = remoteMessage.data["fp"]
    if (payload == null) {
      super.onMessageReceived(remoteMessage)
      return
    }
    if (PushRings.handle(applicationContext, remoteMessage.data["type"], payload)) return
    // The widgets' push (flowplan#1147): a background message for the widgets – they update, nothing shows.
    if (WidgetPush.isWidgets(applicationContext, remoteMessage, payload)) {
      WidgetPush.refresh(applicationContext)
      return
    }
    val message = PushContent.notification(applicationContext, remoteMessage, payload) ?: return
    super.onMessageReceived(message)
  }
}
