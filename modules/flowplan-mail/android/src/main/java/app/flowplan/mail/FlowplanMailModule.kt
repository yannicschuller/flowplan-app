package app.flowplan.mail

import android.os.SystemClock
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.security.cert.CertificateException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import kotlin.concurrent.thread
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A TLS socket for the background mail check (src/native/mail-watch.ts): implicit TLS only
 * (IMAP on 993), the platform's certificate check and host name verification, TLS 1.2 at least.
 * The IMAP conversation itself is TypeScript (src/mail-imap.ts); this module only moves bytes
 * (base64 both ways). The host is resolved here and every address must be public – no loopback,
 * private, link-local or other special ranges (as the instance's mail relay,
 * lib/mail-relay-filter.ts in Flowplan) – and the connection goes to exactly a checked address.
 */
class FlowplanMailModule : Module() {
  private val sockets = ConcurrentHashMap<String, SSLSocket>()

  override fun definition() = ModuleDefinition {
    Name("FlowplanMail")

    AsyncFunction("open") Coroutine { host: String, port: Int, timeoutMs: Int ->
      withContext(Dispatchers.IO) { open(host, port, timeoutMs) }
    }

    AsyncFunction("write") Coroutine { id: String, base64: String ->
      withContext(Dispatchers.IO) {
        val socket = sockets[id] ?: throw MailException("ERR_MAIL_CLOSED", "closed")
        try {
          socket.outputStream.write(Base64.decode(base64, Base64.NO_WRAP))
          socket.outputStream.flush()
        } catch (e: Exception) {
          close(id)
          throw MailException("ERR_MAIL_WRITE", e.javaClass.simpleName)
        }
      }
    }

    // A chunk of what the server sent (base64), or null once it closed.
    AsyncFunction("read") Coroutine { id: String, timeoutMs: Int ->
      withContext(Dispatchers.IO) {
        val socket = sockets[id] ?: return@withContext null
        val buffer = ByteArray(65536)
        try {
          socket.soTimeout = timeoutMs.coerceIn(1000, 120000)
          val n = socket.inputStream.read(buffer)
          if (n < 0) {
            close(id)
            null
          } else Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP)
        } catch (e: SocketTimeoutException) {
          close(id)
          throw MailException("ERR_MAIL_TIMEOUT", "timeout")
        } catch (e: Exception) {
          close(id)
          throw MailException("ERR_MAIL_READ", e.javaClass.simpleName)
        }
      }
    }

    // Off the JavaScript thread: closing TLS writes to the network.
    Function("close") { id: String ->
      thread(name = "flowplan-mail-close") { close(id) }
      Unit
    }

    // The app reloads or ends: no connection stays behind.
    OnDestroy {
      val open = sockets.keys.toList()
      if (open.isNotEmpty()) thread(name = "flowplan-mail-close") { open.forEach { close(it) } }
    }
  }

  private fun close(id: String) {
    try {
      sockets.remove(id)?.close()
    } catch (_: Exception) {}
  }

  private fun open(host: String, port: Int, timeoutMs: Int): String {
    if (port <= 0 || port > 65535) throw MailException("ERR_MAIL_BAD_REQUEST", "port")
    val addresses = try {
      InetAddress.getAllByName(host).toList()
    } catch (e: Exception) {
      throw MailException("ERR_MAIL_DNS", "dns")
    }
    if (addresses.isEmpty() || addresses.any { !isPublic(it) }) throw MailException("ERR_MAIL_HOST_PRIVATE", "host")
    val timeout = timeoutMs.coerceIn(1000, 60000)
    // One time limit for all the addresses together.
    val until = SystemClock.elapsedRealtime() + timeout
    var last: Exception? = null
    for (address in addresses) {
      val left = (until - SystemClock.elapsedRealtime()).toInt()
      if (left <= 0) {
        last = last ?: SocketTimeoutException()
        break
      }
      val plain = Socket()
      try {
        plain.connect(InetSocketAddress(address, port), left)
        plain.soTimeout = left
        // The host name for SNI and the certificate check, the checked address for the connection.
        val socket = (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(plain, host, port, true) as SSLSocket
        socket.soTimeout = left
        socket.enabledProtocols = socket.supportedProtocols.filter { it == "TLSv1.2" || it == "TLSv1.3" }.toTypedArray()
        val parameters = socket.sslParameters
        parameters.endpointIdentificationAlgorithm = "HTTPS"
        socket.sslParameters = parameters
        socket.startHandshake()
        if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, socket.session)) {
          socket.close()
          throw MailException("ERR_MAIL_CERTIFICATE", "certificate")
        }
        val id = UUID.randomUUID().toString()
        sockets[id] = socket
        return id
      } catch (e: MailException) {
        throw e
      } catch (e: Exception) {
        last = e
        try {
          plain.close()
        } catch (_: Exception) {}
      }
    }
    val code = when {
      last is SocketTimeoutException -> "ERR_MAIL_TIMEOUT"
      certificateRefused(last) -> "ERR_MAIL_CERTIFICATE"
      else -> "ERR_MAIL_CONNECT"
    }
    throw MailException(code, last?.javaClass?.simpleName ?: "connect")
  }

  private fun certificateRefused(error: Throwable?): Boolean =
    generateSequence(error) { it.cause }.take(10).any { it is CertificateException || it is SSLPeerUnverifiedException }

  // IPv4 outside the special-purpose blocks, IPv6 only global unicast; IPv4-mapped addresses, and
  // those a mobile network without IPv4 makes of one (NAT64, 64:ff9b::/96), as the IPv4 address
  // they carry.
  private fun isPublic(address: InetAddress): Boolean {
    if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress || address.isMulticastAddress) return false
    val b = address.address.map { it.toInt() and 0xff }
    if (address is Inet4Address) return isPublicV4(b)
    if (address is Inet6Address && b.size == 16) {
      if (b.subList(0, 10).all { it == 0 } && b[10] == 0xff && b[11] == 0xff) return isPublicV4(b.subList(12, 16))
      if (b.subList(0, 12) == NAT64) return isPublicV4(b.subList(12, 16))
      if ((b[0] and 0xe0) != 0x20) return false
      if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8) return false
      if (b[0] == 0x20 && b[1] == 0x01 && b[2] < 0x02) return false
      if (b[0] == 0x20 && b[1] == 0x02) return false
      if (b[0] == 0x3f && b[1] == 0xff && (b[2] and 0xf0) == 0) return false
      return true
    }
    return false
  }

  private fun isPublicV4(b: List<Int>): Boolean {
    if (b.size != 4) return false
    val (x, y, z) = Triple(b[0], b[1], b[2])
    if (x == 0 || x == 10 || x == 127 || x >= 224) return false
    if (x == 100 && y in 64..127) return false
    if (x == 169 && y == 254) return false
    if (x == 172 && y in 16..31) return false
    if (x == 192 && y == 168) return false
    if (x == 192 && y == 0 && (z == 0 || z == 2)) return false
    if (x == 192 && y == 88 && z == 99) return false
    if (x == 198 && (y == 18 || y == 19)) return false
    if (x == 198 && y == 51 && z == 100) return false
    if (x == 203 && y == 0 && z == 113) return false
    return true
  }
}

private val NAT64 = listOf(0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0)

class MailException(code: String, message: String) : CodedException(code, message, null)
