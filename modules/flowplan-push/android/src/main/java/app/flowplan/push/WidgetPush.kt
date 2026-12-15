package app.flowplan.push

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONException
import org.json.JSONObject

/**
 * Widget push on Android (flowplan#1147): the instance sends a relay "background" message (data-only,
 * collapseId "widgets") whose encrypted payload says `data: { type: "widgets" }` when something the
 * widgets show changed. It shows nothing: this asks every home screen widget of the app for an update
 * (ACTION_APPWIDGET_UPDATE to its providers), so react-native-android-widget runs the widget task
 * (src/native/widget-task.ts), which asks the instances again (refreshAndroidSuite). The payload is read
 * only for its type; nothing of it is kept or logged.
 */
internal object WidgetPush {
  fun isWidgets(context: Context, message: RemoteMessage, payload: String): Boolean {
    if (message.data["type"] != "background") return false
    if (message.data["collapseId"] == "widgets") return true
    val opened = try {
      PushKeys.open(context, payload)
    } catch (e: Exception) {
      null
    } ?: return false
    return try {
      val json = JSONObject(String(opened.plaintext, Charsets.UTF_8))
      json.optJSONObject("data")?.optString("type") == "widgets"
    } catch (e: JSONException) {
      false
    } finally {
      opened.plaintext.fill(0)
    }
  }

  /** Every widget of the app on a home screen: an update, as Android's own every 30 minutes. */
  fun refresh(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    val providers = try {
      manager.getInstalledProvidersForPackage(context.packageName, null)
    } catch (e: Exception) {
      return
    }
    for (info in providers) {
      val provider: ComponentName = info.provider
      val ids = manager.getAppWidgetIds(provider)
      if (ids.isEmpty()) continue
      val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
        .setComponent(provider)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
      context.sendBroadcast(intent)
    }
  }
}
