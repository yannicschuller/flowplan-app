// MindfulnessSessionRecord is still marked experimental in connect-client 1.1.0; whether the phone's
// Health Connect takes it is asked at run time (FEATURE_MINDFULNESS_SESSION).
@file:OptIn(ExperimentalMindfulnessSessionApi::class)

package app.flowplan.health

import android.content.Context
import android.os.Build
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.feature.ExperimentalMindfulnessSessionApi
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.MindfulnessSessionRecord
import androidx.health.connect.client.records.metadata.Metadata
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.time.Instant
import java.time.ZoneId

/**
 * Focus sessions as mindful minutes in Health Connect (flowplan#1471, src/native/mindful.ts):
 * write only – the one permission Flowplan asks for is WRITE_MINDFULNESS, it never reads. The
 * person switches it on in the app's settings (off by default); Health Connect asks once.
 *
 * - availability(): "available", "unsupported" (this Health Connect knows no mindfulness
 *   sessions), "update" (Health Connect must be installed or updated) or "unavailable";
 * - permitted(): whether the write permission is granted;
 * - requestPermission(): Health Connect's own screen; answers whether it is granted afterwards;
 * - write(id, start, end, title): one session; the client id keeps it one record.
 */
class FlowplanHealthModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw IllegalStateException("No context")

  private var pendingPermission: Promise? = null

  private val permission = HealthPermission.getWritePermission(MindfulnessSessionRecord::class)

  private fun client(): HealthConnectClient? =
    if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) HealthConnectClient.getOrCreate(context) else null

  override fun definition() = ModuleDefinition {
    Name("FlowplanHealth")

    Function("availability") {
      when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> {
          val status = try {
            HealthConnectClient.getOrCreate(context).features.getFeatureStatus(HealthConnectFeatures.FEATURE_MINDFULNESS_SESSION)
          } catch (_: Exception) {
            HealthConnectFeatures.FEATURE_STATUS_UNAVAILABLE
          }
          if (status == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE) "available" else "unsupported"
        }
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
        else -> "unavailable"
      }
    }

    AsyncFunction("permitted") Coroutine { ->
      val client = client() ?: return@Coroutine false
      try {
        permission in client.permissionController.getGrantedPermissions()
      } catch (_: Exception) {
        false
      }
    }

    AsyncFunction("requestPermission") { promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.resolve(false)
      if (client() == null) return@AsyncFunction promise.resolve(false)
      // Android 14 and newer: health permissions are runtime permissions of the system. The
      // contract's intent there is only a placeholder for an ActivityResultRegistry, which
      // startActivityForResult cannot resolve (seen in the emulator: nothing opened), so they are
      // asked like any other runtime permission.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val permissions = appContext.permissions ?: return@AsyncFunction promise.resolve(false)
        permissions.askForPermissions({ result -> promise.resolve(result[permission]?.status == PermissionsStatus.GRANTED) }, permission)
        return@AsyncFunction
      }
      pendingPermission?.resolve(false)
      pendingPermission = promise
      try {
        val intent = PermissionController.createRequestPermissionResultContract().createIntent(activity, setOf(permission))
        activity.startActivityForResult(intent, REQUEST_PERMISSION)
      } catch (_: Exception) {
        pendingPermission = null
        promise.resolve(false)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST_PERMISSION) return@OnActivityResult
      val granted = try {
        PermissionController.createRequestPermissionResultContract().parseResult(payload.resultCode, payload.data)
      } catch (_: Exception) {
        emptySet()
      }
      pendingPermission?.resolve(permission in granted)
      pendingPermission = null
    }

    AsyncFunction("write") Coroutine { id: String, start: Double, end: Double, title: String ->
      val client = client() ?: return@Coroutine false
      if (end <= start) return@Coroutine false
      try {
        if (permission !in client.permissionController.getGrantedPermissions()) return@Coroutine false
        val startTime = Instant.ofEpochMilli(start.toLong())
        val endTime = Instant.ofEpochMilli(end.toLong())
        val zone = ZoneId.systemDefault().rules
        val record = MindfulnessSessionRecord(
          startTime = startTime,
          startZoneOffset = zone.getOffset(startTime),
          endTime = endTime,
          endZoneOffset = zone.getOffset(endTime),
          metadata = Metadata.manualEntry(clientRecordId = id.take(200)),
          mindfulnessSessionType = MindfulnessSessionRecord.MINDFULNESS_SESSION_TYPE_UNGUIDED,
          title = title.take(100).ifEmpty { null },
        )
        client.insertRecords(listOf(record))
        true
      } catch (_: Exception) {
        false
      }
    }
  }

  companion object {
    private const val REQUEST_PERMISSION = 0x4c31
  }
}
