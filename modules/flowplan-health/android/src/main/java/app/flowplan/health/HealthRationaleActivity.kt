package app.flowplan.health

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Health Connect's "why does Flowplan ask" (flowplan#1471): opens Flowplan's privacy notice in the
 * browser and closes. Flowplan writes focus sessions as mindful minutes and reads nothing.
 */
class HealthRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PRIVACY)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
      // No browser: nothing to show.
    }
    finish()
  }

  companion object {
    private const val PRIVACY = "https://flowplan.org/datenschutz"
  }
}
