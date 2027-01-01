package app.flowplan.nativeshell

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.RestrictionsManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebStorage
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * What the Flowplan app needs from Android beyond Expo's modules:
 *
 * - the address a managed installation suggests (EMM app restrictions, key "server");
 * - the running timer of the time tracking as an ongoing notification with a running clock –
 *   Android's counterpart of the Live Activity, promoted to a Live Update on Android 16 – with
 *   "Stop" (flowplan#1165, stopIntent);
 * - the same for what else runs now: focus, the meeting now, imports and exports, a voice
 *   memo being recorded, an incident of the instance (src/native/activities.ts);
 * - "New note" as a Quick Settings tile (CaptureTileService), and "Timer", which starts and
 *   stops the timer (TimerTileService, flowplan#1467);
 * - certificates the person trusted for a self-hosted instance (CertificatePins, PinnedWebViewClient);
 * - files saved under the names the instance sends (NamedDownloads);
 * - installing an update of the APK build in the app (AppUpdates);
 * - whether the on-screen keyboard is there (keyboardHeight, flowplan#1572).
 *
 * "Share" from other apps, the app shortcuts and "Quick capture" are modules/flowplan-android's.
 */
class FlowplanNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No context")

  // The installer or the "Install unknown apps" settings while they are open (AppUpdates).
  private var pendingInstall: Promise? = null
  private var pendingSettings: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("FlowplanNative")

    OnCreate {
      appContext.reactContext?.applicationContext?.let { CertificatePins.install(it) }
      CertificatePins.onRemoved = {
        appContext.currentActivity?.let { activity ->
          activity.runOnUiThread { PinnedWebViewClient.clearDecisions(activity.window.decorView) }
        }
      }
    }

    // The certificates the person trusted, per host (src/certs/pins.ts): [{ host, sha256 }].
    Function("setCertificatePins") { pins: List<Map<String, Any?>> ->
      CertificatePins.install(context.applicationContext)
      CertificatePins.set(context.applicationContext, pins)
    }

    // The certificate an HTTPS instance presents ({ chain, trusted } or null), off the main thread.
    AsyncFunction("inspectCertificate") { origin: String, promise: Promise ->
      Thread {
        try {
          promise.resolve(CertificatePins.inspect(origin))
        } catch (_: Exception) {
          promise.resolve(null)
        }
      }.start()
    }

    // The window's web views accept the pinned certificates from now on; answers how many it armed.
    AsyncFunction("armWebViews") {
      val root = appContext.currentActivity?.window?.decorView ?: return@AsyncFunction 0
      PinnedWebViewClient.arm(root)
    }.runOnQueue(Queues.MAIN)

    // The window's web views save files under the names the instance sends (NamedDownloads).
    AsyncFunction("nameDownloads") {
      appContext.currentActivity?.window?.decorView?.let { NamedDownloads.arm(it) }
      Unit
    }.runOnQueue(Queues.MAIN)

    // The on-screen keyboard's height in dp, measured as React Native does (ReactRootView), 0 without
    // one (flowplan#1572). React Native looks at it only when the window is laid out, so it can miss
    // that it closed, or that it opened again behind the file picker: where that is not what the app
    // knew, it is told to look again – its own state follows too, or it would not report the next
    // keyboard of the same height. Where React Native knew already it says nothing: the height does.
    AsyncFunction("keyboardHeight") { known: Double ->
      val root = appContext.currentActivity?.window?.decorView ?: return@AsyncFunction known
      val insets = ViewCompat.getRootWindowInsets(root) ?: return@AsyncFunction known
      val open = insets.isVisible(WindowInsetsCompat.Type.ime())
      if (open != (known != 0.0)) root.viewTreeObserver.dispatchOnGlobalLayout()
      if (!open) return@AsyncFunction 0.0
      val covered = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom - insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
      (covered / root.resources.displayMetrics.density).toDouble()
    }.runOnQueue(Queues.MAIN)

    // A profile removed while another one is active (#651): the web view's cookies of its
    // instance (host-only ones, the session's path "/": a domain cookie may be another
    // instance's) and what its pages stored (WebStorage, exactly its origin) go. Answers true
    // once they are gone.
    AsyncFunction("forgetWebSession") { origin: String, promise: Promise ->
      val uri = Uri.parse(origin)
      if (uri.host.isNullOrEmpty() || (uri.scheme != "https" && uri.scheme != "http")) {
        return@AsyncFunction promise.resolve(false)
      }
      try {
        val cookies = CookieManager.getInstance()
        val secure = if (uri.scheme == "https") "; Secure" else ""
        val names = cookies.getCookie(origin)
          ?.split(";")
          ?.map { it.substringBefore("=").trim() }
          ?.filter { it.isNotEmpty() }
          ?.distinct()
          .orEmpty()
        for (name in names) cookies.setCookie(origin, "$name=; Max-Age=0; Path=/$secure")
        cookies.flush()
        WebStorage.getInstance().deleteOrigin(origin)
        promise.resolve(true)
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }.runOnQueue(Queues.MAIN)

    // Updates of the APK build (src/android-update.ts).
    Function("canInstallUpdates") { AppUpdates.canInstall(context) }

    // The "Install unknown apps" switch of this app; answers whether it is on after the person returns.
    AsyncFunction("openInstallSettings") { promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.resolve(AppUpdates.canInstall(context))
      pendingSettings?.resolve(AppUpdates.canInstall(context))
      pendingSettings = promise
      try {
        activity.startActivityForResult(AppUpdates.settingsIntent(context), AppUpdates.REQUEST_SETTINGS)
      } catch (_: Exception) {
        pendingSettings = null
        promise.resolve(AppUpdates.canInstall(context))
      }
    }.runOnQueue(Queues.MAIN)

    // { packageName, versionCode, size, sha256 } of a downloaded APK, off the main thread.
    AsyncFunction("inspectUpdate") { uri: String, promise: Promise ->
      Thread {
        try {
          promise.resolve(AppUpdates.file(context, uri)?.let { AppUpdates.inspect(context, it) })
        } catch (_: Exception) {
          promise.resolve(null)
        }
      }.start()
    }

    // Opens Android's installer for the APK: "installed", "cancelled" or "failed" when it closes
    // (after a successful update Android usually restarts the app before that).
    AsyncFunction("installUpdate") { uri: String, promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.reject("ERR_NO_ACTIVITY", "No activity", null)
      val file = AppUpdates.file(context, uri) ?: return@AsyncFunction promise.reject("ERR_NO_FILE", "No downloaded update", null)
      pendingInstall?.resolve("cancelled")
      pendingInstall = promise
      try {
        activity.startActivityForResult(AppUpdates.installIntent(context, file), AppUpdates.REQUEST_INSTALL)
      } catch (error: Exception) {
        pendingInstall = null
        promise.reject("ERR_INSTALLER", error.message ?: "No installer", error)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      when (payload.requestCode) {
        AppUpdates.REQUEST_INSTALL -> {
          pendingInstall?.resolve(AppUpdates.outcome(payload.resultCode))
          pendingInstall = null
        }
        AppUpdates.REQUEST_SETTINGS -> {
          pendingSettings?.resolve(AppUpdates.canInstall(context))
          pendingSettings = null
        }
      }
    }

    Function("getManagedServer") {
      val manager = context.getSystemService(Context.RESTRICTIONS_SERVICE) as? RestrictionsManager
      manager?.applicationRestrictions?.getString("server")?.trim()?.takeIf { it.isNotEmpty() }
    }

    Function("showTimer") { options: TimerOptions ->
      showTimer(options)
    }

    Function("hideTimer") {
      NotificationManagerCompat.from(context).cancel(TIMER_ID)
    }

    // What the "Timer" tile in Quick Settings shows (TimerTileService): src/native/sync.ts after
    // every look at the timer, and the widget task after a tap was answered.
    Function("setTimerTile") { options: TimerTileOptions ->
      TimerTile.set(context.applicationContext, options.active, options.subtitle, options.starting, options.stopping)
    }

    Function("showOngoing") { options: OngoingOptions ->
      showOngoing(options)
    }

    Function("hideOngoing") { id: String ->
      NotificationManagerCompat.from(context).cancel(ongoingId(id))
    }
  }

  private fun showTimer(options: TimerOptions) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // Every time, not only the first: Android keeps a channel's name and
      // description as last created, so this follows the app's language
      // (sync.ts passes the current texts). Importance and the user's own
      // settings stay as they are.
      manager.createNotificationChannel(
        NotificationChannel(options.channelId, options.channelName, NotificationManager.IMPORTANCE_LOW).apply {
          description = options.channelDescription
          setShowBadge(false)
        }
      )
    }
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(options.url)).setPackage(context.packageName)
    val contentIntent = PendingIntent.getActivity(
      context,
      TIMER_ID,
      open,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      .takeIf { it != 0 } ?: context.applicationInfo.icon
    val color = context.resources.getIdentifier("notification_icon_color", "color", context.packageName)
    val builder = NotificationCompat.Builder(context, options.channelId)
      .setSmallIcon(icon)
      .setContentTitle(options.title)
      .setContentText(options.text)
      .setSubText(options.label)
      .setWhen(options.start.toLong())
      .setShowWhen(true)
      .setUsesChronometer(true)
      .setOngoing(!options.bridge)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
      .setContentIntent(contentIntent)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
    // "Stop" without opening the app; left out while the instance is asked (stopLabel "").
    // Shows no interface: a Wear OS watch confirms the tap instead of "Opened on phone" (flowplan#1471).
    val stop = if (options.stopLabel.isNotEmpty()) NotificationCompat.Action.Builder(0, options.stopLabel, stopIntent()).setShowsUserInterface(false).build() else null
    stop?.let { builder.addAction(it) }
    if (color != 0) builder.setColor(context.getColor(color))
    if (options.bridge) forWatch(builder, listOfNotNull(stop))
    val notification = builder.build()
    // Android 16: a Live Update in the status bar chip and on the lock screen.
    if (Build.VERSION.SDK_INT >= 36 && !options.bridge) notification.extras.putBoolean("android.requestPromotedOngoing", true)
    try {
      NotificationManagerCompat.from(context).notify(TIMER_ID, notification)
    } catch (_: SecurityException) {
      // Notifications not allowed: the timer simply shows in the app.
    }
  }

  /**
   * "Stop" on the timer's notification (flowplan#1165): the tap goes to the app's widget task, the
   * background JavaScript that also runs a widget's "Stop". react-native-android-widget starts it
   * (WorkManager, also while the app is closed) for a WIDGET_CLICK sent to one of the app's widget
   * providers – whether or not a widget of it is on a home screen; widget id -1 is none. The task
   * sees the click action and stops the timer with the instance (src/native/widget-task.ts →
   * stopTimerFromNotification in src/native/sync.ts), which then updates or removes this
   * notification. Without a widget provider (a build without widgets) the app opens and stops it.
   */
  private fun stopIntent(): PendingIntent {
    val provider: ComponentName? = TimerTile.widgetProvider(context)
    if (provider == null) return linkIntent("flowplan://do?action=timer.stop", TIMER_ID + 1)
    val tap = Intent("${context.packageName}.WIDGET_CLICK")
      .setComponent(provider)
      .putExtra("widgetId", -1)
      .putExtra("clickAction", TIMER_STOP_CLICK)
      .putExtra("clickActionData", Bundle().apply { putString("source", "notification") })
    return PendingIntent.getBroadcast(
      context,
      TIMER_ID + 1,
      tap,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
  }

  private fun ongoingId(id: String) = ONGOING_BASE + (id.hashCode() and 0xff)

  /** Opens the app with one of its own links (flowplan://…), from a notification. */
  private fun linkIntent(url: String, request: Int): PendingIntent {
    val safe = if (url.startsWith("flowplan://")) url else "flowplan://open?path=%2F"
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(safe)).setPackage(context.packageName)
    return PendingIntent.getActivity(context, request, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun showOngoing(options: OngoingOptions) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(options.channelId, options.channelName, NotificationManager.IMPORTANCE_LOW).apply {
          description = options.channelDescription
          setShowBadge(false)
        }
      )
    }
    val id = ongoingId(options.id)
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      .takeIf { it != 0 } ?: context.applicationInfo.icon
    val color = context.resources.getIdentifier("notification_icon_color", "color", context.packageName)
    val builder = NotificationCompat.Builder(context, options.channelId)
      .setSmallIcon(icon)
      .setContentTitle(options.title)
      .setContentText(options.text)
      .setSubText(options.label)
      .setOngoing(!options.bridge)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setContentIntent(linkIntent(options.url, id))
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
    // A clock up from start, or down to end.
    when {
      options.end > 0 -> builder.setWhen(options.end.toLong()).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
      options.start > 0 -> builder.setWhen(options.start.toLong()).setShowWhen(true).setUsesChronometer(true)
      else -> builder.setShowWhen(false)
    }
    // A bar: 0–100, or moving without an estimate (-1).
    if (options.progress >= 0) builder.setProgress(100, options.progress.toInt().coerceIn(0, 100), false)
    else if (options.progress > -2 && options.progress < 0) builder.setProgress(0, 0, true)
    val buttons = options.actions.take(2).mapIndexed { index, action ->
      val request = id * 4 + index + 1
      // With a click action: in the background (flowplan#1471), also from a watch.
      if (action.click.isNotEmpty()) backgroundAction(action.label, action.click, request, action.url)
      else NotificationCompat.Action.Builder(0, action.label, linkIntent(action.url, request)).build()
    }
    buttons.forEach { builder.addAction(it) }
    if (color != 0) builder.setColor(context.getColor(color))
    if (options.bridge) forWatch(builder, buttons)
    val notification = builder.build()
    // Android 16: a Live Update in the status bar chip and on the lock screen.
    if (Build.VERSION.SDK_INT >= 36 && !options.bridge) notification.extras.putBoolean("android.requestPromotedOngoing", true)
    try {
      NotificationManagerCompat.from(context).notify(id, notification)
    } catch (_: SecurityException) {
      // Notifications not allowed: it shows in the app only.
    }
  }

  /**
   * A button that runs in the background (flowplan#1471): the tap goes to the app's widget task
   * like the timer's "Stop" (stopIntent), with [click] as its click action
   * (src/native/widget-task.ts); without a widget provider the app opens with [fallbackUrl].
   * Marked as showing no interface, so a Wear OS watch confirms it instead of "Opened on phone".
   */
  private fun backgroundAction(label: String, click: String, request: Int, fallbackUrl: String): NotificationCompat.Action {
    val provider: ComponentName = TimerTile.widgetProvider(context)
      ?: return NotificationCompat.Action.Builder(0, label, linkIntent(fallbackUrl, request)).build()
    val tap = Intent("${context.packageName}.WIDGET_CLICK")
      .setComponent(provider)
      .putExtra("widgetId", -1)
      .putExtra("clickAction", click)
      .putExtra("clickActionData", Bundle().apply { putString("source", "notification") })
    val intent = PendingIntent.getBroadcast(context, request, tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    return NotificationCompat.Action.Builder(0, label, intent).setShowsUserInterface(false).build()
  }

  /**
   * The copy for a Wear OS watch (flowplan#1471, src/native/wear.ts): Wear OS bridges no ongoing
   * notification, so with "On the watch too" this one is an ordinary silent one (the caller leaves
   * out setOngoing and the Live Update), never local only, with its buttons in the watch's list.
   */
  private fun forWatch(builder: NotificationCompat.Builder, actions: List<NotificationCompat.Action>) {
    builder.setLocalOnly(false)
    if (actions.isNotEmpty()) builder.extend(NotificationCompat.WearableExtender().addActions(actions))
  }

  companion object {
    private const val TIMER_ID = 0x7100
    // src/timer-stop.ts TIMER_STOP_CLICK.
    private const val TIMER_STOP_CLICK = "FLOWPLAN_TIMER_STOP"
    private const val ONGOING_BASE = 0x7200
  }
}

class OngoingAction : Record {
  @Field val label: String = ""
  @Field val url: String = ""
  // A click action for the widget task (flowplan#1471): the button runs in the background.
  @Field val click: String = ""
}

class OngoingOptions : Record {
  @Field val id: String = ""
  @Field val channelId: String = "activities"
  @Field val channelName: String = "Ongoing activities"
  @Field val channelDescription: String = ""
  @Field val title: String = ""
  @Field val text: String = ""
  @Field val label: String = ""
  @Field val url: String = ""
  @Field val start: Double = 0.0
  @Field val end: Double = 0.0
  // Left out: no bar (-2); -1: indeterminate.
  @Field val progress: Double = -2.0
  @Field val actions: List<OngoingAction> = emptyList()
  // Also on a Wear OS watch (flowplan#1471): not ongoing, so that Wear OS bridges it.
  @Field val bridge: Boolean = false
}

class TimerTileOptions : Record {
  @Field val active: Boolean = false
  // The line under the tile's name; the texts while a tap is answered.
  @Field val subtitle: String = ""
  @Field val starting: String = ""
  @Field val stopping: String = ""
}

class TimerOptions : Record {
  @Field val title: String = ""
  @Field val text: String = ""
  @Field val label: String = ""
  @Field val start: Double = 0.0
  @Field val url: String = ""
  @Field val channelId: String = "timer"
  @Field val channelName: String = "Time tracking"
  @Field val channelDescription: String = ""
  // "Stop": the button's text; empty: no button.
  @Field val stopLabel: String = ""
  // Also on a Wear OS watch (flowplan#1471): not ongoing, so that Wear OS bridges it.
  @Field val bridge: Boolean = false
}
