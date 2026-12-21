package app.flowplan.push

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.unifiedpush.android.connector.INSTANCE_DEFAULT
import org.unifiedpush.android.connector.UnifiedPush

/**
 * The device keys of the push relay for JavaScript (modules/flowplan-push/src/index.ts): only
 * public keys leave this module; decryption happens in FlowplanMessagingService and
 * UnifiedPushService. Also which push service this phone can use (flowplan#955): Google
 * services for FCM, or a UnifiedPush distributor.
 */
class FlowplanPushModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw IllegalStateException("No context")

  override fun definition() = ModuleDefinition {
    Name("FlowplanPush")

    Events("onUnifiedPushEndpoint")

    OnCreate {
      UnifiedPushState.listener = { endpoint, failed ->
        sendEvent("onUnifiedPushEndpoint", mapOf("endpoint" to endpoint, "failed" to failed))
      }
    }

    OnDestroy {
      UnifiedPushState.listener = null
    }

    Function("isAvailable") {
      true
    }

    AsyncFunction("publicKey") { profile: String, origin: String ->
      PushKeys.publicKey(context, profile, origin)
    }

    Function("deleteKey") { profile: String ->
      PushKeys.delete(context, profile)
    }

    Function("keepOnly") { profiles: List<String> ->
      PushKeys.keepOnly(context, profiles.toSet())
    }

    // iOS only (the APNs environment); FCM has none.
    Function("environment") {
      null as String?
    }

    // Google Play services usable here (FCM needs them; GrapheneOS without sandboxed Play, /e/OS …
    // have none).
    Function("googleServices") {
      try {
        GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
      } catch (e: Throwable) {
        false
      }
    }

    // The UnifiedPush distributors installed (package names).
    Function("distributors") {
      try {
        UnifiedPush.getDistributors(context)
      } catch (e: Throwable) {
        emptyList<String>()
      }
    }

    Function("savedDistributor") {
      try {
        UnifiedPush.getSavedDistributor(context)
      } catch (e: Throwable) {
        null
      }
    }

    // Asks the distributor for an endpoint; it answers in UnifiedPushService (onNewEndpoint).
    Function("registerUnifiedPush") { distributor: String ->
      if (distributor !in UnifiedPush.getDistributors(context)) return@Function false
      UnifiedPush.saveDistributor(context, distributor)
      UnifiedPush.register(context, INSTANCE_DEFAULT, "Flowplan", null)
      true
    }

    Function("unregisterUnifiedPush") {
      try {
        UnifiedPush.unregister(context, INSTANCE_DEFAULT)
      } catch (e: Throwable) {
      }
      UnifiedPushState.setEndpoint(context, null)
    }

    Function("unifiedPushEndpoint") {
      UnifiedPushState.endpoint(context)
    }

    // The quick replies of "Reply" on a watch (flowplan#1471, WearNotifications), in the app's language.
    Function("setWearReplies") { replies: List<String> ->
      WearNotifications.setQuickReplies(context, replies)
    }
  }
}
