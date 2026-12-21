package app.flowplan.push

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * A chat conversation in a bubble (flowplan#1468, Conversations.bubble): its page on its instance
 * in a web view of its own. The app's web views share one cookie store, so the sign-in of that
 * instance is there (one profile per instance). Only that instance's pages load inside; any other
 * address opens outside, as in the app. Only addresses this installation has a push key for
 * (PushKeys.profileOf), only paths (PushContent.safePath).
 */
class ConversationBubbleActivity : Activity() {
  companion object {
    const val ORIGIN = "app.flowplan.push.bubble.origin"
    const val PATH = "app.flowplan.push.bubble.path"
  }

  private var webView: WebView? = null

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val origin = intent.getStringExtra(ORIGIN)
    val path = intent.getStringExtra(PATH)?.let { PushContent.safePath(it) }
    if (origin == null || path == null || PushKeys.profileOf(this, origin) == null) {
      finish()
      return
    }
    val view = WebView(this)
    view.settings.javaScriptEnabled = true
    view.settings.domStorageEnabled = true
    view.settings.allowFileAccess = false
    view.settings.allowContentAccess = false
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url
        if (ownOrigin(url, origin)) return false
        try {
          startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {}
        return true
      }
    }
    setContentView(view)
    webView = view
    if (savedInstanceState == null || view.restoreState(savedInstanceState) == null) view.loadUrl(origin + path)
  }

  private fun ownOrigin(url: Uri, origin: String): Boolean {
    val scheme = url.scheme?.lowercase() ?: return false
    if (scheme != "https" && scheme != "http") return false
    if (url.userInfo != null) return false
    val host = url.host?.lowercase() ?: return false
    val port = url.port
    val defaultPort = port == -1 || (scheme == "https" && port == 443) || (scheme == "http" && port == 80)
    return (if (defaultPort) "$scheme://$host" else "$scheme://$host:$port") == origin
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    webView?.saveState(outState)
  }

  @Deprecated("Activity.onBackPressed")
  override fun onBackPressed() {
    val view = webView
    if (view != null && view.canGoBack()) view.goBack() else super.onBackPressed()
  }

  override fun onDestroy() {
    webView?.destroy()
    webView = null
    super.onDestroy()
  }
}
