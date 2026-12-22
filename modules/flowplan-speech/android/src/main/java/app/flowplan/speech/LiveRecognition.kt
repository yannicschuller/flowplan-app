package app.flowplan.speech

import android.Manifest
import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.ModelDownloadListener
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Live recognition of the page's sound for window.FlowplanApp.speech (src/speech-bridge.ts;
 * docs/specs/device-captions.md in Flowplan, flowplan#1481): live captions, voice notes recorded in
 * the page and the own microphone of meeting recordings. The page hands its microphone as 16-bit
 * PCM, mono, 16 kHz; the app opens no microphone of its own.
 *
 * Only Android's on-device recognizer (createOnDeviceSpeechRecognizer, Android 13+), never the one
 * that may send audio to a server, fed through a pipe (EXTRA_AUDIO_SOURCE) as one segmented
 * session, like FileTranscription. Nothing is stored, logged or sent: the samples wait in memory
 * until the pipe takes them, and go with stop and cancel.
 *
 * One recognition at a time. Events go out through `emit` as
 * { id, type: "partial" | "final" | "error" | "end", text, code }.
 */
@TargetApi(Build.VERSION_CODES.TIRAMISU)
internal class LiveRecognition private constructor(
  private val context: Context,
  val id: String,
  private val language: String,
  private val purpose: String,
  private val emit: (Map<String, Any>) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  // The pipe the recognizer reads (source) and the one the writer fills (sink); new ones when the
  // recognizer ends a session by itself.
  private var source: ParcelFileDescriptor? = null
  @Volatile private var sink: ParcelFileDescriptor.AutoCloseOutputStream? = null
  private val queue = LinkedBlockingQueue<ByteArray>()
  @Volatile private var over = false
  @Volatile private var stopping = false
  private var ready: ((String?) -> Unit)? = null
  private var writer: Thread? = null
  private var lastPartial = ""
  private var partialAt = 0L

  companion object {
    private const val RATE = 16_000
    // The recognizer reads the pipe as fast as it is filled and drops what it cannot keep up with
    // (FileTranscription): the first ten seconds go at once, the rest at twice real time.
    private const val LEAD_MS = 10_000L
    private const val SPEED = 2L
    private const val READY_MS = 8_000L
    private val END = ByteArray(0)
    private var current: LiveRecognition? = null

    fun supported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

    fun permitted(context: Context) =
      context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** { available, reason?, audio: "page", languages: [{ tag, ready }] }; the permission is JavaScript's. */
    fun availability(context: Context, done: (Map<String, Any>) -> Unit) {
      fun no(reason: String) = done(mapOf("available" to false, "reason" to reason, "audio" to "page", "languages" to emptyList<Any>()))
      if (!supported()) return no("unsupported-os")
      val available = try {
        SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
      } catch (_: Exception) {
        false
      }
      if (!available) return no("device-not-eligible")
      support(context) { support ->
        if (support == null) return@support no("error")
        val languages = linkedMapOf<String, Boolean>()
        for (tag in support.installedOnDeviceLanguages) languages[tag] = true
        for (tag in support.pendingOnDeviceLanguages + support.supportedOnDeviceLanguages) if (tag !in languages) languages[tag] = false
        val list = languages.entries.take(200).map { mapOf("tag" to it.key, "ready" to it.value) }
        if (list.isEmpty()) no("device-not-eligible")
        else done(mapOf("available" to true, "audio" to "page", "languages" to list))
      }
    }

    /** What the on-device recognizer has (checkRecognitionSupport); null when it cannot say in time. */
    private fun support(context: Context, done: (RecognitionSupport?) -> Unit) {
      val main = Handler(Looper.getMainLooper())
      main.post {
        val recognizer = try {
          SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: Exception) {
          return@post done(null)
        }
        var finished = false
        val finish = { value: RecognitionSupport? ->
          if (!finished) {
            finished = true
            recognizer.destroy()
            done(value)
          }
        }
        try {
          recognizer.checkRecognitionSupport(freeForm(), context.mainExecutor, object : RecognitionSupportCallback {
            override fun onSupportResult(support: RecognitionSupport) = finish(support)
            override fun onError(error: Int) = finish(null)
          })
        } catch (_: Exception) {
          return@post finish(null)
        }
        main.postDelayed({ finish(null) }, 3_000L)
      }
    }

    /** Loads a language's model; done(null) once it is installed, else the contract's code. */
    fun download(context: Context, language: String, done: (String?) -> Unit) {
      if (!supported()) return done("unavailable")
      val main = Handler(Looper.getMainLooper())
      main.post {
        val recognizer = try {
          SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: Exception) {
          return@post done("unavailable")
        }
        var finished = false
        val finish = { error: String? ->
          if (!finished) {
            finished = true
            recognizer.destroy()
            done(error)
          }
        }
        val intent = freeForm().putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            recognizer.triggerModelDownload(intent, context.mainExecutor, object : ModelDownloadListener {
              override fun onProgress(completedPercent: Int) {}
              override fun onSuccess() = finish(null)
              // Waits for Wi-Fi or the charger: not now.
              override fun onScheduled() = finish("download")
              override fun onError(error: Int) = finish("download")
            })
          } else {
            // Android 13 says nothing back: the model is there once the recognizer lists it.
            recognizer.triggerModelDownload(intent)
            poll(context, language, SystemClock.elapsedRealtime() + 10 * 60_000L, finish)
          }
        } catch (_: Exception) {
          finish("download")
        }
      }
    }

    private fun poll(context: Context, language: String, until: Long, done: (String?) -> Unit) {
      Handler(Looper.getMainLooper()).postDelayed({
        support(context) { support ->
          when {
            support?.installedOnDeviceLanguages?.any { it.equals(language, ignoreCase = true) } == true -> done(null)
            SystemClock.elapsedRealtime() > until -> done("download")
            else -> poll(context, language, until, done)
          }
        }
      }, 2_000L)
    }

    private fun freeForm() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)

    /** Resolves (null) once the recognizer listens, else the contract's code. */
    fun start(context: Context, id: String, language: String, purpose: String, emit: (Map<String, Any>) -> Unit, done: (String?) -> Unit) {
      Handler(Looper.getMainLooper()).post {
        if (!supported()) return@post done("unavailable")
        if (current != null) return@post done("busy")
        if (!permitted(context)) return@post done("permission")
        val job = LiveRecognition(context, id, language, purpose, emit)
        current = job
        job.ready = done
        job.begin()
      }
    }

    fun audio(id: String, base64: String) {
      val job = current ?: return
      if (job.id != id || job.over || job.stopping) return
      val bytes = try {
        Base64.decode(base64, Base64.NO_WRAP)
      } catch (_: IllegalArgumentException) {
        return
      }
      if (bytes.size >= 2) job.queue.offer(if (bytes.size % 2 == 0) bytes else bytes.copyOf(bytes.size - 1))
    }

    fun stop(id: String) {
      Handler(Looper.getMainLooper()).post {
        val job = current ?: return@post
        if (job.id == id) job.stop()
      }
    }

    fun cancel(id: String) {
      Handler(Looper.getMainLooper()).post {
        val job = current ?: return@post
        if (job.id == id) job.close()
      }
    }
  }

  private fun begin() {
    main.postDelayed({ ready?.let { fail("unavailable") } }, READY_MS)
    if (!listen()) return
    writer = Thread({ write() }, "flowplan-speech-live").also { it.start() }
  }

  /** A new session on a new pipe (the first, or after the recognizer ended one by itself). */
  private fun listen(): Boolean {
    val pipe = try {
      ParcelFileDescriptor.createPipe()
    } catch (_: IOException) {
      fail("error")
      return false
    }
    val speech = try {
      SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    } catch (_: Exception) {
      pipe.forEach { it.close() }
      fail("unavailable")
      return false
    }
    recognizer?.destroy()
    source?.close()
    recognizer = speech
    source = pipe[0]
    val old = sink
    sink = ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])
    try {
      old?.close()
    } catch (_: IOException) {}
    speech.setRecognitionListener(listener)
    val intent = freeForm()
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
      .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
      .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      .putExtra(
        RecognizerIntent.EXTRA_ENABLE_FORMATTING,
        if (purpose == "captions") RecognizerIntent.FORMATTING_OPTIMIZE_LATENCY else RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY,
      )
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
      .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
    return try {
      speech.startListening(intent)
      true
    } catch (_: Exception) {
      fail("unavailable")
      false
    }
  }

  /** Off the main thread: the page's samples into the pipe, paced like FileTranscription. */
  private fun write() {
    var firstWrite = 0L
    var writtenMs = 0L
    try {
      while (!over) {
        val chunk = queue.poll(200, TimeUnit.MILLISECONDS) ?: continue
        if (chunk === END) break
        if (firstWrite == 0L) firstWrite = SystemClock.elapsedRealtime()
        val due = firstWrite + (writtenMs - LEAD_MS) / SPEED
        while (!over && !stopping) {
          val wait = due - SystemClock.elapsedRealtime()
          if (wait <= 0) break
          Thread.sleep(minOf(wait, 100L))
        }
        if (over) break
        try {
          // Blocks while the recognizer has not read the pipe yet.
          sink?.write(chunk)
        } catch (_: IOException) {
          // The session ended under it: the next one takes the following samples.
        }
        writtenMs += chunk.size / 2 * 1000L / RATE
      }
    } catch (_: InterruptedException) {
    }
    // The end of the sound ends the recognizer's session: its last segment, then the end.
    try {
      sink?.close()
    } catch (_: IOException) {}
  }

  private val listener = object : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) {
      val done = ready ?: return
      ready = null
      done(null)
    }

    override fun onPartialResults(partialResults: Bundle?) {
      val text = first(partialResults) ?: return
      if (text == lastPartial || over) return
      val now = SystemClock.elapsedRealtime()
      if (now - partialAt < 100) return
      partialAt = now
      lastPartial = text
      emit(mapOf("id" to id, "type" to "partial", "text" to text))
    }

    override fun onSegmentResults(results: Bundle) {
      lastPartial = ""
      val text = first(results) ?: return
      if (!over) emit(mapOf("id" to id, "type" to "final", "text" to text))
    }

    override fun onResults(results: Bundle) {
      onSegmentResults(results)
      ended()
    }

    override fun onEndOfSegmentedSession() = ended()

    override fun onError(error: Int) {
      when (error) {
        // Nothing (more) was said in this session: it goes on with the next.
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> ended()
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> fail("permission")
        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED -> fail("language")
        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> fail("download")
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> fail("busy")
        SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> fail("interrupted")
        else -> fail("error")
      }
    }

    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  private fun first(bundle: Bundle?) =
    bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }

  /** A session is over: after stop the recognition is, else the next session takes the sound. */
  private fun ended() {
    if (over) return
    if (stopping) {
      close()
      emit(mapOf("id" to id, "type" to "end"))
      return
    }
    // Still before start resolved: it listened, and goes on.
    ready?.let {
      ready = null
      it(null)
    }
    listen()
  }

  private fun stop() {
    if (over || stopping) return
    stopping = true
    queue.offer(END)
    // The page waits 15 s at most.
    main.postDelayed({
      if (!over) {
        close()
        emit(mapOf("id" to id, "type" to "end"))
      }
    }, 13_000L)
  }

  /** Before start resolved its promise rejects; after it, the page hears the error. */
  private fun fail(code: String) {
    if (over) return
    val done = ready
    ready = null
    close()
    if (done != null) done(code) else emit(mapOf("id" to id, "type" to "error", "code" to code))
  }

  /** At once and once: the recognizer, the pipes, the samples and the job go. A start still waiting fails. */
  private fun close() {
    if (over) return
    over = true
    val waiting = ready
    ready = null
    main.removeCallbacksAndMessages(null)
    queue.clear()
    writer?.interrupt()
    writer = null
    try {
      recognizer?.destroy()
    } catch (_: Exception) {}
    recognizer = null
    try {
      source?.close()
    } catch (_: IOException) {}
    source = null
    try {
      sink?.close()
    } catch (_: IOException) {}
    sink = null
    if (current === this) current = null
    waiting?.invoke("error")
  }
}
