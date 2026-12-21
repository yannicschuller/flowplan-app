package app.flowplan.ink

import android.net.ConnectivityManager
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.vision.digitalink.DigitalInkRecognition
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModel
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModelIdentifier
import com.google.mlkit.vision.digitalink.DigitalInkRecognizer
import com.google.mlkit.vision.digitalink.DigitalInkRecognizerOptions
import com.google.mlkit.vision.digitalink.Ink
import com.google.mlkit.vision.digitalink.RecognitionContext
import com.google.mlkit.vision.digitalink.WritingArea
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Handwriting recognition for the page's ink on Android (README → Handwriting): ML Kit Digital
 * Ink Recognition reads the strokes on the device, nothing of them leaves the phone. The page
 * asks through window.FlowplanApp.recognizeInk (src/ink-bridge.ts); src/index.ts groups the
 * strokes into lines (ink.ts inkLineGroups) – ML Kit reads one line at a time and gives no
 * boxes – and this module reads each line with the model of the first of the phone's languages
 * ML Kit has one for (English otherwise). The model (about 25 MB) is downloaded once, on the
 * first recognition in that language; only the model comes from Google, the ink stays here.
 *
 * The answer is the same as from iOS: { lines: [{ text, box }] }. Recognitions run one after
 * the other on one background thread; a newer request for the same id cancels the older one
 * (ERR_INK_CANCELLED).
 */
class FlowplanInkModule : Module() {
  private val worker = Executors.newSingleThreadExecutor()
  private val latest = ConcurrentHashMap<String, Long>()
  private val tickets = AtomicLong()

  // One recogniser per model, made on the worker thread only.
  private val recognizers = HashMap<String, DigitalInkRecognizer>()

  override fun definition() = ModuleDefinition {
    Name("FlowplanInk")

    // The library is part of the app; whether a model can be had is known at the first request.
    Function("isAvailable") { true }

    // json: { id, width, height, languages: [tag], lines: [{ box, strokes: [[x0, y0, …]] }] }
    // (modules/flowplan-ink/src/ink.ts androidInkPayload). Answers { lines: [{ text, box }] }.
    AsyncFunction("recognize") { json: String, promise: Promise ->
      val request = try {
        JSONObject(json)
      } catch (error: Exception) {
        return@AsyncFunction promise.reject("ERR_INK_REQUEST", "invalid", null)
      }
      val id = request.optString("id", "")
      if (id.isEmpty() || id.length > 100) return@AsyncFunction promise.reject("ERR_INK_REQUEST", "invalid", null)
      val ticket = tickets.incrementAndGet()
      latest[id] = ticket
      worker.execute {
        try {
          val lines = recognize(request) { latest[id] != ticket }
          if (lines == null) promise.reject("ERR_INK_CANCELLED", "cancelled", null) else promise.resolve(mapOf("lines" to lines))
        } catch (error: Exception) {
          promise.reject("ERR_INK_FAILED", error.message ?: "failed", null)
        } finally {
          latest.remove(id, ticket)
        }
      }
    }

    OnDestroy {
      worker.execute {
        recognizers.values.forEach { runCatching { it.close() } }
        recognizers.clear()
      }
      worker.shutdown()
    }
  }

  // The lines read, or null when a newer request replaced this one.
  private fun recognize(request: JSONObject, cancelled: () -> Boolean): List<Map<String, Any>>? {
    val lines = request.optJSONArray("lines") ?: JSONArray()
    if (lines.length() == 0) return emptyList()
    val recognizer = recognizer(model(languages(request.optJSONArray("languages"))))
    val result = ArrayList<Map<String, Any>>()
    for (index in 0 until minOf(lines.length(), MAX_LINES)) {
      if (cancelled()) return null
      val line = lines.optJSONObject(index) ?: continue
      val box = line.optJSONArray("box") ?: continue
      if (box.length() != 4) continue
      val (x, y, w, h) = List(4) { box.optDouble(it) }
      if (!x.isFinite() || !y.isFinite() || !w.isFinite() || !h.isFinite()) continue
      val ink = ink(line.optJSONArray("strokes") ?: continue, x.toFloat(), y.toFloat()) ?: continue
      val context = RecognitionContext.builder()
        .setPreContext("")
        .setWritingArea(WritingArea(maxOf(w, 1.0).toFloat(), maxOf(h, 1.0).toFloat()))
        .build()
      val answer = Tasks.await(recognizer.recognize(ink, context), RECOGNIZE_SECONDS, TimeUnit.SECONDS)
      val text = answer.candidates.firstOrNull()?.text?.trim().orEmpty()
      if (text.isNotEmpty()) result.add(mapOf("text" to text, "box" to listOf(x, y, w, h)))
    }
    return if (cancelled()) null else result
  }

  // The strokes of a line, moved to the line's own origin (its writing area).
  private fun ink(strokes: JSONArray, originX: Float, originY: Float): Ink? {
    val builder = Ink.builder()
    var count = 0
    for (s in 0 until strokes.length()) {
      val flat = strokes.optJSONArray(s) ?: continue
      val stroke = Ink.Stroke.builder()
      var points = 0
      var i = 0
      while (i + 1 < flat.length()) {
        val px = flat.optDouble(i)
        val py = flat.optDouble(i + 1)
        i += 2
        if (!px.isFinite() || !py.isFinite()) continue
        stroke.addPoint(Ink.Point.create(px.toFloat() - originX, py.toFloat() - originY))
        points++
      }
      if (points > 0) {
        builder.addStroke(stroke.build())
        count++
      }
    }
    return if (count > 0) builder.build() else null
  }

  private fun languages(list: JSONArray?): List<String> {
    val tags = ArrayList<String>()
    if (list != null) for (i in 0 until list.length()) list.optString(i, "").takeIf { it.isNotEmpty() }?.let(tags::add)
    tags.add("en-US")
    return tags
  }

  // The first of the languages ML Kit has a handwriting model for: the tag itself, else a
  // model of the same language (de-AT → de-DE).
  private fun model(tags: List<String>): DigitalInkRecognitionModel {
    val all = runCatching { DigitalInkRecognitionModelIdentifier.allModelIdentifiers() }.getOrDefault(emptySet())
    for (tag in tags) {
      val exact = runCatching { DigitalInkRecognitionModelIdentifier.fromLanguageTag(tag) }.getOrNull()
      val language = tag.substringBefore('-').lowercase()
      val identifier = exact ?: all.firstOrNull { it.languageSubtag.equals(language, ignoreCase = true) && it.languageTag.count { c -> c == '-' } <= 1 }
      if (identifier != null) return DigitalInkRecognitionModel.builder(identifier).build()
    }
    throw IllegalStateException("No handwriting model")
  }

  // The recogniser for a model, after downloading the model when it is not there yet.
  private fun recognizer(model: DigitalInkRecognitionModel): DigitalInkRecognizer {
    val key = model.modelIdentifier.languageTag
    recognizers[key]?.let { return it }
    val manager = RemoteModelManager.getInstance()
    val downloaded = Tasks.await(manager.isModelDownloaded(model), CHECK_SECONDS, TimeUnit.SECONDS)
    if (downloaded != true) {
      // Without a network ML Kit's download waits for one instead of failing, and the requests
      // behind this one would wait with it.
      if (!online()) throw IllegalStateException("The handwriting model is not downloaded yet and there is no network")
      Tasks.await(manager.download(model, DownloadConditions.Builder().build()), DOWNLOAD_SECONDS, TimeUnit.SECONDS)
    }
    val recognizer = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model).build())
    recognizers[key] = recognizer
    return recognizer
  }

  // Unknown counts as online: the download's own time limit holds then.
  private fun online(): Boolean {
    val manager = appContext.reactContext?.getSystemService(ConnectivityManager::class.java) ?: return true
    return runCatching { manager.activeNetwork != null }.getOrDefault(true)
  }

  private companion object {
    const val MAX_LINES = 500
    // The first check of a run also sets up ML Kit's model store, seconds on a slow phone.
    const val CHECK_SECONDS = 30L
    const val DOWNLOAD_SECONDS = 120L
    const val RECOGNIZE_SECONDS = 15L
  }
}
