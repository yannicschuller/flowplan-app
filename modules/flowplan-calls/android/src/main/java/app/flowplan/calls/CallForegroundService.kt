package app.flowplan.calls

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps a call running while the app is in the background (flowplan#955): a foreground service of
 * type phoneCall – plus microphone and camera while they are on – with the call's ongoing
 * notification (Hang up). Started by JavaScript when the call is joined, stopped when it ends.
 * Screen sharing has its own MediaProjection service (@livekit/react-native-webrtc's, switched
 * on by its Expo plugin in app.config.ts).
 */
class CallForegroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val key = intent?.getStringExtra("key") ?: run {
      stopSelf()
      return START_NOT_STICKY
    }
    val title = intent.getStringExtra("title") ?: ""
    val kinds = intent.getStringArrayExtra("kinds")?.toSet() ?: emptySet()
    val notification = CallNotifications.ongoing(this, key, title)
    if (Build.VERSION.SDK_INT >= 30) {
      var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
      if ("microphone" in kinds) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      if ("camera" in kinds) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
      try {
        startForeground(CallNotifications.ONGOING_ID, notification, type)
      } catch (e: Exception) {
        // Android 14 refuses microphone/camera types from the background: the call type alone.
        startForeground(CallNotifications.ONGOING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
      }
    } else {
      startForeground(CallNotifications.ONGOING_ID, notification)
    }
    return START_NOT_STICKY
  }

  companion object {
    fun start(context: Context, key: String, title: String, kinds: List<String>) {
      val intent = Intent(context, CallForegroundService::class.java)
        .putExtra("key", key)
        .putExtra("title", title)
        .putExtra("kinds", kinds.toTypedArray())
      try {
        context.startForegroundService(intent)
      } catch (e: Exception) {
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CallForegroundService::class.java))
    }
  }
}
