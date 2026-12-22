import Foundation
import Observation

// A call of the room (displays.md §8): the lobby, joining (with consent
// for a recorded call, waiting for a call nobody started), the signs of
// life every 15 seconds, a new media token before the old one ends,
// reconnecting, and leaving. The media itself is the engine's (LiveKit in
// the app, a stand-in in tests); this model decides.
//
// A call that somebody sent here (#1518) begins by itself and ends with its
// entry in the state: `follow`, further below.

/// The media side of a call, implemented by the app with LiveKit.
@MainActor
public protocol CallEngine: AnyObject {
    /// Called with everything the engine sees; set by CallModel.
    var onEvent: (@MainActor (CallEngineEvent) -> Void)? { get set }
    /// Connects to the media room and publishes what is switched on.
    func connect(url: String, token: String, microphone: Bool, camera: Bool) async throws
    func disconnect() async
    func setMicrophone(_ on: Bool) async throws
    func setCamera(_ on: Bool) async throws
    /// The media server lets this connection send (a call that was sent
    /// here gets the right only after a press).
    var canPublish: Bool { get }
}

public enum CallEngineEvent: Sendable, Equatable {
    /// Everybody in the media room, this room included (`isLocal`).
    case participants([CallParticipant])
    /// The connection is gone for a moment; the engine tries on its own.
    case reconnecting
    case reconnected
    /// The engine gave up, or the media room was closed.
    case disconnected(final: Bool)
    /// The microphone went off without a press (a moderator, the iPhone
    /// went away). It is never switched on again by itself.
    case microphoneOff
    case cameraOff
}

@MainActor
@Observable
public final class CallModel {
    public enum Phase: Equatable, Sendable {
        case idle
        /// Before joining: camera, picture and microphone level.
        case lobby
        /// `POST call/join` on its way.
        case joining
        /// 409 `not_started`: tries again by itself.
        case waiting
        /// 428 `consent`: the call is recorded; the screen asks.
        case consent
        /// Connecting to the media room.
        case connecting
        case inCall
        /// The connection broke; reconnecting with a fresh token.
        case reconnecting
        /// The sentence after the end, then idle.
        case ended(CallEnd)
    }

    public private(set) var phase: Phase = .idle
    /// The call that was sent here and is (being) joined, as the state names
    /// it; nil for every other call.
    public private(set) var sent: Sent?
    /// The call that just ended had been sent here (for the sentence).
    public private(set) var endedSent = false
    /// The last try to join it failed; the next one follows by itself.
    public private(set) var retrying = false
    /// In a call that was sent here: somebody at the display may switch
    /// microphone and camera on (`sent.speak`).
    public private(set) var maySpeak = false
    /// After such a press, until the server and the media server allow it.
    public private(set) var askingToSpeak = false
    public private(set) var speakProblem: SpeakProblem?
    /// The booking the lobby was opened for (or nil for a ringing call).
    public private(set) var booking: String?
    public private(set) var callId: String?
    public private(set) var title: String?
    /// What is recorded, as the server last said (join answer, `recording`
    /// events, §8); nil: nothing.
    public private(set) var recordingState: Recording?
    /// A recording that starts during the call asks the room (`asking`);
    /// true until the room answers or the question is over.
    public private(set) var askingConsent = false
    /// The room's answer to the recording now asked about (nil: none yet).
    public private(set) var consentAnswer: Bool?
    /// A webinar (`join.reason: listeners_only`, or nothing may be sent):
    /// the room joins and only listens.
    public private(set) var listenOnly = false
    public private(set) var captions: [Caption] = []
    public private(set) var participants: [CallParticipant] = []
    public private(set) var lastSpoke: [String: Date] = [:]
    public var view: CallView = .gallery
    /// What the room sends. The app never switches the microphone on by
    /// itself: only a press does.
    public private(set) var microphone = true
    public private(set) var camera = true
    public private(set) var devices = CallDevices()
    /// What the server allows (`publish` of the join answer).
    public private(set) var publish = Publish.allowing(microphone: true, camera: true)
    public private(set) var endedUntil: Date?
    /// The last press of the remote, for hiding the bar.
    public private(set) var lastInput: Date?

    @ObservationIgnored weak var display: DisplayModel?
    @ObservationIgnored public var engine: CallEngine? {
        didSet { engine?.onEvent = { [weak self] in self?.handle($0) } }
    }

    @ObservationIgnored private var media: Media?
    @ObservationIgnored private var consented = false
    @ObservationIgnored private var joinTask: Task<Void, Never>?
    @ObservationIgnored private var aliveTask: Task<Void, Never>?
    @ObservationIgnored private var tokenTask: Task<Void, Never>?
    @ObservationIgnored private var reconnectTask: Task<Void, Never>?
    @ObservationIgnored private var mediaReport: Task<Void, Never>?
    @ObservationIgnored private var endTask: Task<Void, Never>?
    @ObservationIgnored private var consentTask: Task<Void, Never>?
    @ObservationIgnored private var consentTimeout: Task<Void, Never>?
    @ObservationIgnored private var speakTask: Task<Void, Never>?
    @ObservationIgnored private var problemTask: Task<Void, Never>?
    @ObservationIgnored private var deadlineTask: Task<Void, Never>?
    /// The old call's connection going down; a new call waits for it.
    @ObservationIgnored private var disconnecting: Task<Void, Never>?
    /// Sendings that are over here, however they ended: never joined again.
    @ObservationIgnored private var finishedSent: Set<String> = []

    public static let aliveInterval: TimeInterval = 15
    /// A question nobody answers is answered with "no" after this long: the
    /// TV hangs on a wall, and without a yes nobody agreed.
    public nonisolated static let consentTimeout: TimeInterval = 60
    /// How long the media server's right to send may take to arrive before
    /// the display connects anew with the fresh token.
    public nonisolated static let rightTimeout: TimeInterval = 4
    nonisolated static let rightPoll: TimeInterval = 0.1

    init() {}

    private var now: Date { display?.now() ?? Date() }

    /// The display's sleep; without the display (it is gone) the loop ends.
    private func pause(_ seconds: TimeInterval) async throws {
        guard let display else { throw CancellationError() }
        try await display.sleep(seconds)
    }
    private var api: DisplayAPI? { display?.api }

    // MARK: - What the views ask

    /// Something of the call covers the screen.
    public var isActive: Bool { phase != .idle }

    /// Joined (or reconnecting): `showing: call` in the heartbeat.
    public var isJoined: Bool { phase == .inCall || phase == .reconnecting }

    public var others: [CallParticipant] { participants.filter { !$0.isLocal } }

    /// The sign "Recording" belongs on screen: recorded, or a recording is
    /// ending. A question first is not a recording yet.
    public var recording: Bool { recordingState?.isRecording ?? false }

    public func layout() -> CallLayout { CallLayout.decide(others, view: view, lastSpoke: lastSpoke) }

    public func shownCaptions(at local: Date? = nil) -> [Caption] { Caption.shown(captions, now: local ?? now) }

    public func controlsVisible(at local: Date? = nil) -> Bool { CallControls.visible(lastInput: lastInput, now: local ?? now) }

    /// Without an iPhone nearby the room has neither camera nor microphone:
    /// a viewer, and the screen says so (a webinar says that instead).
    public var isViewer: Bool { !listenOnly && !onlyWatches && devices.viewerOnly }

    /// A call that was sent here where nobody at the display may speak: no
    /// buttons for it, but a word about it.
    public var onlyWatches: Bool { sent != nil && !maySpeak }

    /// The buttons for microphone and camera are there.
    public var offersMedia: Bool { !onlyWatches }
    public var microphoneUsable: Bool { devices.microphone && (publish.microphone || maySpeak) }
    public var cameraUsable: Bool { devices.camera && (publish.camera || maySpeak) }

    /// The call that was sent here, for `Screen.decide`: it covers
    /// everything from the first try to join on.
    var sentCall: CallState? {
        guard let sent, isActive, !isEnded else { return nil }
        return CallState(callId: Default(wrappedValue: sent.callId), title: title, since: nil)
    }
    public var sendsMicrophone: Bool { microphone && devices.microphone && publish.microphone }
    public var sendsCamera: Bool { camera && devices.camera && publish.camera }

    // MARK: - The remote

    /// Any press in the call: the bar comes back.
    public func touched() { lastInput = now }

    /// Back while the bar is shown: it goes away at once.
    public func hideControls() { lastInput = .distantPast }

    /// "Join now" in the room view: the lobby first.
    public func openLobby(booking: Booking?) {
        guard phase == .idle || isEnded else { return }
        endTask?.cancel()
        endedSent = false
        self.booking = booking?.id
        title = booking?.shownTitle
        consented = false
        resetRecording()
        listenOnly = booking?.join?.reason == "listeners_only"
        captions = []
        // Microphone and camera start off (§8): somebody in the room
        // switches them on. Nothing is sent before "Join".
        microphone = false
        camera = false
        phase = .lobby
        touched()
    }

    /// Back in the lobby, or "Not now" at the consent question. A call that
    /// was sent here ends with it.
    public func cancel() {
        if sent != nil { return leave() }
        switch phase {
        case .lobby, .joining, .waiting, .consent:
            joinTask?.cancel()
            phase = .idle
        default:
            break
        }
    }

    public func toggleMicrophone() {
        touched()
        if !microphone, needsRight(publish.microphone) { return askToSpeak(microphone: true) }
        setMicrophone(!microphone)
    }

    public func toggleCamera() {
        touched()
        if !camera, needsRight(publish.camera) { return askToSpeak(microphone: false) }
        setCamera(!camera)
    }

    public func toggleView() {
        touched()
        view = view == .gallery ? .speaker : .gallery
    }

    private func setMicrophone(_ on: Bool) {
        microphone = on && devices.microphone && publish.microphone && !listenOnly
        guard isJoined else { return }
        let value = microphone
        Task {
            try? await engine?.setMicrophone(value)
            reportMedia()
        }
    }

    private func setCamera(_ on: Bool) {
        camera = on && devices.camera && publish.camera && !listenOnly
        guard isJoined else { return }
        let value = camera
        Task {
            try? await engine?.setCamera(value)
            reportMedia()
        }
    }

    /// What the app found: an iPhone came or went. Neither a camera nor a
    /// microphone that comes is switched on by itself (§8).
    public func update(devices fresh: CallDevices) {
        let before = devices
        devices = fresh
        if before.microphone, !fresh.microphone { microphone = false }
        if before.camera, !fresh.camera { camera = false }
        if isJoined, before != fresh { reportMedia() }
    }

    // MARK: - Joining

    /// "Join" in the lobby.
    public func join() {
        guard phase == .lobby || phase == .consent else { return }
        touched()
        if phase == .consent { consented = true }
        phase = .joining
        joinTask?.cancel()
        joinTask = Task { [sent] in
            if let sent { await self.sentLoop(sent) } else { await self.joinLoop() }
        }
    }

    private func joinLoop() async {
        var failures = 0
        while !Task.isCancelled {
            guard let api else { return }
            do {
                let answer = try await api.join(CallJoinBody(booking: booking, consent: consented ? true : nil))
                if Task.isCancelled { return }
                await start(answer)
                return
            } catch is CancellationError {
                return
            } catch let error as APIError {
                if Task.isCancelled { return }
                log.error("call join: \(error.code, privacy: .public)")
                switch JoinOutcome.decide(error) {
                case .askConsent:
                    recordingState = recordingState ?? Recording(status: .recording)
                    phase = .consent
                    return
                case .wait:
                    phase = .waiting
                    do { try await pause(JoinOutcome.waitInterval) } catch { return }
                case .retry where failures < 3:
                    failures += 1
                    do { try await pause(Backoff.delay(attempt: failures, random: 0.5)) } catch { return }
                case .retry:
                    return finish(.failed)
                case .unpaired:
                    finish(.failed)
                    display?.lostPairing()
                    return
                case .end(let reason):
                    return finish(reason)
                }
            } catch {
                return finish(.failed)
            }
        }
    }

    private func start(_ answer: CallJoin) async {
        callId = answer.callId
        title = answer.title ?? title
        publish = answer.publish ?? Publish.allowing(microphone: false, camera: false)
        media = answer.media
        if let sent {
            // Nothing is sent from here before somebody presses a button.
            maySpeak = !sent.listens && answer.sent?.speak == true
            microphone = false
            camera = false
            retrying = false
            deadlineTask?.cancel()
        } else if answer.publish != nil, !publish.microphone, !publish.camera {
            listenOnly = true
        }
        if consented { consentAnswer = true }
        let recorded = answer.recording ?? (consented ? recordingState : nil)
        microphone = microphone && publish.microphone && devices.microphone && !listenOnly
        camera = camera && publish.camera && devices.camera && !listenOnly
        lastSpoke = [:]
        participants = []
        phase = .connecting
        // After a yes to the question before joining, the mark stays even
        // when the answer names nothing.
        applyRecording(recorded)
        startLoops()
        await connect()
    }

    /// Connects with the token at hand, or a fresh one when it ended.
    private func connect() async {
        guard let callId else { return }
        if !TokenPlan.isValid(media, now: now) {
            guard let fresh = await renewToken(callId) else {
                return reconnectLater()
            }
            media = fresh
        }
        guard let engine, let url = media?.url, let token = media?.token else {
            stop(.failed, tellServer: true)
            return
        }
        // One connection at a time: the last call's goes first.
        await disconnecting?.value
        guard self.callId == callId, phase == .connecting || phase == .reconnecting else { return }
        do {
            try await engine.connect(url: url, token: token, microphone: sendsMicrophone, camera: sendsCamera)
            guard phase == .connecting || phase == .reconnecting else { return }
            phase = .inCall
            reportMedia()
        } catch {
            if !isActive || isEnded { return }
            log.error("media connect failed")
            reconnectLater()
        }
    }

    private var isEnded: Bool {
        if case .ended = phase { return true }
        return false
    }

    private func reconnectLater() {
        guard callId != nil, !isEnded, phase != .idle else { return }
        phase = .reconnecting
        reconnectTask?.cancel()
        reconnectTask = Task {
            var attempt = 0
            while !Task.isCancelled, self.phase == .reconnecting {
                do { try await self.pause(Backoff.delay(attempt: attempt, random: 0.5)) } catch { return }
                attempt += 1
                guard self.phase == .reconnecting else { return }
                await self.engine?.disconnect()
                await self.connect()
                if self.phase == .inCall { return }
            }
        }
    }

    private func renewToken(_ callId: String) async -> Media? {
        guard let api else { return nil }
        do {
            return try await api.callToken(callId: callId).media
        } catch let error as APIError {
            handleCallError(error)
            return nil
        } catch {
            return nil
        }
    }

    // MARK: - While in the call

    private func startLoops() {
        aliveTask?.cancel()
        tokenTask?.cancel()
        aliveTask = Task { await self.aliveLoop() }
        tokenTask = Task { await self.tokenLoop() }
    }

    private func aliveLoop() async {
        while !Task.isCancelled {
            do { try await pause(Self.aliveInterval) } catch { return }
            guard let api, let callId, !Task.isCancelled else { return }
            do {
                try await api.callAlive(callId: callId)
            } catch let error as APIError {
                handleCallError(error)
            } catch {
                return
            }
        }
    }

    /// A new token a minute before the old one ends; the running connection
    /// does not need it, a reconnect does.
    private func tokenLoop() async {
        while !Task.isCancelled {
            let wait = TokenPlan.renewIn(expiresAt: media?.expiresAt, now: now)
            do { try await pause(wait) } catch { return }
            guard let callId, !Task.isCancelled else { return }
            if let fresh = await renewToken(callId) {
                media = fresh
            } else {
                do { try await pause(15) } catch { return }
            }
        }
    }

    /// 410 `ended`: leave. 401: pair again. Anything else: go on.
    private func handleCallError(_ error: APIError) {
        if Task.isCancelled { return }
        log.error("call: \(error.code, privacy: .public)")
        switch error {
        case .status(410, _, _):
            Task { await self.close(.ended, tellServer: false) }
        case .unauthorized:
            Task {
                await self.close(.failed, tellServer: false)
                self.display?.lostPairing()
            }
        default:
            break
        }
    }

    /// `call/media`: what the room sends, for the others' lists. The latest
    /// value wins.
    private func reportMedia() {
        guard let callId, let api else { return }
        // Refused (403) until somebody here switched something on.
        if sent != nil, !publish.microphone, !publish.camera { return }
        let body = CallMediaBody(callId: callId, mic: sendsMicrophone, cam: sendsCamera)
        mediaReport?.cancel()
        mediaReport = Task {
            try? await api.callMedia(body)
        }
    }

    // MARK: - Events

    /// `call` events of the display's event stream.
    public func handle(_ event: CallEvent) {
        guard let callId, event.callId.isEmpty || event.callId == callId else { return }
        switch event.type.known {
        case .captions:
            guard let text = event.text, !text.isEmpty else { return }
            captions.append(Caption(name: event.name ?? "", text: text, until: now.addingTimeInterval(Caption.shownFor)))
            captions = Caption.shown(captions, now: now, limit: 4)
        case .recording:
            guard isJoined || phase == .connecting else { return }
            applyRecording(event.recording)
        case .ended:
            Task { await self.close(.ended, tellServer: false) }
        case nil:
            break
        }
    }

    // MARK: - A recording during the call

    /// The server's word on the recording: `asking` asks the room once,
    /// null ends the sign (and the next recording asks again).
    private func applyRecording(_ fresh: Recording?) {
        recordingState = fresh
        guard let fresh else {
            resetRecording()
            return
        }
        // A display of one's own sends nothing and is never asked.
        if fresh.isAsking, consentAnswer == nil, sent?.listens != true, isJoined || phase == .connecting {
            if !askingConsent {
                askingConsent = true
                touched()
                consentTimeout?.cancel()
                consentTimeout = Task {
                    do { try await self.pause(Self.consentTimeout) } catch { return }
                    if self.askingConsent { self.answerConsent(false) }
                }
            }
        } else if !fresh.isAsking {
            // Decided without this room (or by its answer): no question.
            askingConsent = false
            consentTimeout?.cancel()
        }
    }

    private func resetRecording() {
        recordingState = nil
        askingConsent = false
        consentAnswer = nil
        consentTimeout?.cancel()
        consentTask?.cancel()
    }

    /// The room's answer to a recording that starts during the call: a
    /// second `call/join` with `consent` (§8). The running connection stays;
    /// the answer brings a fresh `media` for the next reconnect.
    public func answerConsent(_ agree: Bool) {
        guard askingConsent, let callId else { return }
        askingConsent = false
        consentAnswer = agree
        consentTimeout?.cancel()
        touched()
        consentTask?.cancel()
        consentTask = Task { await self.sendConsent(callId: callId, agree: agree) }
    }

    private func sendConsent(callId: String, agree: Bool) async {
        var failures = 0
        while !Task.isCancelled {
            guard let api else { return }
            do {
                let answer = try await api.join(CallJoinBody(callId: callId, consent: agree))
                guard !Task.isCancelled, self.callId == callId else { return }
                if let fresh = answer.media, TokenPlan.isValid(fresh, now: now) { media = fresh }
                if sent != nil {
                    // Every fresh join closes the sending again (§8), until
                    // the next press.
                    maySpeak = sent?.listens != true && answer.sent?.speak == true
                    endSpeaking()
                    apply(publish: answer.publish ?? Publish.allowing(microphone: false, camera: false))
                } else if let allowed = answer.publish {
                    apply(publish: allowed)
                }
                applyRecording(answer.recording)
                return
            } catch is CancellationError {
                return
            } catch let error as APIError {
                if Task.isCancelled || self.callId != callId { return }
                log.error("call consent: \(error.code, privacy: .public)")
                switch JoinOutcome.decide(error) {
                case .retry where failures < 3:
                    failures += 1
                    do { try await pause(Backoff.delay(attempt: failures, random: 0.5)) } catch { return }
                case .unpaired:
                    await close(.failed, tellServer: false)
                    display?.lostPairing()
                    return
                case .end(.notAllowed):
                    await close(.notAllowed, tellServer: false)
                    return
                default:
                    if case .status(410, _, _) = error { await close(.ended, tellServer: false) }
                    // Anything else: the room stays as it is; the next
                    // `recording` event or the state says more.
                    return
                }
            } catch {
                return
            }
        }
    }

    /// What the server allows now: what may not be sent goes off.
    private func apply(publish allowed: Publish) {
        publish = allowed
        if sent == nil, !allowed.microphone, !allowed.camera { listenOnly = true }
        if microphone, !allowed.microphone { setMicrophone(false) }
        if camera, !allowed.camera { setCamera(false) }
        reportMedia()
    }

    /// The state names no call any more, or another one: the call this room
    /// was in is over.
    func stateChanged(_ state: DisplayState) {
        follow(state.sent)
        // A call that was sent here lives by `sent`, not by `state.call`.
        guard sent == nil, isJoined || phase == .connecting, let callId, let call = state.call else { return }
        if call.callId != callId { Task { await self.close(.ended, tellServer: false) } }
    }

    public func handle(_ event: CallEngineEvent) {
        switch event {
        case .participants(let list):
            let time = now
            for participant in list where participant.speaking && !participant.isLocal {
                lastSpoke["person:\(participant.person)"] = time
            }
            participants = list
        case .reconnecting:
            if phase == .inCall { phase = .reconnecting }
        case .reconnected:
            if phase == .reconnecting { phase = .inCall }
        case .disconnected(let final):
            guard isJoined || phase == .connecting else { return }
            if final {
                Task { await self.close(.ended, tellServer: false) }
            } else {
                reconnectLater()
            }
        case .microphoneOff:
            if microphone {
                microphone = false
                reportMedia()
            }
        case .cameraOff:
            if camera {
                camera = false
                reportMedia()
            }
        }
    }

    // MARK: - Leaving

    /// "Leave" on the remote.
    public func leave() {
        Task { await close(.left, tellServer: true) }
    }

    /// Standby or the home screen: the room leaves the call at once.
    public func leaveForStandby() async {
        switch phase {
        case .idle: return
        case .lobby, .waiting, .joining where sent == nil, .consent where sent == nil:
            cancel()
        default:
            await close(.left, tellServer: true)
            endTask?.cancel()
            phase = .idle
        }
    }

    private func finish(_ reason: CallEnd) {
        endedSent = sent != nil
        phase = .ended(reason)
        endedUntil = now.addingTimeInterval(CallEnd.shownFor)
        endTask?.cancel()
        endTask = Task {
            do { try await self.pause(CallEnd.shownFor) } catch { return }
            if case .ended = self.phase { self.phase = .idle }
        }
    }

    func close(_ reason: CallEnd, tellServer: Bool) async {
        await stop(reason, tellServer: tellServer)?.value
    }

    /// Out of the call at once; the task ends when the connection is down
    /// and the server knows. Nothing after it touches a call that begins
    /// meanwhile.
    @discardableResult
    private func stop(_ reason: CallEnd, tellServer: Bool) -> Task<Void, Never>? {
        guard phase != .idle, !isEnded else { return nil }
        // What was sent here can be ended before it has been joined.
        let callId = self.callId ?? sent?.callId
        let wasSent = sent != nil
        for task in [joinTask, aliveTask, tokenTask, reconnectTask, consentTask, consentTimeout, mediaReport, deadlineTask, problemTask] { task?.cancel() }
        endSpeaking()
        finish(reason)
        if let sent { finishedSent.insert(sent.id) }
        sent = nil
        maySpeak = false
        retrying = false
        speakProblem = nil
        self.callId = nil
        media = nil
        participants = []
        captions = []
        resetRecording()
        listenOnly = false
        lastSpoke = [:]
        let engine = self.engine
        let api = self.api
        let down = Task { if let engine { await engine.disconnect() } }
        disconnecting = down
        return Task {
            await down.value
            guard tellServer, let callId, let api else { return }
            await self.tellLeft(callId, api: api, tries: wasSent ? 3 : 1)
        }
    }

    /// Ending what was sent here frees the room, so it is worth another try.
    private func tellLeft(_ callId: String, api: DisplayAPI, tries: Int) async {
        for attempt in 1...tries {
            do {
                return try await api.leave(callId: callId)
            } catch let error as APIError {
                guard attempt < tries, case .retry = JoinOutcome.decide(error) else { return }
                do { try await pause(Backoff.delay(attempt: attempt, random: 0.5)) } catch { return }
            } catch {
                return
            }
        }
    }

    // MARK: - A call that was sent here (§8, #1518)

    /// With every state: what was sent here begins by itself, and ends when
    /// its entry goes or another one takes its place.
    func follow(_ fresh: Sent?) {
        let fresh = fresh.flatMap { $0.isValid && !finishedSent.contains($0.id) ? $0 : nil }
        if let sent, sent.id == fresh?.id {
            self.sent = fresh
            return
        }
        // The server ended the last one itself.
        if sent != nil { stop(.ended, tellServer: false) }
        if let fresh { begin(fresh) }
    }

    /// Above everything, and instead of any other call: the server has ended
    /// that one for this display already.
    private func begin(_ fresh: Sent) {
        stop(.ended, tellServer: false)
        endTask?.cancel()
        endedUntil = nil
        endedSent = false
        log.info("a call was sent here")
        sent = fresh
        booking = nil
        title = fresh.title.flatMap { $0.isEmpty ? nil : $0 }
        consented = false
        resetRecording()
        captions = []
        microphone = false
        camera = false
        publish = Publish.allowing(microphone: false, camera: false)
        phase = .joining
        touched()
        joinTask = Task { await self.sentLoop(fresh) }
        deadlineTask = Task {
            do { try await self.pause(SentOutcome.deadline) } catch { return }
            guard self.sent?.id == fresh.id, self.phase == .joining || self.phase == .consent else { return }
            self.stop(.ended, tellServer: false)
        }
    }

    private func sentLoop(_ target: Sent) async {
        while !Task.isCancelled, sent?.id == target.id {
            guard let api else { return }
            do {
                let answer = try await api.join(CallJoinBody(callId: target.callId, consent: consented ? true : nil))
                guard !Task.isCancelled, sent?.id == target.id else { return }
                return await start(answer)
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled, sent?.id == target.id else { return }
                let error = error as? APIError ?? .unreachable(.unknown)
                log.error("join of a sent call: \(error.code, privacy: .public)")
                switch SentOutcome.decide(error, listens: target.listens) {
                case .askConsent:
                    retrying = false
                    recordingState = recordingState ?? Recording(status: .recording)
                    phase = .consent
                    return
                case .again(let wait):
                    retrying = true
                    do { try await pause(wait) } catch { return }
                case .unpaired:
                    stop(.failed, tellServer: false)
                    display?.lostPairing()
                    return
                case .end(let reason):
                    stop(reason, tellServer: reason != .ended)
                    return
                }
            }
        }
    }

    private func needsRight(_ granted: Bool) -> Bool { sent != nil && isJoined && maySpeak && !granted }

    /// Somebody at the display pressed "microphone" or "camera": only that
    /// asks the server for the right to send. Then only what was pressed
    /// goes on.
    private func askToSpeak(microphone wanted: Bool) {
        guard !askingToSpeak, phase == .inCall, wanted ? devices.microphone : devices.camera else { return }
        askingToSpeak = true
        problemTask?.cancel()
        speakProblem = nil
        speakTask = Task { await self.speak(microphone: wanted) }
    }

    private func endSpeaking() {
        speakTask?.cancel()
        speakTask = nil
        askingToSpeak = false
    }

    private func speak(microphone wanted: Bool) async {
        guard let api, let engine, let callId else { return endSpeaking() }
        do {
            let answer = try await api.callSpeak(callId: callId)
            guard !Task.isCancelled else { return }
            let allowed = answer.publish ?? Publish.allowing(microphone: false, camera: false)
            guard wanted ? allowed.microphone : allowed.camera else { throw APIError.status(403, code: nil, retryAfter: nil) }
            if let fresh = answer.media, TokenPlan.isValid(fresh, now: now) { media = fresh }
            // The running connection gets the right within a moment …
            var waited: TimeInterval = 0
            while !engine.canPublish, waited < Self.rightTimeout {
                try await pause(Self.rightPoll)
                waited += Self.rightPoll
            }
            guard !Task.isCancelled else { return }
            publish = allowed
            // … else the display connects anew with the fresh token.
            if !engine.canPublish, isJoined, let url = media?.url, let token = media?.token {
                reconnectTask?.cancel()
                phase = .reconnecting
                await engine.disconnect()
                guard !Task.isCancelled else { return }
                do {
                    try await engine.connect(url: url, token: token, microphone: false, camera: false)
                } catch {
                    guard !Task.isCancelled else { return }
                    endSpeaking()
                    tell(.failed)
                    return reconnectLater()
                }
                guard !Task.isCancelled else { return }
                phase = .inCall
            }
            if wanted { try await engine.setMicrophone(true) } else { try await engine.setCamera(true) }
            guard !Task.isCancelled else {
                // Closed again while it was switched on: off it goes.
                if wanted { try? await engine.setMicrophone(false) } else { try? await engine.setCamera(false) }
                return
            }
            if wanted { microphone = devices.microphone } else { camera = devices.camera }
            endSpeaking()
            reportMedia()
        } catch {
            guard !Task.isCancelled else { return }
            endSpeaking()
            switch error {
            case APIError.status(410, _, _), APIError.unauthorized:
                handleCallError(error as! APIError)
            case APIError.status(403, _, _):
                tell(.notAllowed)
            case is APIError:
                tell(.failed)
            default:
                tell(wanted ? .noMicrophone : .noCamera)
            }
        }
    }

    private func tell(_ problem: SpeakProblem) {
        speakProblem = problem
        problemTask?.cancel()
        problemTask = Task {
            do { try await self.pause(SpeakProblem.shownFor) } catch { return }
            self.speakProblem = nil
        }
    }
}

extension Publish {
    static func allowing(microphone: Bool, camera: Bool) -> Publish {
        Publish(microphone: Default(wrappedValue: microphone), camera: Default(wrappedValue: camera), screen: Default())
    }
}
