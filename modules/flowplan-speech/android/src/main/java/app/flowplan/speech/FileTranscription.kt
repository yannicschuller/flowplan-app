package app.flowplan.speech

import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * One recording turned into text on the device (Android 13+): the AAC file is decoded to PCM on a
 * thread of its own and fed through a pipe to the on-device recognizer (EXTRA_AUDIO_SOURCE) as one
 * segmented session that ends with the audio. Nothing is written to disk and nothing goes to a
 * server. Kept alive (with its recognizer) until it is done, like FPTranscription on iOS.
 */
@TargetApi(Build.VERSION_CODES.TIRAMISU)
internal class FileTranscription private constructor(
  private val context: Context,
  private val file: File,
  private val language: String?,
  // The seconds of the recording the recognizer has, on the main thread.
  private val moved: (Long) -> Unit,
  private val done: (Map<String, Any>?, String?) -> Unit,
) {
  private val id = UUID.randomUUID().toString()
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var source: ParcelFileDescriptor? = null
  private val segments = mutableListOf<String>()
  @Volatile private var finished = false

  companion object {
    // Half an hour of recording (VoiceNote.tsx MAX_MINUTES) and some time to spare.
    private const val TIMEOUT_MS = 40L * 60_000L
    private const val DEQUEUE_US = 10_000L
    // How fast the recognizer gets the audio. It reads the pipe as fast as it is filled and
    // silently drops what it cannot keep up with: of a 107 s note fed at once 18 of 30 sentences
    // were missing, at 8 times real time 12, at 4 times none. So the first seconds go at once
    // (a short note is text right away), the rest at twice real time.
    private const val LEAD_MS = 10_000L
    private const val SPEED = 2L
    private val running = mutableMapOf<String, FileTranscription>()

    fun start(context: Context, file: File, language: String?, moved: (Long) -> Unit, done: (Map<String, Any>?, String?) -> Unit) {
      val job = FileTranscription(context, file, language, moved, done)
      Handler(Looper.getMainLooper()).post {
        running[job.id] = job
        job.begin()
      }
    }

    fun cancel() {
      Handler(Looper.getMainLooper()).post {
        for (job in running.values.toList()) job.finish(null, "cancelled")
      }
    }
  }

  private fun begin() {
    val pipe = try {
      ParcelFileDescriptor.createPipe()
    } catch (_: IOException) {
      return finish(null, "unavailable")
    }
    source = pipe[0]
    main.postDelayed({ finish(text(), null) }, TIMEOUT_MS)
    // The recognizer starts once the decoder says what it puts out (rate, channels, encoding).
    Thread({ decode(pipe[1]) }, "flowplan-speech-decode").start()
  }

  /** Off the main thread: the file's audio track as raw PCM into the pipe. */
  private fun decode(sink: ParcelFileDescriptor) {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    val out = ParcelFileDescriptor.AutoCloseOutputStream(sink)
    try {
      extractor.setDataSource(file.path)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      }
      if (track == null) {
        main.post { finish(null, "unavailable") }
        return
      }
      extractor.selectTrack(track)
      val input = extractor.getTrackFormat(track)
      val decoder = MediaCodec.createDecoderByType(input.getString(MediaFormat.KEY_MIME)!!)
      codec = decoder
      decoder.configure(input, null, null, 0)
      decoder.start()
      val info = MediaCodec.BufferInfo()
      var inputDone = false
      var started = false
      var firstWrite = 0L
      var second = 0L
      var chunk = ByteArray(0)
      while (!finished) {
        if (!inputDone) {
          val index = decoder.dequeueInputBuffer(DEQUEUE_US)
          if (index >= 0) {
            val buffer = decoder.getInputBuffer(index)!!
            val size = extractor.readSampleData(buffer, 0)
            if (size < 0) {
              decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              decoder.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val index = decoder.dequeueOutputBuffer(info, DEQUEUE_US)
        if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED || (index >= 0 && !started)) {
          if (!started) {
            started = true
            val format = decoder.outputFormat
            main.post { listen(format) }
          }
        }
        if (index >= 0) {
          if (info.size > 0) {
            val buffer = decoder.getOutputBuffer(index)!!
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            if (chunk.size < info.size) chunk = ByteArray(info.size)
            buffer.get(chunk, 0, info.size)
            if (firstWrite == 0L) firstWrite = SystemClock.elapsedRealtime()
            val due = firstWrite + (info.presentationTimeUs / 1000 - LEAD_MS) / SPEED
            // In short steps, so a job that ended meanwhile lets go of the file.
            while (!finished) {
              val wait = due - SystemClock.elapsedRealtime()
              if (wait <= 0) break
              Thread.sleep(minOf(wait, 200L))
            }
            // Blocks while the recognizer has not read the pipe yet; fails once it closed it.
            out.write(chunk, 0, info.size)
            val through = info.presentationTimeUs / 1_000_000L
            if (through > second) {
              second = through
              main.post { if (!finished) moved(through) }
            }
          }
          decoder.releaseOutputBuffer(index, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
        }
      }
      if (!started) main.post { finish(null, "unavailable") }
    } catch (_: IOException) {
      // The recognizer stopped reading (done or failed): its callbacks say how it ended.
    } catch (_: Exception) {
      main.post { finish(null, "unavailable") }
    } finally {
      try {
        codec?.stop()
      } catch (_: Exception) {}
      codec?.release()
      extractor.release()
      // The end of the audio ends the recognizer's session.
      try {
        out.close()
      } catch (_: IOException) {}
    }
  }

  private fun listen(format: MediaFormat) {
    if (finished) return
    val pipe = source ?: return finish(null, "unavailable")
    val speech = try {
      SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    } catch (_: Exception) {
      return finish(null, "unavailable")
    }
    recognizer = speech
    speech.setRecognitionListener(listener)
    val encoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
      .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
      .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      .putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, encoding)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, format.getInteger(MediaFormat.KEY_SAMPLE_RATE))
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT))
      // One session for the whole file: results per segment until the audio ends.
      .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
    language?.let { intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, it) }
    try {
      speech.startListening(intent)
    } catch (_: Exception) {
      finish(null, "unavailable")
    }
  }

  private val listener = object : RecognitionListener {
    override fun onSegmentResults(results: Bundle) {
      add(results)
    }

    override fun onEndOfSegmentedSession() {
      finish(text(), null)
    }

    override fun onResults(results: Bundle) {
      add(results)
      finish(text(), null)
    }

    override fun onError(error: Int) {
      when (error) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> finish(null, "denied")
        // Nothing (more) was said: what was recognised so far, possibly nothing.
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> finish(text(), null)
        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> finish(null, "unavailable")
        else -> if (segments.isNotEmpty()) finish(text(), null) else finish(null, "Speech recognition error $error")
      }
    }

    override fun onReadyForSpeech(params: Bundle?) {}
    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onPartialResults(partialResults: Bundle?) {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  private fun add(results: Bundle) {
    results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let { segments.add(it) }
  }

  private fun text(): Map<String, Any> = mapOf("text" to segments.joinToString(" "), "words" to emptyList<Any>())

  /** On the main thread, once: the recognizer, the pipe and the job go. */
  private fun finish(result: Map<String, Any>?, error: String?) {
    if (finished) return
    finished = true
    main.removeCallbacksAndMessages(null)
    try {
      recognizer?.destroy()
    } catch (_: Exception) {}
    recognizer = null
    try {
      source?.close()
    } catch (_: IOException) {}
    source = null
    running.remove(id)
    done(result, error)
  }
}
