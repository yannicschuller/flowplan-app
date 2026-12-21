package app.flowplan.androidshell

import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * The windows of the app on Android tablets, foldables and ChromeOS for JavaScript
 * (src/window-features.ts; FlowplanWindows does the work): whether a window can open another one
 * now, opening one, the page's shortcuts for the keyboard overlay, and which window has the focus.
 * A window is named by its id ("" for the main activity).
 */
class FlowplanWindowsModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("FlowplanAndroidWindows")

    Events("onWindowFocus")

    OnCreate {
      main.post {
        FlowplanWindows.onFocus = { window -> sendEvent("onWindowFocus", mapOf("window" to window)) }
      }
    }

    OnDestroy {
      main.post { FlowplanWindows.onFocus = null }
    }

    // Asked again whenever the window changes size (split screen, a desktop window, a fold).
    Function("windowsAvailable") {
      FlowplanWindows.available(appContext.currentActivity)
    }

    // False: no window was opened (the page then opens in the window that asked).
    AsyncFunction("openWindow") { url: String ->
      FlowplanWindows.open(appContext.currentActivity, url)
    }.runOnQueue(Queues.MAIN)

    Function("setKeyboardShortcuts") { window: String, items: List<KeyboardShortcutRecord> ->
      val list = items.map { FlowplanWindows.Shortcut(it.title, it.key, it.modifiers) }
      main.post { FlowplanWindows.setShortcuts(window, list) }
    }

    // The window with the input focus ("" the main activity), null before any had it.
    Function("focusedWindow") {
      FlowplanWindows.focusedWindow
    }
  }
}

class KeyboardShortcutRecord : Record {
  @Field val title: String = ""
  @Field val key: String = ""
  @Field val modifiers: List<String> = emptyList()
}
