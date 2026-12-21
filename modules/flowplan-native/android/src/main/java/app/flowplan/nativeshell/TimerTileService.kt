package app.flowplan.nativeshell

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Quick Settings: "Timer" starts and stops the time tracking's timer (flowplan#1467), Android's
 * counterpart of the iPhone's Control Center control (FPToggleTimerIntent). The tile shows what
 * the app last knew (TimerTile, written by src/native/sync.ts); a tap goes to the app's widget
 * task – the background JavaScript that also runs the notification's and the widgets' "Stop" –
 * which asks the instance (timer.start with the most recent timer, or timer.stop, each with an
 * Idempotency-Key) and draws the tile again with the answer.
 */
class TimerTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    shown = this
    qsTile?.let { TimerTile.draw(this, it) }
  }

  override fun onStopListening() {
    if (shown === this) shown = null
    super.onStopListening()
  }

  override fun onDestroy() {
    if (shown === this) shown = null
    super.onDestroy()
  }

  companion object {
    // The tile while Quick Settings shows it, on the main thread only.
    private var shown: TimerTileService? = null

    /** Draws the tile again while it is on screen; otherwise onStartListening does the next time. */
    fun redraw() {
      Handler(Looper.getMainLooper()).post {
        shown?.let { service -> service.qsTile?.let { TimerTile.draw(service, it) } }
      }
    }
  }

  override fun onClick() {
    super.onClick()
    // Starting or stopping time tracking from the lock screen: only once unlocked.
    if (isLocked) unlockAndRun { toggle() } else toggle()
  }

  private fun toggle() {
    val action = TimerTile.tapped(this) ?: return
    qsTile?.let { TimerTile.draw(this, it) }
    if (!TimerTile.send(this, action)) open()
  }

  /** A build without widget providers: the app opens (and its page has the timer). */
  private fun open() {
    TimerTile.clearBusy(this)
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("flowplan://open?path=%2F"))
      .setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 34) {
      startActivityAndCollapse(PendingIntent.getActivity(this, 0x7302, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    } else {
      @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
      startActivityAndCollapse(intent)
    }
  }
}

/**
 * What the timer tile shows, kept in the app's preferences: whether a timer runs, the line under
 * the tile's name (the timer's title, "Start timer", "Stopping…", "Not stopped" …, in the app's
 * language) and, while a tap is answered, since when (busy).
 */
internal object TimerTile {
  private const val PREFS = "flowplan_timer_tile"
  // src/timer-stop.ts TIMER_TILE_CLICK.
  const val CLICK = "FLOWPLAN_TIMER_TILE"
  // A tap that got no answer (the task did not run) stops blocking the tile after this.
  private const val BUSY_MS = 60_000L

  /** From the app (FlowplanNativeModule setTimerTile): the state and the texts for a tap. */
  fun set(context: Context, active: Boolean, subtitle: String, starting: String, stopping: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putBoolean("active", active)
      .putString("subtitle", subtitle)
      .putString("starting", starting)
      .putString("stopping", stopping)
      .putLong("busy", 0L)
      .apply()
    // The answer to a tap comes while Quick Settings is still open. (requestListeningState
    // would do nothing here: it is only for tiles that declare themselves active.)
    TimerTileService.redraw()
  }

  /** A tap: the action it asks for, the tile drawn as asking; null while the last tap is answered. */
  fun tapped(context: Context): String? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    val busy = prefs.getLong("busy", 0L)
    if (busy > 0 && (now - busy) in 0L until BUSY_MS) return null
    val active = prefs.getBoolean("active", false)
    prefs.edit()
      .putLong("busy", now)
      .putString("subtitle", prefs.getString(if (active) "stopping" else "starting", "") ?: "")
      .apply()
    return if (active) "timer.stop" else "timer.start"
  }

  fun clearBusy(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("busy", 0L).apply()
  }

  fun draw(context: Context, tile: Tile) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    tile.state = if (prefs.getBoolean("active", false)) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      tile.subtitle = prefs.getString("subtitle", "")?.takeIf { it.isNotEmpty() }
    }
    tile.updateTile()
  }

  /**
   * One of the app's widget providers, whose WIDGET_CLICK react-native-android-widget hands to the
   * widget task (also while the app is closed; widget id -1 is none). null: a build without widgets.
   */
  fun widgetProvider(context: Context): ComponentName? = try {
    val providers = AppWidgetManager.getInstance(context).getInstalledProvidersForPackage(context.packageName, null)
    (providers.firstOrNull { it.provider.className.endsWith(".FlowplanTasks") } ?: providers.firstOrNull())?.provider
  } catch (_: Exception) {
    null
  }

  /** The tap to the widget task (src/native/widget-task.ts → toggleTimerFromTile). */
  fun send(context: Context, action: String): Boolean {
    val provider = widgetProvider(context) ?: return false
    val tap = Intent("${context.packageName}.WIDGET_CLICK")
      .setComponent(provider)
      .putExtra("widgetId", -1)
      .putExtra("clickAction", CLICK)
      .putExtra("clickActionData", Bundle().apply {
        putString("action", action)
        putString("source", "tile")
      })
    return try {
      context.sendBroadcast(tap)
      true
    } catch (_: Exception) {
      false
    }
  }
}
