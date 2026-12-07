package app.flowplan.calls

import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Rational
import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Calls for JavaScript (modules/flowplan-calls/src/index.ts, src/native/calls.ts): the rings and
 * what the person did with them (CallRings), the system's call (CallConnectionService), the
 * foreground service, picture in picture, Android 14's full-screen permission and the window's
 * session cookie for the call layer's own requests (src/calls/network.ts).
 */
class FlowplanCallsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw IllegalStateException("No context")

  override fun definition() = ModuleDefinition {
    Name("FlowplanCalls")

    Events("onRing", "onAnswer", "onDecline", "onEnd", "onMute", "onVoipToken", "onAudioSession")

    OnStartObserving {
      CallRings.listener = { event, body -> sendEvent(event, body) }
      // Accept on the call notification opened the app (a cold start).
      appContext.currentActivity?.intent?.let { answered(it) }
    }

    OnStopObserving {
      CallRings.listener = null
    }

    OnNewIntent { intent -> answered(intent) }

    // Over the lock screen only while a call rings or runs (a ring's full-screen notification
    // opened the app): JavaScript switches it off again when the call is over.
    Function("setOverLockScreen") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      activity.runOnUiThread {
        if (Build.VERSION.SDK_INT >= 27) {
          activity.setShowWhenLocked(on)
          activity.setTurnScreenOn(on)
        }
      }
    }

    Function("platformInfo") {
      mapOf("sdk" to Build.VERSION.SDK_INT, "fullScreenAllowed" to CallNotifications.fullScreenAllowed(context), "callKit" to false)
    }

    Function("voipToken") { null as String? }

    Function("takePending") { CallRings.takePending() }

    Function("reportOutgoing") { key: String, title: String, _: Boolean ->
      CallRings.outgoing(context, key, title)
    }

    Function("reportConnected") { key: String -> CallRings.connected(key) }

    Function("reportEnded") { key: String, reason: String -> CallRings.ended(context, key, reason) }

    Function("setMuted") { _: String, _: Boolean -> }

    Function("setVideo") { _: String, _: Boolean -> }

    Function("startForeground") { key: String, title: String, kinds: List<String> ->
      CallForegroundService.start(context, key, title, kinds)
    }

    Function("stopForeground") { CallForegroundService.stop(context) }

    // The call in a small window while the person uses other apps.
    Function("enterPictureInPicture") { width: Int, height: Int ->
      val activity = appContext.currentActivity ?: return@Function false
      try {
        activity.enterPictureInPictureMode(params(width, height, null).build())
      } catch (e: Exception) {
        false
      }
    }

    // Android 12+: into picture in picture by itself when the person leaves the app mid-call.
    Function("setAutoPictureInPicture") { enabled: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      try {
        activity.setPictureInPictureParams(params(16, 9, enabled).build())
      } catch (e: Exception) {
      }
    }

    // Android 14+: "Full-screen notifications" for this app (an APK from flowplan.org may need
    // the person's OK there).
    Function("openFullScreenSettings") {
      val intent = if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${context.packageName}"))
      else Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      try {
        (appContext.currentActivity ?: context).startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (e: Exception) {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }

    // A ring JavaScript heard of first (the live signal while the app is in front): the call
    // notification without the telecom framework.
    Function("showRing") { ring: Map<String, Any?> ->
      val key = ring["key"] as? String ?: return@Function
      CallNotifications.showIncoming(context, CallRings.Ring(key, ring["call"] as? String, ring["context"] as? String, ring["by"] as? String ?: "Flowplan", null, null, null, System.currentTimeMillis() / 1000))
    }

    // The web view's cookies for exactly this origin (src/calls/network.ts native).
    AsyncFunction("sessionCookies") { origin: String ->
      try {
        CookieManager.getInstance().getCookie(origin)
      } catch (e: Exception) {
        null
      }
    }
  }

  private fun params(width: Int, height: Int, auto: Boolean?): PictureInPictureParams.Builder {
    val w = width.coerceIn(1, 1000)
    val h = height.coerceIn(1, 1000)
    // Android allows aspect ratios between 1:2.39 and 2.39:1.
    val ratio = (w.toDouble() / h).coerceIn(0.42, 2.39)
    val builder = PictureInPictureParams.Builder().setAspectRatio(Rational((ratio * 1000).toInt(), 1000))
    if (auto != null && Build.VERSION.SDK_INT >= 31) builder.setAutoEnterEnabled(auto).setSeamlessResizeEnabled(true)
    return builder
  }

  private fun answered(intent: Intent) {
    // The ring's full-screen notification or Accept: over the lock screen at once.
    if ((intent.action == CallNotifications.ACTION_ANSWER || intent.action == "app.flowplan.calls.SHOW") && Build.VERSION.SDK_INT >= 27) {
      appContext.currentActivity?.let { activity ->
        activity.runOnUiThread {
          activity.setShowWhenLocked(true)
          activity.setTurnScreenOn(true)
        }
      }
    }
    if (intent.action != CallNotifications.ACTION_ANSWER) return
    val key = intent.getStringExtra("flowplan.call.key") ?: return
    intent.action = null
    CallRings.answer(context, key)
  }
}
