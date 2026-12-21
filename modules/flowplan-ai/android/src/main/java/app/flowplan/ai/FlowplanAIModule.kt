package app.flowplan.ai

import android.os.SystemClock
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.common.GenAiException.ErrorCode
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The on-device model on Android for the page's light AI actions (README → On-device AI): Gemini
 * Nano through ML Kit's GenAI Prompt API, on phones whose AICore has it. The page asks through
 * window.FlowplanApp.ai (src/bridge-script.ts, src/ai-bridge.ts checks every request) – the same
 * contract as on iOS – and nothing of the text leaves the device.
 *
 * - availability: AICore's status – available; downloadable or downloading → "model-not-ready"
 *   (a download is started once, AICore keeps it for every app); unavailable, or no AICore at
 *   all → "device-not-eligible".
 * - generate / stream: one request at a time, another one meanwhile is "busy"; the instructions
 *   go in front of the prompt (the Prompt API takes one text). A schema never reaches this side:
 *   src/guided.ts puts it into the instructions and checks the answer. The streamed text goes
 *   out as "onChunk" (the text so far) at most every 60 ms.
 * - Errors are ERR_AI_<CODE> like on iOS (code() maps GenAiException's).
 */
class FlowplanAIModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val lock = Any()
  private var running: Pair<String, Job>? = null
  private val downloading = AtomicBoolean(false)
  private var client: GenerativeModel? = null

  private fun model(): GenerativeModel = synchronized(lock) { client ?: Generation.getClient().also { client = it } }

  override fun definition() = ModuleDefinition {
    Name("FlowplanAI")

    // { id, text }: the answer so far while stream runs.
    Events("onChunk")

    // { available, reason? } (modules/flowplan-ai/src/ai.ts). No languages: AICore does not
    // list them, so the page offers the model in every language.
    AsyncFunction("availability") { promise: Promise ->
      scope.launch { promise.resolve(availability()) }
    }

    // json: { id, instructions?, prompt, temperature?, maxTokens? } (ai.ts aiPayload). Answers
    // { text }.
    AsyncFunction("generate") { json: String, promise: Promise ->
      respondTo(json, promise, streaming = false)
    }

    // The same; the text so far goes out as "onChunk".
    AsyncFunction("stream") { json: String, promise: Promise ->
      respondTo(json, promise, streaming = true)
    }

    // Stops the request with this id (it rejects with ERR_AI_CANCELLED).
    Function("cancel") { id: String ->
      val job = synchronized(lock) { running?.takeIf { it.first == id }?.second }
      job?.cancel()
    }

    OnDestroy {
      scope.cancel()
      synchronized(lock) {
        runCatching { (client as? AutoCloseable)?.close() }
        client = null
      }
    }
  }

  private suspend fun availability(): Map<String, Any> {
    val status = try {
      model().checkStatus()
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      return mapOf("available" to false, "reason" to "device-not-eligible")
    }
    return when (status) {
      FeatureStatus.AVAILABLE -> mapOf("available" to true)
      FeatureStatus.DOWNLOADABLE -> {
        download()
        mapOf("available" to false, "reason" to "model-not-ready")
      }
      FeatureStatus.DOWNLOADING -> mapOf("available" to false, "reason" to "model-not-ready")
      else -> mapOf("available" to false, "reason" to "device-not-eligible")
    }
  }

  // Asks AICore for the model once per run of the app; it keeps downloading on its own.
  private fun download() {
    if (!downloading.compareAndSet(false, true)) return
    scope.launch {
      try {
        model().download().collect { }
      } catch (error: Exception) {
        if (error is CancellationException) throw error
        downloading.set(false)
      }
    }
  }

  @OptIn(DelicateCoroutinesApi::class)
  private fun respondTo(json: String, promise: Promise, streaming: Boolean) {
    val request = Request.parse(json) ?: return promise.reject("ERR_AI_ERROR", "Invalid request.", null)
    if (request.text.length > MAX_INPUT_CHARS) return promise.reject("ERR_AI_CONTEXT_TOO_LONG", "The text is too long for the on-device model.", null)
    synchronized(lock) {
      if (running != null) return promise.reject("ERR_AI_BUSY", "Another request is running.", null)
      // ATOMIC: the body runs even when cancel comes before it was started, so the promise is
      // always answered and the next request never finds a dead one "running".
      val job = scope.launch(start = CoroutineStart.ATOMIC) {
        try {
          val text = respond(request, streaming)
          promise.resolve(mapOf("text" to text))
        } catch (error: Throwable) {
          val code = if (error is CancellationException) "cancelled" else code(error)
          promise.reject("ERR_AI_" + code.uppercase().replace('-', '_'), error.message ?: code, null)
        } finally {
          synchronized(lock) { if (running?.first == request.id) running = null }
        }
      }
      running = request.id to job
    }
  }

  private suspend fun respond(request: Request, streaming: Boolean): String {
    val tokens = request.maxTokens
    return try {
      generate(request, streaming, tokens)
    } catch (error: Exception) {
      // A response length above what this version of the model takes (the Prompt API's limit is
      // not the same in every version): once more with 256 tokens.
      if (error is CancellationException || tokens == null || tokens <= SAFE_OUTPUT_TOKENS || code(error) != "error") throw error
      generate(request, streaming, SAFE_OUTPUT_TOKENS)
    }
  }

  private suspend fun generate(request: Request, streaming: Boolean, tokens: Int?): String {
    val content = generateContentRequest(TextPart(request.text)) {
      request.temperature?.let { temperature = it }
      tokens?.let { maxOutputTokens = it }
    }
    if (!streaming) return model().generateContent(content).candidates.firstOrNull()?.text.orEmpty()
    val text = StringBuilder()
    var sent = 0L
    model().generateContentStream(content).collect { chunk ->
      text.append(chunk.candidates.firstOrNull()?.text.orEmpty())
      val now = SystemClock.elapsedRealtime()
      if (now - sent >= CHUNK_INTERVAL_MS) {
        sent = now
        sendEvent("onChunk", mapOf("id" to request.id, "text" to text.toString()))
      }
    }
    return text.toString()
  }

  // The library's constants, not their names by reflection: R8 renames and removes those in
  // release builds. The three "guardrail" codes are ML Kit's policy checks of the request and
  // of the answer – the page must not hand such a text to the server.
  private fun code(error: Throwable): String = when ((error as? GenAiException)?.errorCode) {
    ErrorCode.CANCELLED -> "cancelled"
    ErrorCode.REQUEST_TOO_LARGE -> "context-too-long"
    ErrorCode.BUSY, ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED, ErrorCode.BACKGROUND_USE_BLOCKED -> "busy"
    ErrorCode.REQUEST_PROCESSING_ERROR, ErrorCode.RESPONSE_PROCESSING_ERROR, ErrorCode.RESPONSE_GENERATION_ERROR -> "guardrail"
    ErrorCode.NOT_AVAILABLE, ErrorCode.NEEDS_SYSTEM_UPDATE, ErrorCode.AICORE_INCOMPATIBLE -> "unavailable"
    else -> "error"
  }

  private class Request(val id: String, val text: String, val temperature: Float?, val maxTokens: Int?) {
    companion object {
      fun parse(json: String): Request? {
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val id = o.optString("id", "")
        val prompt = o.optString("prompt", "")
        if (id.isEmpty() || id.length > 100 || prompt.isBlank() || prompt.length > 40_000) return null
        val instructions = o.optString("instructions", "")
        if (instructions.length > 8_000) return null
        val temperature = o.optDouble("temperature").takeIf { it.isFinite() }?.coerceIn(0.0, 1.0)?.toFloat()
        val tokens = o.optDouble("maxTokens").takeIf { it.isFinite() }?.coerceIn(1.0, 4096.0)?.toInt()
        val text = if (instructions.isBlank()) prompt else "$instructions\n\n$prompt"
        return Request(id, text, temperature, tokens)
      }
    }
  }

  private companion object {
    // Gemini Nano takes about 4000 tokens of input; the page keeps its texts below this already.
    const val MAX_INPUT_CHARS = 12_000
    const val SAFE_OUTPUT_TOKENS = 256
    const val CHUNK_INTERVAL_MS = 60L
  }
}
