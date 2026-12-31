import AVFoundation
import SwiftUI

// Capture: a note into the inbox or a task (dictation, Scribble or the
// keyboard of the text field; a task reads "tomorrow 3pm" and #tags), and
// voice notes – recorded on the watch, uploaded with the watch's token and
// saved like the capture widget's voice memo (transcribed where the
// instance can). Everything waits in the queue when there is no connection.

struct FWCaptureView: View {
  @EnvironmentObject private var model: FWModel
  @State private var text = ""
  @State private var target = "inbox"
  // The last one saved and what it was saved as, until the next is written.
  @State private var saved: String?
  @State private var savedAs = "inbox"

  var body: some View {
    let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    List {
      TextField(L("Note or task"), text: $text, axis: .vertical)
        .lineLimit(2...6)
        .onChange(of: text) { _, now in
          if !now.isEmpty { saved = nil }
        }
      Picker(L("Save to"), selection: $target) {
        Text(L("Inbox")).tag("inbox")
        Text(L("Task")).tag("task")
      }
      Button {
        saved = model.capture(text, target: target)
        savedAs = target
        text = ""
      } label: {
        Label(L("Save"), systemImage: "tray.and.arrow.down")
      }
      .disabled(empty)
      .fwPrimaryAction(!empty)
      if let saved {
        FWOutcomeLine(clientId: saved, done: savedAs == "task" ? L("Task saved.") : L("Saved to the inbox."))
      }
      NavigationLink {
        FWVoiceView()
      } label: {
        Label(L("Voice note"), systemImage: "mic")
      }
    }
    .navigationTitle(L("Capture"))
  }
}

/// Under what was just written: on its way, with the instance, or why not.
struct FWOutcomeLine: View {
  @EnvironmentObject private var model: FWModel
  let clientId: String
  let done: String

  var body: some View {
    switch model.outcome(clientId) {
    case .waiting:
      Text(model.link == .phone || model.link == .direct ? L("Sending…") : L("Will be sent when connected."))
        .font(.footnote)
        .foregroundStyle(.secondary)
    case .done:
      Text(done)
        .font(.footnote)
        .foregroundStyle(.secondary)
    case .refused(let reason):
      Text(reason)
        .font(.footnote)
        .foregroundStyle(.orange)
    }
  }
}

/// Records a voice note (AAC, mono) of at most five minutes.
@MainActor
final class FWRecorder: NSObject, ObservableObject, AVAudioRecorderDelegate {
  @Published private(set) var recording = false
  @Published private(set) var file: URL?
  @Published private(set) var startedAt: Date?
  @Published private(set) var denied = false
  // It could not start: the microphone is in use, for example by a call.
  @Published private(set) var failed = false
  private var recorder: AVAudioRecorder?

  func start() {
    AVAudioApplication.requestRecordPermission { allowed in
      Task { @MainActor in
        guard allowed else {
          self.denied = true
          return
        }
        self.begin()
      }
    }
  }

  private func begin() {
    failed = false
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      let url = FWVoiceFiles.newFile()
      let settings: [String: Any] = [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 22_050,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
      ]
      let recorder = try AVAudioRecorder(url: url, settings: settings)
      recorder.delegate = self
      guard recorder.record(forDuration: 300) else {
        failed = true
        try? session.setActive(false)
        return
      }
      self.recorder = recorder
      file = url
      startedAt = Date()
      recording = true
    } catch {
      recording = false
      failed = true
      try? session.setActive(false)
    }
  }

  func stop() {
    recorder?.stop()
    recorder = nil
    recording = false
    try? AVAudioSession.sharedInstance().setActive(false)
  }

  func discard() {
    stop()
    if let file { try? FileManager.default.removeItem(at: file) }
    file = nil
  }

  /// Handed to the queue: the file is the queue's now.
  func takeFile() -> URL? {
    let out = file
    file = nil
    return out
  }

  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    Task { @MainActor in self.recording = false }
  }
}

struct FWVoiceView: View {
  @EnvironmentObject private var model: FWModel
  @Environment(\.dismiss) private var dismiss
  @StateObject private var recorder = FWRecorder()
  @State private var title = ""

  var body: some View {
    List {
      if recorder.denied {
        Text(L("Allow the microphone for Flowplan in the watch's settings."))
          .foregroundStyle(.secondary)
      } else if recorder.recording {
        if let start = recorder.startedAt {
          Text(start, style: .timer)
            .font(.title2.monospacedDigit())
        }
        Button(role: .destructive) {
          recorder.stop()
        } label: {
          Label(L("Stop"), systemImage: "stop.circle.fill")
        }
        .fwPrimaryAction()
      } else if recorder.file != nil {
        TextField(L("Title (optional)"), text: $title)
        Button {
          if let file = recorder.takeFile() { model.captureVoice(file, text: title) }
          dismiss()
        } label: {
          Label(L("Save voice note"), systemImage: "tray.and.arrow.down")
        }
        .fwPrimaryAction()
        Button(L("Discard"), role: .destructive) { recorder.discard() }
      } else {
        Button {
          recorder.start()
        } label: {
          Label(L("Record"), systemImage: "mic.circle.fill")
        }
        .fwPrimaryAction()
        if recorder.failed {
          Text(L("The recording could not start. Another app or a call may be using the microphone."))
            .font(.footnote)
            .foregroundStyle(.orange)
        }
        Text(L("Flowplan transcribes the voice note where your instance can."))
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
    }
    .navigationTitle(L("Voice note"))
    // A recording left unsaved is cleaned up at the next start
    // (FWVoiceFiles.cleanUp): the text field's input sheet also hides this view.
    .onDisappear {
      if recorder.recording { recorder.stop() }
    }
  }
}
