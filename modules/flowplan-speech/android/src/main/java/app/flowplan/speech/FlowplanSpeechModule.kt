package app.flowplan.speech

import android.Manifest
import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Speech to text for the app's voice notes (src/screens/VoiceNote.tsx) with Android's on-device
 * recognizer (SpeechRecognizer.createOnDeviceSpeechRecognizer, Android 13+) – the Android side of
 * the contract of ios/FlowplanSpeechModule.swift: the recording never leaves the phone for this.
 * Older Android versions, phones without an on-device recognizer and languages without an
 * installed model are reported as unavailable; the app then leaves the text to the instance
 * (Whisper) or inserts the audio alone. The live recognition of the page's sound
 * (window.FlowplanApp.speech) is LiveRecognition.kt.
 */
class FlowplanSpeechModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No context")

  override fun definition() = ModuleDefinition {
    Name("FlowplanSpeech")

    // Live recognition of the page's sound (LiveRecognition.kt, window.FlowplanApp.speech):
    // { id, type, text?, code? }. "onTranscribed": { seconds } of the file that are through.
    Events("onSpeech", "onTranscribed")

    Function("liveSupported") { LiveRecognition.supported() }

    AsyncFunction("liveAvailability") { promise: Promise ->
      LiveRecognition.availability(context.applicationContext) { promise.resolve(it) }
    }

    AsyncFunction("liveStart") { id: String, language: String, purpose: String, promise: Promise ->
      LiveRecognition.start(context.applicationContext, id, language, purpose, { sendEvent("onSpeech", it) }) { error ->
        if (error == null) promise.resolve(null) else promise.reject("ERR_SPEECH_LIVE", error, null)
      }
    }

    Function("liveAudio") { id: String, base64: String -> LiveRecognition.audio(id, base64) }

    AsyncFunction("liveStop") { id: String -> LiveRecognition.stop(id) }

    Function("liveCancel") { id: String -> LiveRecognition.cancel(id) }

    AsyncFunction("liveDownload") { language: String, promise: Promise ->
      LiveRecognition.download(context.applicationContext, language) { error ->
        if (error == null) promise.resolve(null) else promise.reject("ERR_SPEECH_LIVE", error, null)
      }
    }

    // Whether this phone can recognise speech on the device at all (Android 13+ with an on-device
    // recognizer); which languages it has comes from onDeviceLanguages. Asks for no permission.
    Function("onDevice") { _: String? ->
      onDeviceAvailable()
    }

    // The languages (BCP 47) with an on-device model installed; null: none, or the recognizer
    // cannot say (the app then offers no text from the phone).
    AsyncFunction("onDeviceLanguages") { promise: Promise ->
      if (!onDeviceAvailable()) {
        promise.resolve(null)
        return@AsyncFunction
      }
      OnDeviceSupport.languages(context.applicationContext) { promise.resolve(it) }
    }

    // { text, words: [] } of an audio file (file:// URI, the app's AAC recording); Android gives no
    // word timings for a file. Fails with "denied", "unavailable" or the recognizer's error.
    AsyncFunction("transcribe") { uri: String, language: String?, promise: Promise ->
      val parsed = Uri.parse(uri)
      val path = parsed.path
      if (parsed.scheme != "file" || path == null || !File(path).isFile) {
        promise.reject("ERR_SPEECH_FILE", "Not a file", null)
        return@AsyncFunction
      }
      // The recognizer checks the app's microphone permission, also for a file.
      if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        promise.reject("ERR_SPEECH_DENIED", "denied", null)
        return@AsyncFunction
      }
      if (!onDeviceAvailable()) {
        promise.reject("ERR_SPEECH", "unavailable", null)
        return@AsyncFunction
      }
      val moved = { seconds: Long -> sendEvent("onTranscribed", mapOf<String, Any>("seconds" to seconds.toDouble())) }
      FileTranscription.start(context.applicationContext, File(path), language?.takeIf { it.isNotEmpty() }, moved) { result, error ->
        if (result != null) promise.resolve(result)
        else if (error == "denied") promise.reject("ERR_SPEECH_DENIED", "denied", null)
        else promise.reject("ERR_SPEECH", error ?: "unavailable", null)
      }
    }

    // Ends it; `transcribe` fails with "cancelled".
    Function("transcribeCancel") { FileTranscription.cancel() }
  }

  private fun onDeviceAvailable(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
    return try {
      SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
    } catch (_: Exception) {
      false
    }
  }
}

/** Which languages the on-device recognizer has installed (checkRecognitionSupport, Android 13+). */
@TargetApi(Build.VERSION_CODES.TIRAMISU)
internal object OnDeviceSupport {
  private const val TIMEOUT_MS = 5_000L

  fun languages(context: Context, done: (List<String>?) -> Unit) {
    val main = Handler(Looper.getMainLooper())
    main.post {
      val recognizer = try {
        SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      } catch (_: Exception) {
        done(null)
        return@post
      }
      var finished = false
      val finish = { value: List<String>? ->
        if (!finished) {
          finished = true
          recognizer.destroy()
          done(value)
        }
      }
      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      try {
        recognizer.checkRecognitionSupport(intent, context.mainExecutor, object : RecognitionSupportCallback {
          override fun onSupportResult(support: RecognitionSupport) {
            finish(support.installedOnDeviceLanguages.toList())
          }

          override fun onError(error: Int) {
            finish(null)
          }
        })
      } catch (_: Exception) {
        finish(null)
        return@post
      }
      main.postDelayed({ finish(null) }, TIMEOUT_MS)
    }
  }
}
