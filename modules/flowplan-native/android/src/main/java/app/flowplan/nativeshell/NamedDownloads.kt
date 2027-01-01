package app.flowplan.nativeshell

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.WebView
import android.widget.Toast

/**
 * The downloads of the page (links with "download"), which Android hands to the web view's download
 * listener without asking the app. react-native-webview's listener makes the ending fit the content
 * type: an instance sends files as application/octet-stream on purpose, so every one became ".bin"
 * (flowplan#2130). This one keeps the name the instance sends and gives Android the type of its
 * ending, so the file opens from the notification, too.
 *
 * Up to Android 9 the folder "Downloads" needs a permission the app does not ask for:
 * react-native-webview's listener stays there.
 */
internal object NamedDownloads {
  // Sets the listener of every web view under `root` (again does no harm). Main thread.
  fun arm(root: View) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    if (root is WebView) {
      val context = root.context.applicationContext
      root.setDownloadListener { url, userAgent, disposition, _, _ -> start(context, url, userAgent, disposition) }
    } else if (root is ViewGroup) {
      for (i in 0 until root.childCount) arm(root.getChildAt(i))
    }
  }

  private fun start(context: Context, url: String, userAgent: String?, disposition: String?) {
    try {
      val name = DownloadName.of(url, disposition)
      val request = DownloadManager.Request(Uri.parse(url))
      // The cookies of this address only, as the web view would send them.
      CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
      userAgent?.let { request.addRequestHeader("User-Agent", it) }
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(DownloadName.ending(name))?.let { request.setMimeType(it) }
      request.setTitle(name)
      request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
      request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
      (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
      Toast.makeText(context, "↓ $name", Toast.LENGTH_LONG).show()
    } catch (error: Exception) {
      // An address the download manager does not take (blob:), or none on the device.
      Log.w("FlowplanNative", "Download not started", error)
    }
  }
}
