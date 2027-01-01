// Speech to text on the device on Android (flowplan#1466): which installed
// model fits the person's language, and the wiring between TypeScript and
// Kotlin that no compiler here can check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { t } from "../src/i18n";
import { pickSpeechLanguage } from "../modules/flowplan-speech/src/language";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("the installed speech model: exact tag, then the same language, else none", () => {
  const installed = ["en-US", "de-CH", "de-DE", "fr-FR"];
  assert.equal(pickSpeechLanguage("de-CH", installed), "de-CH");
  assert.equal(pickSpeechLanguage("de-AT", installed), "de-DE");
  assert.equal(pickSpeechLanguage("en-GB", installed), "en-US");
  assert.equal(pickSpeechLanguage("en_us", installed), "en-US");
  assert.equal(pickSpeechLanguage("FR-ca", installed), "fr-FR");
  assert.equal(pickSpeechLanguage("de", ["de-CH"]), "de-CH");
  // No model for the language, nothing installed, or the recognizer could not say.
  assert.equal(pickSpeechLanguage("pl-PL", installed), null);
  assert.equal(pickSpeechLanguage("de-DE", []), null);
  assert.equal(pickSpeechLanguage("de-DE", null), null);
  assert.equal(pickSpeechLanguage(null, installed), null);
  // Only well-formed tags from the recognizer.
  assert.equal(pickSpeechLanguage("de-DE", [42, "", "de DE; x", "de-AT"]), "de-AT");
});

test("the Android module: same name and contract as Apple's, on-device only, from Android 13", () => {
  const config = JSON.parse(read("modules/flowplan-speech/expo-module.config.json"));
  assert.deepEqual(config.platforms, ["apple", "android"]);
  assert.deepEqual(config.android.modules, ["app.flowplan.speech.FlowplanSpeechModule"]);
  const kotlin = read("modules/flowplan-speech/android/src/main/java/app/flowplan/speech/FlowplanSpeechModule.kt");
  const file = read("modules/flowplan-speech/android/src/main/java/app/flowplan/speech/FileTranscription.kt");
  assert.match(kotlin, /Name\("FlowplanSpeech"\)/);
  for (const name of ["onDevice", "onDeviceLanguages", "transcribe", "transcribeCancel"]) assert.match(kotlin, new RegExp(`Function\\("${name}"\\)`));
  assert.match(kotlin, /SDK_INT < Build\.VERSION_CODES\.TIRAMISU\) return false/);
  assert.match(kotlin, /installedOnDeviceLanguages/);
  // Only the on-device recognizer, never the one that may send audio to a server.
  assert.match(file, /createOnDeviceSpeechRecognizer/);
  assert.doesNotMatch(file + kotlin, /createSpeechRecognizer\(/);
  assert.match(file, /EXTRA_AUDIO_SOURCE, pipe/);
  assert.match(file, /EXTRA_SEGMENTED_SESSION, RecognizerIntent\.EXTRA_AUDIO_SOURCE/);
  // The same error words as Swift's, which VoiceNote.tsx reads.
  assert.match(kotlin, /"ERR_SPEECH_DENIED", "denied"/);
  assert.match(read("modules/flowplan-speech/ios/FlowplanSpeechModule.swift"), /"ERR_SPEECH_DENIED", "denied"/);
  assert.match(read("modules/flowplan-speech/ios/FlowplanSpeechModule.swift"), /Function\("transcribeCancel"\)/);
  // How far the file is; only Android can say.
  assert.match(kotlin, /Events\("onSpeech", "onTranscribed"\)/);
  assert.match(kotlin, /sendEvent\("onTranscribed", mapOf<String, Any>\("seconds" to /);
  // The voice note asks the module on both platforms (no iOS-only check any more).
  const screen = read("src/screens/VoiceNote.tsx");
  assert.match(screen, /onDeviceSpeechLanguage\(speechLanguage\(\)\)/);
  assert.doesNotMatch(screen, /Platform\.OS === "ios"/);
  // Whose recognizer it is: the text never names Apple on Android.
  assert.match(screen, /Platform\.OS === "android" \? "voiceOnDeviceAndroid" : "voiceOnDevice"/);
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const) assert.match(t("voiceOnDeviceAndroid", {}, lang), /Android/, lang);
});
