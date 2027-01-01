package app.flowplan.calls

import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/**
 * The self-managed calls of Flowplan in Android's telecom framework (flowplan#955): one
 * Connection per call, ringing until answered, declined or 45 s passed. Its audio is the app's
 * own (WebRTC, VoIP mode); answering on a Bluetooth headset or in the car reaches the app as
 * onAnswer.
 */
class CallConnectionService : ConnectionService() {
  inner class FlowplanConnection(val key: String) : Connection() {
    init {
      connectionProperties = PROPERTY_SELF_MANAGED
      audioModeIsVoip = true
    }

    override fun onShowIncomingCallUi() {
      // Answered in the app before the system had this connection.
      if (CallRings.runs(key)) return answered()
      val ring = CallRings.ring(key) ?: return
      CallNotifications.showIncoming(applicationContext, ring)
    }

    override fun onAnswer() = CallRings.answer(applicationContext, key)

    override fun onAnswer(videoState: Int) = CallRings.answer(applicationContext, key)

    override fun onReject() = CallRings.decline(applicationContext, key)

    override fun onDisconnect() = CallRings.hangUp(applicationContext, key)

    override fun onAbort() = CallRings.hangUp(applicationContext, key)

    fun answered() {
      if (state != STATE_ACTIVE) setActive()
    }

    fun missed() = close(DisconnectCause(DisconnectCause.MISSED))

    fun declined() = close(DisconnectCause(DisconnectCause.REJECTED))

    fun ended() = close(DisconnectCause(DisconnectCause.LOCAL))

    private fun close(cause: DisconnectCause) {
      if (state == STATE_DISCONNECTED) return
      setDisconnected(cause)
      destroy()
    }
  }

  override fun onCreateIncomingConnection(account: PhoneAccountHandle?, request: ConnectionRequest): Connection {
    val key = request.extras?.getString("key") ?: return Connection.createFailedConnection(DisconnectCause(DisconnectCause.ERROR))
    val connection = FlowplanConnection(key)
    val ring = CallRings.ring(key)
    connection.setAddress(request.address, TelecomManager.PRESENTATION_ALLOWED)
    connection.setCallerDisplayName(ring?.by ?: "Flowplan", TelecomManager.PRESENTATION_ALLOWED)
    connection.setRinging()
    return if (CallRings.connect(connection)) connection else over()
  }

  override fun onCreateIncomingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest) {
    // Busy with another call the system will not put on hold: the notification alone.
    val key = request.extras?.getString("key") ?: return
    CallRings.ring(key)?.let { CallNotifications.showIncoming(applicationContext, it) }
  }

  override fun onCreateOutgoingConnection(account: PhoneAccountHandle?, request: ConnectionRequest): Connection {
    val extras = request.extras?.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS) ?: request.extras
    val key = extras?.getString("key") ?: return Connection.createFailedConnection(DisconnectCause(DisconnectCause.ERROR))
    val connection = FlowplanConnection(key)
    connection.setAddress(request.address, TelecomManager.PRESENTATION_ALLOWED)
    connection.setCallerDisplayName(extras.getString("title")?.ifEmpty { null } ?: "Flowplan", TelecomManager.PRESENTATION_ALLOWED)
    connection.setDialing()
    if (!CallRings.connect(connection)) return over()
    if (CallRings.runs(key)) connection.answered()
    return connection
  }

  // The call ended before the system had its connection.
  private fun over(): Connection = Connection.createFailedConnection(DisconnectCause(DisconnectCause.CANCELED))
}
