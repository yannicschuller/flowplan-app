package app.flowplan.calls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build

/**
 * The notifications of calls (flowplan#955): the ring – a call-style notification with Decline
 * and Accept, shown full screen over the lock screen where Android lets the app use full-screen
 * intents – and the ongoing one of a running call (with Hang up), which the foreground service
 * shows. Accept opens the app (an activity intent: Android 12+ allows no trampoline) with the
 * ring's key; FlowplanCallsModule reads it.
 */
object CallNotifications {
  const val CHANNEL_RING = "calls"
  const val CHANNEL_ONGOING = "calls-ongoing"
  const val ACTION_ANSWER = "app.flowplan.calls.ANSWER"
  const val ACTION_DECLINE = "app.flowplan.calls.DECLINE"
  const val ACTION_HANG_UP = "app.flowplan.calls.HANG_UP"
  const val ONGOING_ID = 0x0FC0

  private fun id(key: String) = 0x0FC1 + (key.hashCode() and 0xFFFF)

  fun channels(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val ring = NotificationChannel(CHANNEL_RING, context.getString(R.string.flowplan_calls_channel), NotificationManager.IMPORTANCE_HIGH).apply {
      description = context.getString(R.string.flowplan_calls_channel_description)
      setSound(
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
      )
      enableVibration(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    val ongoing = NotificationChannel(CHANNEL_ONGOING, context.getString(R.string.flowplan_calls_ongoing_channel), NotificationManager.IMPORTANCE_LOW).apply {
      setSound(null, null)
    }
    manager.createNotificationChannel(ring)
    manager.createNotificationChannel(ongoing)
  }

  private fun launch(context: Context): Intent? = context.packageManager.getLaunchIntentForPackage(context.packageName)

  private fun flags() = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  /** Whether Android lets the app show the ring full screen (Android 14: the person's OK). */
  fun fullScreenAllowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < 34) return true
    return context.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() ?: false
  }

  fun showIncoming(context: Context, ring: CallRings.Ring) {
    channels(context)
    val answer = launch(context)?.apply {
      action = ACTION_ANSWER
      putExtra("flowplan.call.key", ring.key)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    } ?: return
    val answerIntent = PendingIntent.getActivity(context, id(ring.key), answer, flags())
    // Full screen: the app itself, which shows its ringing screen (src/screens/Call.tsx).
    val show = launch(context)?.apply {
      action = "app.flowplan.calls.SHOW"
      putExtra("flowplan.call.ring", ring.key)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val showIntent = show?.let { PendingIntent.getActivity(context, id(ring.key) + 1, it, flags()) }
    val decline = Intent(context, CallActionReceiver::class.java).setAction(ACTION_DECLINE).putExtra("key", ring.key)
    val declineIntent = PendingIntent.getBroadcast(context, id(ring.key) + 2, decline, flags())
    fun ringing(callStyle: Boolean): Notification {
      val builder = Notification.Builder(context, CHANNEL_RING)
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(ring.by)
        .setContentText(context.getString(R.string.flowplan_calls_incoming))
        .setCategory(Notification.CATEGORY_CALL)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setAutoCancel(false)
        .setTimeoutAfter(45_000)
        .setContentIntent(showIntent ?: answerIntent)
      // Always asked for: without the person's OK Android shows the ring as a heads-up notification
      // instead – but refuses a call-style one that never asked, with an exception.
      if (showIntent != null) builder.setFullScreenIntent(showIntent, true)
      if (callStyle && Build.VERSION.SDK_INT >= 31) {
        val caller = Person.Builder().setName(ring.by).setImportant(true).build()
        builder.setStyle(Notification.CallStyle.forIncomingCall(caller, declineIntent, answerIntent))
      } else {
        builder.addAction(Notification.Action.Builder(null, context.getString(R.string.flowplan_calls_decline), declineIntent).build())
        builder.addAction(Notification.Action.Builder(null, context.getString(R.string.flowplan_calls_accept), answerIntent).build())
      }
      return builder.build()
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    try {
      manager.notify(id(ring.key), ringing(true))
    } catch (e: Exception) {
      // A phone that takes no call style after all: two plain buttons. A ring never ends the app.
      try {
        manager.notify(id(ring.key), ringing(false))
      } catch (e: Exception) {
      }
    }
  }

  fun cancelIncoming(context: Context, key: String) {
    context.getSystemService(NotificationManager::class.java)?.cancel(id(key))
  }

  fun ongoing(context: Context, key: String, title: String): Notification {
    channels(context)
    val open = launch(context)?.let { PendingIntent.getActivity(context, ONGOING_ID, it.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags()) }
    val hangUp = PendingIntent.getBroadcast(context, ONGOING_ID + 1, Intent(context, CallActionReceiver::class.java).setAction(ACTION_HANG_UP).putExtra("key", key), flags())
    val builder = Notification.Builder(context, CHANNEL_ONGOING)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(title.ifEmpty { context.getString(R.string.flowplan_calls_app) })
      .setContentText(context.getString(R.string.flowplan_calls_ongoing))
      .setCategory(Notification.CATEGORY_CALL)
      .setOngoing(true)
      .setUsesChronometer(true)
      .setContentIntent(open)
    if (Build.VERSION.SDK_INT >= 31) {
      val caller = Person.Builder().setName(title.ifEmpty { context.getString(R.string.flowplan_calls_app) }).build()
      builder.setStyle(Notification.CallStyle.forOngoingCall(caller, hangUp))
    } else {
      builder.addAction(Notification.Action.Builder(null, context.getString(R.string.flowplan_calls_hang_up), hangUp).build())
    }
    return builder.build()
  }
}
