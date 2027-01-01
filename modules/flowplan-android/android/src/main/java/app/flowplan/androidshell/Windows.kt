package app.flowplan.androidshell

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactHost
import com.facebook.react.common.LifecycleState
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.modules.core.DefaultHardwareBackBtnHandler
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The app in several windows on Android tablets, foldables and ChromeOS (flowplan#1469), as on
 * the iPad (modules/flowplan-ipad): "Open in new window" starts FlowplanWindowActivity (written
 * by plugins/with-android-windows.js next to MainActivity) as a task of its own, next to this one
 * where the system can (FLAG_ACTIVITY_LAUNCH_ADJACENT: split screen, a desktop window), as many
 * as wanted (FLAG_ACTIVITY_MULTIPLE_TASK). Every window runs the same root component in the one
 * JavaScript runtime; a window's id and page come as its initial props
 * `{ flowplanWindow: { scene, url } }` like the iPad's scenes (src/windows.ts).
 *
 * One ReactHost serves all windows, but it knows one current activity: [WindowDelegate] (both
 * activities use it) hands the host to the window that has the input focus – alerts, pickers and
 * back go there – keeps it resumed while any window is, and moves it to another window before
 * the current one pauses or goes away (React Native asserts that only its current activity
 * pauses).
 *
 * The keyboard shortcut overlay (Meta + /, Android 7+): each window lists the page's shortcuts
 * (lib/app-shortcuts.ts in Flowplan) through onProvideKeyboardShortcuts. The keys themselves
 * reach the page in the web view; the list is only what the overlay shows.
 *
 * Everything here runs on the main thread (mainActivity is also read from the JavaScript thread).
 */
object FlowplanWindows {
  const val EXTRA_WINDOW = "app.flowplan.window"
  const val EXTRA_URL = "app.flowplan.window.url"
  private const val WINDOW_CLASS = "FlowplanWindowActivity"
  private const val MAX_URL = 4096

  private class Entry(activity: ReactActivity, val window: String) {
    val ref = WeakReference(activity)
    var resumed = false
  }

  // Read from the JavaScript thread too (mainActivity).
  private val entries = CopyOnWriteArrayList<Entry>()
  // The activity the ReactHost was last given (onHostResume), as React Native keeps it.
  private var hostActivity: WeakReference<Activity>? = null
  // The window with the input focus ("" for the main activity), null before any had it.
  @Volatile var focusedWindow: String? = null
    private set
  var onFocus: ((String) -> Unit)? = null

  // What the overlay lists per window ("" for the main activity).
  private val shortcuts = mutableMapOf<String, List<Shortcut>>()

  data class Shortcut(val title: String, val key: String, val modifiers: List<String>)

  /** The window of an activity: its id for a further window, "" for the main activity. */
  fun windowOf(activity: Activity): String =
    entry(activity)?.window ?: activity.intent?.getStringExtra(EXTRA_WINDOW)?.takeIf { it.isNotBlank() } ?: ""

  /** The main activity while it is there (the predictive back and the edges belong to it). */
  fun mainActivity(): Activity? {
    return entries.firstOrNull { it.window.isEmpty() }?.ref?.get()?.takeUnless { it.isFinishing }
  }

  /** The initial props of a further window; null for the main activity (its props are Expo's). */
  fun launchOptions(activity: Activity): Bundle? {
    val window = windowOf(activity).ifEmpty { return null }
    val props = Bundle()
    props.putString("scene", window)
    activity.intent?.getStringExtra(EXTRA_URL)?.let { props.putString("url", it) }
    return Bundle().apply { putBundle("flowplanWindow", props) }
  }

  /**
   * Whether a window can open another one now: in split screen or a desktop window, or on a large
   * screen (600 dp and wider), where Android 12L and later put the new one next to it. On a phone
   * in full screen it would only cover this one.
   */
  fun available(activity: Activity?): Boolean {
    activity ?: return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
    return activity.isInMultiWindowMode || activity.resources.configuration.smallestScreenWidthDp >= 600
  }

  /** Opens the address in a new window; false when there is none to open (the caller shows it). */
  fun open(activity: Activity?, url: String): Boolean {
    activity ?: return false
    if (url.length > MAX_URL || !(url.startsWith("https://") || url.startsWith("http://"))) return false
    val main = activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.component ?: return false
    val intent = Intent(Intent.ACTION_MAIN)
      .setClassName(activity.packageName, main.className.substringBeforeLast('.') + "." + WINDOW_CLASS)
      .putExtra(EXTRA_WINDOW, UUID.randomUUID().toString())
      .putExtra(EXTRA_URL, url)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT)
    return try {
      activity.startActivity(intent)
      true
    } catch (_: Exception) {
      false
    }
  }

  fun setShortcuts(window: String, list: List<Shortcut>) {
    if (list.isEmpty()) shortcuts.remove(window) else shortcuts[window] = list.take(40)
  }

  /** onProvideKeyboardShortcuts of both activities: the page's shortcuts of that window. */
  fun provideKeyboardShortcuts(activity: Activity, data: MutableList<KeyboardShortcutGroup>?) {
    data ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
    val list = shortcuts[windowOf(activity)] ?: return
    val items = list.mapNotNull { info(it) }
    if (items.isEmpty()) return
    val label = try {
      activity.applicationInfo.loadLabel(activity.packageManager)
    } catch (_: Exception) {
      "Flowplan"
    }
    data.add(KeyboardShortcutGroup(label, items))
  }

  private fun info(shortcut: Shortcut): KeyboardShortcutInfo? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return null
    var meta = 0
    for (modifier in shortcut.modifiers) {
      meta = meta or when (modifier) {
        "control" -> KeyEvent.META_CTRL_ON
        "alternate" -> KeyEvent.META_ALT_ON
        "shift" -> KeyEvent.META_SHIFT_ON
        "command" -> KeyEvent.META_META_ON
        else -> return null
      }
    }
    val title = shortcut.title.take(80)
    val code = NAMED_KEYS[shortcut.key]
    if (code != null) return KeyboardShortcutInfo(title, code, meta)
    if (shortcut.key.length != 1 || shortcut.key[0].isISOControl()) return null
    return KeyboardShortcutInfo(title, shortcut.key[0].uppercaseChar(), meta)
  }

  // --- The ReactHost across windows (WindowDelegate) ---

  internal fun created(activity: ReactActivity, window: String = windowOf(activity)) {
    prune()
    if (entries.none { it.ref.get() === activity }) entries.add(Entry(activity, window))
  }

  internal fun resumed(activity: ReactActivity, host: ReactHost?) {
    entry(activity)?.resumed = true
    // Beside a window that stays resumed, React Native would keep that window's activity.
    if (host != null && host.lifecycleState == LifecycleState.RESUMED && hostActivity?.get() !== activity) handTo(host, activity, resumed = true)
    hostActivity = WeakReference(activity)
  }

  /** Before React Native pauses the host for this activity: false when it may (no other window is in front). */
  internal fun pausing(activity: ReactActivity, host: ReactHost?): Boolean {
    entry(activity)?.resumed = false
    host ?: return false
    val other = others(activity).firstOrNull { it.resumed }?.ref?.get() ?: return false
    if (hostActivity?.get() === activity) handTo(host, other, resumed = true)
    return true
  }

  /**
   * A library's screen pauses (GuestDelegate) and no window is in front: the host goes back to
   * the app's window and pauses there. While it is resumed it only changes its activity and tells
   * the views nothing of it. False when the app has no window, or one is in front (pausing).
   */
  internal fun givingBack(activity: ReactActivity, host: ReactHost?): Boolean {
    if (host == null || hostActivity?.get() !== activity || host.lifecycleState != LifecycleState.RESUMED) return false
    val windows = others(activity)
    if (windows.any { it.resumed }) return false
    val window = windows.firstOrNull()?.ref?.get() ?: return false
    entry(activity)?.resumed = false
    handTo(host, window, resumed = false)
    host.onHostPause(window)
    return true
  }

  /** Before React Native lets go of the activity: the host moves to another window first. */
  internal fun destroying(activity: ReactActivity, host: ReactHost?) {
    val gone = entry(activity)
    gone?.let { entries.remove(it) }
    shortcuts.remove(gone?.window ?: windowOf(activity))
    if (host == null || hostActivity?.get() !== activity) return
    val next = others(activity).sortedByDescending { it.resumed }.firstOrNull() ?: return
    val target = next.ref.get() ?: return
    handTo(host, target, resumed = next.resumed)
    // Paused: the host stays paused, now with the other window as its activity.
    if (!next.resumed) host.onHostPause(target)
  }

  /** A window got the input focus: the host follows it, and the page learns where back goes. */
  internal fun focused(activity: ReactActivity, host: ReactHost?) {
    val window = windowOf(activity)
    if (host != null && hostActivity?.get() !== activity && entry(activity)?.resumed == true) handTo(host, activity, resumed = true)
    if (focusedWindow != window) {
      focusedWindow = window
      onFocus?.invoke(window)
    }
  }

  private fun handTo(host: ReactHost, activity: Activity, resumed: Boolean) {
    val running = host.lifecycleState == LifecycleState.RESUMED
    host.onHostResume(activity, activity as? DefaultHardwareBackBtnHandler)
    // Already resumed, React Native keeps the context's activity: it is told directly.
    if (running && resumed) host.currentReactContext?.onHostResume(activity)
    hostActivity = WeakReference(activity)
  }

  private fun entry(activity: Activity) = entries.firstOrNull { it.ref.get() === activity }

  private fun others(activity: Activity): List<Entry> {
    prune()
    return entries.filter { it.ref.get().let { other -> other != null && other !== activity && !other.isFinishing } }
  }

  private fun prune() {
    entries.removeAll { it.ref.get() == null }
  }

  private val NAMED_KEYS = mapOf(
    "up" to KeyEvent.KEYCODE_DPAD_UP,
    "down" to KeyEvent.KEYCODE_DPAD_DOWN,
    "left" to KeyEvent.KEYCODE_DPAD_LEFT,
    "right" to KeyEvent.KEYCODE_DPAD_RIGHT,
    "escape" to KeyEvent.KEYCODE_ESCAPE,
    "pageUp" to KeyEvent.KEYCODE_PAGE_UP,
    "pageDown" to KeyEvent.KEYCODE_PAGE_DOWN,
    "home" to KeyEvent.KEYCODE_MOVE_HOME,
    "end" to KeyEvent.KEYCODE_MOVE_END,
    "delete" to KeyEvent.KEYCODE_FORWARD_DEL,
    "backspace" to KeyEvent.KEYCODE_DEL,
    "enter" to KeyEvent.KEYCODE_ENTER,
    "tab" to KeyEvent.KEYCODE_TAB,
    "space" to KeyEvent.KEYCODE_SPACE,
  ) + (1..12).associate { "f$it" to KeyEvent.KEYCODE_F1 + it - 1 }
}

/**
 * The React Native delegate of MainActivity and FlowplanWindowActivity (plugins/with-android-
 * windows.js puts it inside Expo's wrapper): a further window's initial props, and the shared
 * host handed between the windows (FlowplanWindows).
 */
open class WindowDelegate(private val host: ReactActivity, mainComponentName: String) : DefaultReactActivityDelegate(host, mainComponentName) {
  override fun getLaunchOptions(): Bundle? = FlowplanWindows.launchOptions(host)

  override fun onCreate(savedInstanceState: Bundle?) {
    created()
    super.onCreate(savedInstanceState)
  }

  internal open fun created() = FlowplanWindows.created(host)

  override fun onResume() {
    created()
    FlowplanWindows.resumed(host, reactHost)
    super.onResume()
  }

  override fun onPause() {
    if (FlowplanWindows.pausing(host, reactHost)) return
    super.onPause()
  }

  override fun onDestroy() {
    FlowplanWindows.destroying(host, reactHost)
    super.onDestroy()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) FlowplanWindows.focused(host, reactHost)
  }
}

/**
 * A screen of a library in an activity of its own that runs in the app's ReactHost too: the
 * settings of a home screen widget (react-native-android-widget's activity, written by
 * plugins/with-android-widget-sizes.js). It has the host while it is open. Closed with it, React
 * Native told every view that its activity is gone, and the web view of the main window behind it
 * destroyed itself: the app stayed white until it was ended. So it takes part like a window and
 * gives the host back as it pauses. Its name is no window's: back here is not the page's.
 */
class GuestDelegate(private val guest: ReactActivity, mainComponentName: String, private val library: ReactActivityDelegate) : WindowDelegate(guest, mainComponentName) {
  // What the library hands its screen. Protected in React Native; asked for as Expo's
  // ReactActivityDelegateWrapper does (and keeps for the release build).
  override fun getLaunchOptions(): Bundle? {
    val options = ReactActivityDelegate::class.java.getDeclaredMethod("getLaunchOptions")
    options.isAccessible = true
    return options.invoke(library) as Bundle?
  }

  override fun created() = FlowplanWindows.created(guest, "guest")

  override fun onPause() {
    if (!FlowplanWindows.givingBack(guest, reactHost)) super.onPause()
  }
}
