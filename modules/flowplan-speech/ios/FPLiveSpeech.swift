import AVFoundation
import Foundation
import Speech

/// Live recognition of the page's sound for window.FlowplanApp.speech
/// (src/speech-bridge.ts; docs/specs/device-captions.md in Flowplan,
/// flowplan#1481): live captions, voice notes recorded in the page and the
/// own microphone of meeting recordings. The page hands its microphone as
/// 16-bit PCM, mono, 16 kHz; the app opens no microphone of its own.
///
/// On the device only: SpeechAnalyzer (iOS 26+) where it has the language,
/// else SFSpeechRecognizer with requiresOnDeviceRecognition. A language that
/// would need the network is never offered. Nothing is stored, logged or
/// sent: the samples live in the recogniser's buffers until stop or cancel.
///
/// One recognition at a time. Events go out through `emit` as
/// { id, type: "partial" | "final" | "error" | "end", text, start, end, code }.
final class FPLiveSpeech {
  typealias Emit = ([String: Any]) -> Void
  static let sampleRate = 16_000.0
  static let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!

  private static let queue = DispatchQueue(label: "app.flowplan.speech.live")
  private static var current: FPLiveSpeech?

  let id: String
  private let emit: Emit
  private var engine: FPLiveEngine?
  private var over = false
  private var stopTimer: DispatchWorkItem?

  private init(id: String, emit: @escaping Emit) {
    self.id = id
    self.emit = emit
  }

  // MARK: What the device can

  // iOS 16.4, the app's lowest: SFSpeechAudioBufferRecognitionRequest on the
  // device with punctuation; SpeechAnalyzer from iOS 26.
  static var supported: Bool { true }

  static func permission() -> String {
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: return "granted"
    case .notDetermined: return "prompt"
    default: return "denied"
    }
  }

  /// Asks for speech recognition when nobody has yet (a person waits in start).
  static func ask(_ done: @escaping (Bool) -> Void) {
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      SFSpeechRecognizer.requestAuthorization { status in done(status == .authorized) }
    } else {
      done(SFSpeechRecognizer.authorizationStatus() == .authorized)
    }
  }

  /// { available, reason?, permission, audio: "page", languages: [{ tag, ready }] };
  /// never a prompt, never a download.
  static func availability(_ done: @escaping ([String: Any]) -> Void) {
    let permission = permission()
    guard supported else {
      done(["available": false, "reason": "unsupported-os", "permission": permission, "audio": "page", "languages": []])
      return
    }
    Task {
      var languages: [String: Bool] = [:]
      if #available(iOS 26.0, *) {
        for (tag, ready) in await FPAnalyzerEngine.languages() { languages[tag] = ready }
      }
      // SFSpeechRecognizer's on-device languages come with the system's
      // dictation: ready now, also where SpeechAnalyzer's model is missing.
      for tag in FPRecognizerEngine.languages() { languages[tag] = true }
      let list = languages.keys.sorted().prefix(200).map { ["tag": $0, "ready": languages[$0]!] as [String: Any] }
      if list.isEmpty {
        done(["available": false, "reason": "device-not-eligible", "permission": permission, "audio": "page", "languages": []])
      } else {
        done(["available": true, "permission": permission, "audio": "page", "languages": list])
      }
    }
  }

  static func download(language: String, _ done: @escaping (String?) -> Void) {
    if #available(iOS 26.0, *) {
      Task { done(await FPAnalyzerEngine.download(language: language)) }
    } else {
      // Nothing the app can load: SFSpeechRecognizer has it or not.
      done(FPRecognizerEngine.languages().contains(language) ? nil : "download")
    }
  }

  // MARK: One recognition

  /// Resolves (nil) once it listens, else the contract's code.
  static func start(id: String, language: String, purpose: String, emit: @escaping Emit, done: @escaping (String?) -> Void) {
    queue.async {
      if current != nil {
        done("busy")
        return
      }
      guard SFSpeechRecognizer.authorizationStatus() == .authorized else {
        done("permission")
        return
      }
      let job = FPLiveSpeech(id: id, emit: emit)
      current = job
      let ready: (FPLiveEngine?, String?) -> Void = { engine, error in
        queue.async {
          guard current === job, !job.over else {
            engine?.cancel()
            done("error")
            return
          }
          guard let engine = engine else {
            current = nil
            done(error ?? "unavailable")
            return
          }
          job.engine = engine
          done(nil)
        }
      }
      let sink: FPLiveEngine.Sink = { [weak job] event in
        queue.async { job?.deliver(event) }
      }
      if #available(iOS 26.0, *) {
        Task {
          let (analyzer, missing) = await FPAnalyzerEngine.make(language: language, purpose: purpose, sink: sink)
          if let engine = analyzer {
            ready(engine, nil)
          } else {
            let (engine, error) = FPRecognizerEngine.make(language: language, purpose: purpose, sink: sink)
            // SpeechAnalyzer knows the language but its model is not loaded yet.
            ready(engine, engine == nil && missing ? "download" : error)
          }
        }
      } else {
        let (engine, error) = FPRecognizerEngine.make(language: language, purpose: purpose, sink: sink)
        ready(engine, error)
      }
    }
  }

  static func audio(id: String, base64: String) {
    guard let data = Data(base64Encoded: base64), data.count >= 2 else { return }
    queue.async {
      guard let job = current, job.id == id, !job.over, let engine = job.engine else { return }
      let count = data.count / 2
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else { return }
      buffer.frameLength = AVAudioFrameCount(count)
      let out = buffer.floatChannelData![0]
      data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        for i in 0..<count {
          let sample = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
          out[i] = Float(sample) / 32768
        }
      }
      engine.append(buffer)
    }
  }

  /// The last final, then "end"; the engine and its buffers go.
  static func stop(id: String) {
    queue.async {
      guard let job = current, job.id == id, !job.over else { return }
      guard let engine = job.engine else {
        job.close()
        job.emit(["id": id, "type": "end"])
        return
      }
      let timer = DispatchWorkItem { [weak job] in job?.finishStop() }
      job.stopTimer = timer
      queue.asyncAfter(deadline: .now() + 13, execute: timer)
      engine.finish { [weak job] in queue.async { job?.finishStop() } }
    }
  }

  static func cancel(id: String) {
    queue.async {
      guard let job = current, job.id == id else { return }
      job.close()
    }
  }

  // MARK: Inside (on the queue)

  private func deliver(_ event: FPLiveEvent) {
    guard !over else { return }
    switch event {
    case .partial(let text):
      emit(["id": id, "type": "partial", "text": text])
    case .final(let text, let start, let end):
      var body: [String: Any] = ["id": id, "type": "final", "text": text]
      if let start = start, let end = end, end >= start {
        body["start"] = start
        body["end"] = end
      }
      emit(body)
    case .failed(let code):
      close()
      emit(["id": id, "type": "error", "code": code])
    }
  }

  private func finishStop() {
    guard !over else { return }
    close()
    emit(["id": id, "type": "end"])
  }

  private func close() {
    over = true
    stopTimer?.cancel()
    stopTimer = nil
    engine?.cancel()
    engine = nil
    if FPLiveSpeech.current === self { FPLiveSpeech.current = nil }
  }

  static func tag(_ locale: Locale) -> String {
    return locale.identifier.replacingOccurrences(of: "_", with: "-")
  }
}

enum FPLiveEvent {
  case partial(String)
  case final(String, Int?, Int?)
  case failed(String)
}

/// A recogniser fed with 16 kHz float buffers.
class FPLiveEngine {
  typealias Sink = (FPLiveEvent) -> Void
  func append(_ buffer: AVAudioPCMBuffer) {}
  /// No more sound: settle, then `done`.
  func finish(_ done: @escaping () -> Void) { done() }
  /// At once, without events.
  func cancel() {}
}

// MARK: - SFSpeechRecognizer (on the device only)

/// SFSpeechRecognizer gives the whole text since its task began and ends a
/// task after a while by itself. So the stream runs as a row of passes: a
/// pause in the sound (or 50 seconds) ends one with endAudio and the next
/// takes the following samples, so no sound is lost and no text repeated.
/// A pass's text is one utterance: its partials, then its final.
final class FPRecognizerEngine: FPLiveEngine {
  private final class Pass {
    let request = SFSpeechAudioBufferRecognitionRequest()
    var task: SFSpeechRecognitionTask?
    let offset: Int
    var text = ""
    var times: (Int, Int)?
    var ended = false
    var settled = false
    init(offset: Int) { self.offset = offset }
  }

  private static let queue = DispatchQueue(label: "app.flowplan.speech.recognizer")
  private let recognizer: SFSpeechRecognizer
  private let purpose: String
  private let sink: Sink
  private var passes: [Pass] = []
  // Samples so far, and how many of the last ones were quiet.
  private var fed = 0
  private var quiet = 0
  private var cancelled = false
  private var finishing: (() -> Void)?
  private var lastPartial = Date.distantPast

  private static let pause = 12_000        // 0.75 s of quiet ends an utterance
  private static let longest = 50 * 16_000 // and 50 s of sound at the latest
  static let quietLevel: Float = 0.008

  static func languages() -> [String] {
    return SFSpeechRecognizer.supportedLocales().compactMap { locale in
      guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition else { return nil }
      return FPLiveSpeech.tag(locale)
    }
  }

  static func make(language: String, purpose: String, sink: @escaping Sink) -> (FPLiveEngine?, String?) {
    let locale = Locale(identifier: language)
    guard SFSpeechRecognizer.supportedLocales().contains(where: { FPLiveSpeech.tag($0).lowercased() == language.lowercased() }),
          let recognizer = SFSpeechRecognizer(locale: locale) else { return (nil, "language") }
    // Never the server's recogniser.
    guard recognizer.supportsOnDeviceRecognition else { return (nil, "language") }
    guard recognizer.isAvailable else { return (nil, "unavailable") }
    let engine = FPRecognizerEngine(recognizer: recognizer, purpose: purpose, sink: sink)
    engine.queueBegin()
    return (engine, nil)
  }

  private init(recognizer: SFSpeechRecognizer, purpose: String, sink: @escaping Sink) {
    self.recognizer = recognizer
    self.purpose = purpose
    self.sink = sink
  }

  private func queueBegin() {
    FPRecognizerEngine.queue.sync { self.begin() }
  }

  private func begin() {
    let pass = Pass(offset: fed)
    pass.request.requiresOnDeviceRecognition = true
    pass.request.shouldReportPartialResults = true
    pass.request.addsPunctuation = true
    pass.request.taskHint = .dictation
    passes.append(pass)
    pass.task = recognizer.recognitionTask(with: pass.request) { [weak self, weak pass] result, error in
      FPRecognizerEngine.queue.async {
        guard let self = self, let pass = pass else { return }
        self.handle(pass, result: result, error: error)
      }
    }
  }

  override func append(_ buffer: AVAudioPCMBuffer) {
    FPRecognizerEngine.queue.async {
      guard !self.cancelled, self.finishing == nil else { return }
      // The recogniser ended the last pass by itself (nothing said for a
      // while, a limit of its own): this sound opens the next one.
      if self.passes.last?.ended ?? true { self.begin() }
      guard let pass = self.passes.last else { return }
      pass.request.append(buffer)
      let count = Int(buffer.frameLength)
      self.fed += count
      var sum: Float = 0
      if let samples = buffer.floatChannelData?[0] {
        for i in 0..<count { sum += samples[i] * samples[i] }
      }
      let level = count > 0 ? (sum / Float(count)).squareRoot() : 0
      self.quiet = level < FPRecognizerEngine.quietLevel ? self.quiet + count : 0
      let length = self.fed - pass.offset
      if (!pass.text.isEmpty && self.quiet >= FPRecognizerEngine.pause) || length >= FPRecognizerEngine.longest {
        self.end(pass)
        self.begin()
      }
    }
  }

  private func end(_ pass: Pass) {
    guard !pass.ended else { return }
    pass.ended = true
    pass.request.endAudio()
    // A pass that does not settle in time settles with what it has.
    FPRecognizerEngine.queue.asyncAfter(deadline: .now() + 6) { [weak self, weak pass] in
      guard let self = self, let pass = pass else { return }
      self.settle(pass)
    }
  }

  private func handle(_ pass: Pass, result: SFSpeechRecognitionResult?, error: Error?) {
    guard !cancelled, !pass.settled else { return }
    if let result = result {
      let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
      if !text.isEmpty {
        pass.text = text
        if let first = result.bestTranscription.segments.first, let last = result.bestTranscription.segments.last {
          let start = pass.offset * 1000 / 16_000 + Int(first.timestamp * 1000)
          let end = pass.offset * 1000 / 16_000 + Int((last.timestamp + last.duration) * 1000)
          pass.times = (start, max(start, end))
        }
      }
      if result.isFinal {
        // Also without endAudio: append() then begins the next pass.
        pass.ended = true
        settle(pass)
        return
      }
      if pass === passes.first, !text.isEmpty {
        let now = Date()
        if now.timeIntervalSince(lastPartial) >= 0.1 {
          lastPartial = now
          sink(.partial(text))
        }
      }
      return
    }
    if let error = error {
      // Ended by us (endAudio), or nothing was said: what the pass has.
      let code = (error as NSError).code
      if pass.ended || code == 1110 || code == 203 || code == 301 {
        pass.ended = true
        settle(pass)
        return
      }
      cancelled = true
      for p in passes { p.task?.cancel() }
      passes.removeAll()
      sink(.failed(code == 1700 || code == 1101 ? "language" : "error"))
    }
  }

  /// A pass is over: its text is the utterance's final, in order.
  private func settle(_ pass: Pass) {
    guard !pass.settled else { return }
    pass.settled = true
    pass.task = nil
    while let first = passes.first, first.settled {
      passes.removeFirst()
      if !first.text.isEmpty { sink(.final(first.text, first.times?.0, first.times?.1)) }
      // The next pass's guess was held back until this one was out.
      if let next = passes.first, !next.text.isEmpty, !next.settled { sink(.partial(next.text)) }
    }
    if let done = finishing, passes.isEmpty {
      finishing = nil
      done()
    }
  }

  override func finish(_ done: @escaping () -> Void) {
    FPRecognizerEngine.queue.async {
      guard !self.cancelled else { return done() }
      self.finishing = done
      if let last = self.passes.last { self.end(last) }
      if self.passes.isEmpty {
        self.finishing = nil
        done()
      }
    }
  }

  override func cancel() {
    FPRecognizerEngine.queue.async {
      self.cancelled = true
      self.finishing = nil
      for pass in self.passes {
        pass.task?.cancel()
        pass.task = nil
      }
      self.passes.removeAll()
    }
  }
}

// MARK: - SpeechAnalyzer (iOS 26+)

@available(iOS 26.0, *)
final class FPAnalyzerEngine: FPLiveEngine {
  private let analyzer: SpeechAnalyzer
  private let transcriber: SpeechTranscriber
  private let input: AsyncStream<AnalyzerInput>.Continuation
  private let converter: AVAudioConverter?
  private let target: AVAudioFormat
  private var results: Task<Void, Never>?
  // Shared with the task that reads the results, which outlives a stop.
  private let state = FPFlag()
  // A guess waits to be settled; a final came.
  private let guessing = FPFlag()
  private let finalCame = FPFlag()
  // SpeechAnalyzer settles by itself, mostly after a few seconds; in some
  // languages only much later. A guess open for 20 seconds of sound is
  // settled at the next pause, at 45 seconds anyway (finalize(through:),
  // the session goes on). Not sooner: settling early makes the words after
  // it worse (tried with English and German).
  private var fed = 0
  private var quiet = 0
  private var settled = 0
  private static let pause = 12_000
  private static let long = 20 * 16_000
  private static let longest = 45 * 16_000

  static func languages() async -> [(String, Bool)] {
    guard SpeechTranscriber.isAvailable else { return [] }
    let supported = await SpeechTranscriber.supportedLocales
    let installed = Set(await SpeechTranscriber.installedLocales.map { FPLiveSpeech.tag($0).lowercased() })
    return supported.map { locale in
      let tag = FPLiveSpeech.tag(locale)
      return (tag, installed.contains(tag.lowercased()))
    }
  }

  private static func locale(_ language: String) async -> Locale? {
    guard SpeechTranscriber.isAvailable else { return nil }
    let supported = await SpeechTranscriber.supportedLocales
    return supported.first { FPLiveSpeech.tag($0).lowercased() == language.lowercased() }
  }

  static func download(language: String) async -> String? {
    guard let locale = await locale(language) else {
      return FPRecognizerEngine.languages().contains(language) ? nil : "language"
    }
    let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    do {
      if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        try await request.downloadAndInstall()
      }
      return nil
    } catch {
      return "download"
    }
  }

  /// No engine: SpeechAnalyzer does not have this language, or (missing)
  /// not its model yet; SFSpeechRecognizer may.
  static func make(language: String, purpose: String, sink: @escaping Sink) async -> (FPLiveEngine?, Bool) {
    guard let locale = await locale(language) else { return (nil, false) }
    let installed = await SpeechTranscriber.installedLocales
    guard installed.contains(where: { FPLiveSpeech.tag($0).lowercased() == language.lowercased() }) else { return (nil, true) }
    let transcriber = SpeechTranscriber(
      locale: locale,
      transcriptionOptions: [],
      reportingOptions: purpose == "captions" ? [.volatileResults, .fastResults] : [.volatileResults],
      attributeOptions: [.audioTimeRange]
    )
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { return (nil, false) }
    let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
    let engine = FPAnalyzerEngine(analyzer: analyzer, transcriber: transcriber, input: continuation, target: target)
    do {
      try await analyzer.start(inputSequence: stream)
    } catch {
      continuation.finish()
      return (nil, false)
    }
    engine.listen(sink)
    return (engine, false)
  }

  private init(analyzer: SpeechAnalyzer, transcriber: SpeechTranscriber, input: AsyncStream<AnalyzerInput>.Continuation, target: AVAudioFormat) {
    self.analyzer = analyzer
    self.transcriber = transcriber
    self.input = input
    self.target = target
    self.converter = target == FPLiveSpeech.format ? nil : AVAudioConverter(from: FPLiveSpeech.format, to: target)
  }

  private func listen(_ sink: @escaping Sink) {
    let transcriber = self.transcriber
    let state = self.state
    let guessing = self.guessing
    let finalCame = self.finalCame
    results = Task {
      var lastPartial = Date.distantPast
      do {
        for try await result in transcriber.results {
          if state.value { return }
          let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
          if text.isEmpty { continue }
          guessing.value = !result.isFinal
          if result.isFinal { finalCame.value = true }
          if result.isFinal {
            let range = result.range
            let start = range.start.isNumeric ? Int(range.start.seconds * 1000) : nil
            let end = range.end.isNumeric ? Int(range.end.seconds * 1000) : nil
            sink(.final(text, start, end))
          } else {
            let now = Date()
            if now.timeIntervalSince(lastPartial) >= 0.1 {
              lastPartial = now
              sink(.partial(text))
            }
          }
        }
      } catch {
        if !state.value { sink(.failed("error")) }
      }
    }
  }

  override func append(_ buffer: AVAudioPCMBuffer) {
    if state.value { return }
    let count = Int(buffer.frameLength)
    var sum: Float = 0
    if let samples = buffer.floatChannelData?[0] {
      for i in 0..<count { sum += samples[i] * samples[i] }
    }
    fed += count
    quiet = count > 0 && (sum / Float(count)).squareRoot() < FPRecognizerEngine.quietLevel ? quiet + count : 0
    if finalCame.value {
      finalCame.value = false
      settled = fed
    }
    defer {
      let open = fed - settled
      if guessing.value, (open >= FPAnalyzerEngine.long && quiet >= FPAnalyzerEngine.pause) || open >= FPAnalyzerEngine.longest {
        // Through a quarter of a second into the pause: what is said after
        // it (its soft beginning may count as quiet) stays open.
        let at = quiet >= FPAnalyzerEngine.pause ? fed - quiet + 4_000 : fed
        settled = fed
        guessing.value = false
        let analyzer = self.analyzer
        let through = CMTime(value: CMTimeValue(at), timescale: CMTimeScale(FPLiveSpeech.sampleRate))
        Task { try? await analyzer.finalize(through: through) }
      }
    }
    guard let converter = converter else {
      input.yield(AnalyzerInput(buffer: buffer))
      return
    }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / FPLiveSpeech.sampleRate) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    if error == nil, out.frameLength > 0 { input.yield(AnalyzerInput(buffer: out)) }
  }

  override func finish(_ done: @escaping () -> Void) {
    input.finish()
    let analyzer = self.analyzer
    let results = self.results
    Task {
      try? await analyzer.finalizeAndFinishThroughEndOfInput()
      await results?.value
      done()
    }
  }

  override func cancel() {
    state.value = true
    input.finish()
    results?.cancel()
    let analyzer = self.analyzer
    Task { await analyzer.cancelAndFinishNow() }
  }
}

/// A flag read from more than one thread.
final class FPFlag {
  private let lock = NSLock()
  private var closed = false
  var value: Bool {
    get {
      lock.lock()
      defer { lock.unlock() }
      return closed
    }
    set {
      lock.lock()
      closed = newValue
      lock.unlock()
    }
  }
}
