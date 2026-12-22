import Foundation
import Observation
import os

let log = Logger(subsystem: "app.flowplan.mobile", category: "display")

/// What the app tells the server about itself when pairing and in the
/// heartbeat.
public struct DeviceInfo: Sendable, Equatable {
    public var model: String
    public var appVersion: String
    public var build: String
    public var osVersion: String
    public var lang: String

    public init(model: String, appVersion: String, build: String, osVersion: String, lang: String) {
        self.model = model
        self.appVersion = appVersion
        self.build = build
        self.osVersion = osVersion
        self.lang = lang
    }
}

/// The display's state machine: setup, pairing (§2) and following the
/// server's state (§3). The views only read it and call its methods; the
/// decisions about the screen are pure functions in Screen.swift.
@MainActor
@Observable
public final class DisplayModel {
    public enum Phase: Equatable, Sendable {
        case starting
        case setup(address: String, problem: ServerAddress.Problem?)
        case pairing(PairingScreen)
        case display
    }

    public enum PairingScreen: Equatable, Sendable {
        case requesting
        case code(code: String, url: String)
        /// 403 `declined`: offers "New code" (and asks for one by itself after a while).
        case declined
        /// 403 `displays_off`
        case displaysOff
        /// 404: the server is older than displays.
        case serverTooOld
        /// 429: too many pairings from this address.
        case tooMany
        /// No answer.
        case unreachable
    }

    public private(set) var phase: Phase = .starting
    public private(set) var server: ServerAddress?
    public private(set) var state: DisplayState?
    public private(set) var health = ConnectionHealth()
    public private(set) var clock = ServerClock()
    public private(set) var streamConnected = false
    /// The display's name is shown large until then (`identify`).
    public private(set) var identifyUntil: Date?
    /// The room button being sent (RoomActions.swift); nil when none is.
    public internal(set) var roomPress: RoomPress?
    /// The sentence after a press, shown until `roomNoticeUntil`.
    public internal(set) var roomNotice: RoomNotice?
    public internal(set) var roomNoticeUntil: Date?
    /// "Join" in the corner of a presentation or a laptop's screen counts
    /// its 20 seconds from then (RoomActions.swift).
    public internal(set) var joinOfferSince: Date?
    /// Someone pressed a button on the playlist: the room view stays until then.
    public internal(set) var roomAskedUntil: Date?
    /// 403 `displays_off` to the paired display (§2): it keeps its token,
    /// shows nothing of the old content, only that displays are switched
    /// off, and asks again every 60 s.
    public private(set) var displaysOff = false
    /// A state of a newer `version` than this app knows (§3): the last view
    /// stays, and the screen says that the app needs an update.
    public private(set) var needsUpdate = false
    /// The state's `version` this app knows.
    public nonisolated static let stateVersion = 1
    /// The name the server gave when pairing, until the state names it.
    public private(set) var pairedName: String?
    /// Items that answered `unavailable` (skipped by the playlist).
    public private(set) var skipped: Set<String> = []
    /// `content` events: the newest rev of an item, to load again (§5).
    public private(set) var contentRevs: [String: String] = [:]

    public let device: DeviceInfo
    public let allowLocalHTTP: Bool
    /// The call the room is in, or on its way into (CallModel.swift).
    public let call = CallModel()
    /// The playlist as it plays: contents, rotation, the remote (§5).
    @ObservationIgnored public let content: ContentModel
    /// Presenting: slides, pointer, zoom, the remote (§7, Present.swift).
    @ObservationIgnored public let present: PresentModel
    /// The live notes of the running booking (§9, LiveNotes.swift).
    @ObservationIgnored public let notes: NotesModel

    @ObservationIgnored private let transport: HTTPTransport
    @ObservationIgnored private let store: PairingStore
    @ObservationIgnored private let preferences: DisplayPreferences
    @ObservationIgnored private let cache: StateCache
    @ObservationIgnored let now: @MainActor () -> Date
    @ObservationIgnored private let random: @MainActor () -> Double
    @ObservationIgnored let sleep: @Sendable (TimeInterval) async throws -> Void
    @ObservationIgnored private let launched: Date

    @ObservationIgnored var api: DisplayAPI?
    @ObservationIgnored private var etag: String?
    /// The slide the state of that tag names, and how many `present` events
    /// have moved the kept state on since.
    @ObservationIgnored private var taggedIndex: Int?
    @ObservationIgnored private var moves = 0
    @ObservationIgnored private var pairingTask: Task<Void, Never>?
    @ObservationIgnored private var stateTask: Task<Void, Never>?
    @ObservationIgnored private var eventsTask: Task<Void, Never>?
    @ObservationIgnored private var heartbeatTask: Task<Void, Never>?
    @ObservationIgnored var trigger = Trigger()
    @ObservationIgnored private var parser = SSEParser()
    @ObservationIgnored private var lastSign = Date.distantPast

    public init(
        device: DeviceInfo,
        allowLocalHTTP: Bool,
        transport: HTTPTransport = URLSessionTransport(),
        store: PairingStore = KeychainPairingStore(),
        preferences: DisplayPreferences = DisplayPreferences(),
        cache: StateCache = StateCache(),
        contentCache: ContentDiskCache = ContentDiskCache(),
        now: @escaping @MainActor () -> Date = { Date() },
        random: @escaping @MainActor () -> Double = { Double.random(in: 0...1) },
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    ) {
        self.device = device
        self.allowLocalHTTP = allowLocalHTTP
        self.transport = transport
        self.store = store
        self.preferences = preferences
        self.cache = cache
        self.now = now
        self.random = random
        self.sleep = sleep
        launched = now()
        content = ContentModel(disk: contentCache, now: now, sleep: sleep)
        present = PresentModel(now: now, sleep: sleep)
        notes = NotesModel(now: now)
        call.display = self
    }

    // MARK: - What the views ask

    /// The server's time now.
    public func serverNow(_ local: Date? = nil) -> Date { clock.now(local ?? now()) }

    public func screen(at local: Date? = nil) -> Screen? {
        guard let state else { return nil }
        let time = serverNow(local)
        let skipped = skipped.union(content.unavailable)
        let joined = call.isJoined ? call.callId : nil
        let screen = Screen.decide(state, now: time, joinedCall: joined, sentCall: call.sentCall, skipped: skipped, roomAsked: roomAsked(at: local), notes: notes.shown)
        guard case .playlist = screen else { return screen }
        // Which item: the playlist as it plays (ContentModel), not the clock.
        if let item = content.current { return .playlist(item) }
        return Screen.decide(state, now: time, joinedCall: joined, sentCall: call.sentCall, skipped: skipped.union(state.playlist?.items.map(\.id) ?? []), roomAsked: roomAsked(at: local), notes: notes.shown)
    }

    /// A content of the playlist (§5); 401 unpairs as everywhere.
    public func loadContent(id: String, etag: String?) async throws -> Fetched<Content> {
        guard let api else { throw CancellationError() }
        do {
            return try await api.content(id: id, etag: etag)
        } catch {
            handle(error, during: "content")
            throw error
        }
    }

    /// A picture the server named (§5); only paths of this server.
    public func loadMedia(path: String, width: Int) async throws -> Data {
        guard let api else { throw CancellationError() }
        do {
            return try await api.media(path: path, width: width)
        } catch {
            handle(error, during: "media")
            throw error
        }
    }

    /// A slide of the presentation (§7).
    public func loadSlide(present id: String, index: Int, etag: String?) async throws -> Fetched<Slide> {
        guard let api else { throw CancellationError() }
        do {
            return try await api.slide(present: id, index: index, etag: etag)
        } catch {
            handle(error, during: "slide")
            throw error
        }
    }

    public var displayName: String { state?.display?.name ?? pairedName ?? "" }

    /// The screen saver stays off while something is shown: the display and
    /// the pairing code (somebody walks over to enter it).
    public var keepsAwake: Bool {
        switch phase {
        case .display, .pairing(.code): true
        default: false
        }
    }

    public func showsMark(at local: Date? = nil) -> Bool { phase == .display && health.showsMark(now: local ?? now()) }

    public func isStale(at local: Date? = nil) -> Bool { health.isStale(now: local ?? now()) }

    public var uptime: Int { Int(now().timeIntervalSince(launched)) }

    // MARK: - Start, setup, pairing

    public func start() {
        guard phase == .starting else { return }
        if let pairing = store.load() {
            log.info("paired with \(pairing.server.label, privacy: .public)")
            pairedName = pairing.name
            startDisplay(pairing)
        } else {
            phase = .setup(address: preferences.lastServer ?? ServerAddress.hosted, problem: nil)
        }
    }

    public func submit(address: String) {
        switch ServerAddress.parse(address, allowLocalHTTP: allowLocalHTTP) {
        case .failure(let problem):
            phase = .setup(address: address, problem: problem)
        case .success(let server):
            preferences.lastServer = server.url.absoluteString
            startPairing(server)
        }
    }

    /// Back to the address, from any pairing screen.
    public func changeServer() {
        Task { await call.close(.left, tellServer: false) }
        stopAll()
        phase = .setup(address: server?.url.absoluteString ?? preferences.lastServer ?? ServerAddress.hosted, problem: nil)
    }

    /// "New code" and "Try again": at once, without waiting for the next try.
    public func newCode() {
        guard let server else { return }
        startPairing(server)
    }

    /// Hidden menu → "Pair again": signs out at the server (if it answers),
    /// forgets the token and shows a new code.
    public func pairAgain() async {
        guard let server else { return }
        await call.close(.left, tellServer: true)
        let api = self.api
        stopAll()
        store.delete()
        cache.clear()
        state = nil
        content.clear()
        if let api {
            // Best effort, briefly: the display is unpaired here either way.
            _ = await withTaskGroup(of: Void.self) { group in
                group.addTask { try? await api.signOut() }
                group.addTask { try? await Task.sleep(for: .seconds(5)) }
                await group.next()
                group.cancelAll()
            }
        }
        startPairing(server)
    }

    private func startPairing(_ server: ServerAddress) {
        stopAll()
        self.server = server
        state = nil
        etag = nil
        api = DisplayAPI(server: server, transport: transport, lang: device.lang)
        phase = .pairing(.requesting)
        let request = PairRequest(deviceId: preferences.deviceId, model: device.model, appVersion: device.appVersion, osVersion: device.osVersion, lang: device.lang)
        pairingTask = Task { await self.pairingLoop(request) }
    }

    private enum PollOutcome {
        case paired(String, DisplayIdentity?)
        case expired
        case declined
    }

    private func pairingLoop(_ request: PairRequest) async {
        guard let api else { return }
        var failures = 0
        while !Task.isCancelled {
            do {
                let start = try await api.pair(request)
                failures = 0
                guard !start.pairId.isEmpty, !start.code.isEmpty else { throw APIError.undecodable }
                phase = .pairing(.code(code: start.code, url: start.url))
                switch try await poll(start, api: api) {
                case .paired(let token, let display):
                    finishPairing(token: token, display: display)
                    return
                case .expired:
                    // A new code without a word on the screen (§2).
                    log.info("pairing code expired, asking for a new one")
                case .declined:
                    phase = .pairing(.declined)
                    try await sleep(120)
                }
            } catch is CancellationError {
                return
            } catch let error as APIError {
                if Task.isCancelled { return }
                log.error("pairing: \(error.code, privacy: .public)")
                let wait: TimeInterval
                switch error {
                case .status(403, let code, _) where code == "displays_off":
                    phase = .pairing(.displaysOff)
                    wait = 60
                case .status(404, _, _):
                    phase = .pairing(.serverTooOld)
                    wait = 300
                case .status(429, _, let retryAfter):
                    phase = .pairing(.tooMany)
                    wait = max(5, retryAfter ?? 60)
                default:
                    phase = .pairing(.unreachable)
                    wait = Backoff.delay(attempt: failures, random: random())
                    failures += 1
                }
                do { try await sleep(wait) } catch { return }
            } catch {
                return
            }
        }
    }

    private func poll(_ start: PairStart, api: DisplayAPI) async throws -> PollOutcome {
        let began = now()
        var interval = max(1, (start.pollMs ?? 3000) / 1000)
        var failures = 0
        while true {
            try await sleep(interval)
            // The code lives 10 minutes; the server's clock may differ, so
            // count locally as well.
            if now().timeIntervalSince(began) > 10 * 60 + 30 { return .expired }
            do {
                let answer = try await api.poll(pairId: start.pairId, secret: start.secret)
                failures = 0
                if answer.state.known == .paired, let token = answer.token, !token.isEmpty { return .paired(token, answer.display) }
                if let next = answer.pollMs { interval = max(1, next / 1000) }
            } catch APIError.status(410, _, _) {
                return .expired
            } catch APIError.status(403, let code, _) where code == "declined" {
                return .declined
            } catch APIError.status(403, let code, let retryAfter) {
                throw APIError.status(403, code: code, retryAfter: retryAfter)
            } catch APIError.status(429, _, let retryAfter) {
                try await sleep(max(interval, retryAfter ?? 10))
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                // Keep the code on screen and keep asking, a little slower.
                failures += 1
                try await sleep(min(30, Double(failures) * interval))
            }
        }
    }

    private func finishPairing(token: String, display: DisplayIdentity?) {
        guard let server else { return }
        let pairing = Pairing(server: server, token: token, name: display?.name)
        do {
            try store.save(pairing)
        } catch {
            log.error("keychain: \(String(describing: error), privacy: .public)")
        }
        log.info("paired as \(display?.name ?? "-", privacy: .public)")
        pairedName = display?.name
        startDisplay(pairing)
    }

    // MARK: - Following the state

    private func startDisplay(_ pairing: Pairing) {
        stopAll()
        server = pairing.server
        api = DisplayAPI(server: pairing.server, transport: transport, token: DisplayToken(pairing.token), lang: device.lang)
        content.configure(server: pairing.server) { [weak self] id, etag in
            guard let self else { throw CancellationError() }
            return try await self.loadContent(id: id, etag: etag)
        }
        if state == nil, let entry = cache.load(server: pairing.server) {
            state = entry.state
            health = ConnectionHealth(lastContact: entry.receivedAt, lastError: "cached")
        }
        content.update(state?.playlist)
        present.configure(
            loader: { [weak self] id, index, etag in
                guard let self else { throw CancellationError() }
                return try await self.loadSlide(present: id, index: index, etag: etag)
            },
            mover: { [weak self] id, index in
                guard let self, let api = self.api else { throw CancellationError() }
                do {
                    try await api.move(present: id, index: index)
                } catch {
                    self.handle(error, during: "present")
                    throw error
                }
            },
            refresh: { [weak self] in self?.trigger.fire() }
        )
        notes.configure(
            loader: { [weak self] etag in
                guard let self, let api = self.api else { throw CancellationError() }
                do {
                    return try await api.notes(etag: etag)
                } catch APIError.status(404, let code, let retryAfter) {
                    throw APIError.status(404, code: code, retryAfter: retryAfter)
                } catch {
                    self.handle(error, during: "notes")
                    throw error
                }
            },
            streamUp: { [weak self] in self?.streamConnected ?? false }
        )
        present.update(state?.present)
        phase = .display
        trigger = Trigger()
        stateTask = Task { await self.stateLoop() }
        eventsTask = Task { await self.eventsLoop() }
        heartbeatTask = Task { await self.heartbeatLoop() }
    }

    private func stopAll() {
        for task in [pairingTask, stateTask, eventsTask, heartbeatTask] { task?.cancel() }
        pairingTask = nil
        stateTask = nil
        eventsTask = nil
        heartbeatTask = nil
        trigger.fire()
        streamConnected = false
        present.clear()
        notes.clear()
    }

    /// 401 on any call: forget the token and pair again (§2).
    func lostPairing() {
        log.info("token refused, pairing again")
        guard let server else { return }
        Task { await call.close(.failed, tellServer: false) }
        store.delete()
        cache.clear()
        content.clear()
        state = nil
        pairedName = nil
        startPairing(server)
    }

    /// Standby or the home screen: the room leaves its call (§8).
    public func enteredBackground() async {
        await call.leaveForStandby()
    }

    /// Back from standby or the home screen: read the state at once and
    /// connect the event stream again without waiting.
    public func becameActive() {
        switch phase {
        case .display:
            eventsTask?.cancel()
            eventsTask = Task { await self.eventsLoop() }
            heartbeatTask?.cancel()
            heartbeatTask = Task { await self.heartbeatLoop() }
            trigger.fire()
        case .pairing(.unreachable), .pairing(.displaysOff), .pairing(.serverTooOld):
            newCode()
        default:
            break
        }
    }

    private func stateLoop() async {
        while !Task.isCancelled {
            await refreshState()
            if Task.isCancelled { return }
            let wait = displaysOff ? 60 : RefreshPlan.next(state, now: serverNow(), fallback: streamConnected ? 15 * 60 : 60)
            await trigger.wait(upTo: wait)
        }
    }

    /// Reads the state; 304 keeps it.
    /// - Parameter full: without `If-None-Match`, only for a fresh token of a
    ///   shared screen: the token is not part of the tag, a 304 has none (§8).
    public func refreshState(full: Bool = false) async {
        guard let api else { return }
        let before = moves
        do {
            switch try await api.state(etag: full ? nil : etag) {
            case .fresh(let fresh, let tag):
                apply(fresh, etag: tag)
            case .notModified:
                health.succeeded(at: now())
                // The server is where its tag was made; an event may have
                // moved the kept state on, and the one back was lost.
                if moves == before, let taggedIndex, let present = state?.present, present.index != taggedIndex {
                    state?.present?.index = taggedIndex
                    self.present.update(state?.present)
                }
            }
        } catch {
            handle(error, during: "state")
        }
    }

    func apply(_ fresh: DisplayState, etag tag: String?) {
        let received = now()
        displaysOff = false
        if fresh.version > Self.stateVersion {
            // Not understood: the last view stays (§3).
            if !needsUpdate { log.error("state version \(fresh.version, privacy: .public) is newer than this app") }
            needsUpdate = true
            // Its tag, so that the next change (back to a known version
            // too) is not a 304.
            etag = tag
            health.succeeded(at: received)
            return
        }
        needsUpdate = false
        clock = ServerClock(serverAt: fresh.at, receivedAt: received)
        etag = tag
        health.succeeded(at: received)
        state = fresh
        taggedIndex = fresh.present?.index
        call.stateChanged(fresh)
        content.update(fresh.playlist)
        present.update(fresh.present)
        notes.update(wanted: NotesModel.wanted(fresh, now: serverNow(received)))
        if let server { cache.save(fresh, server: server, receivedAt: received) }
    }

    private func handle(_ error: Error, during what: String) {
        if error is CancellationError || Task.isCancelled { return }
        guard let error = error as? APIError else { return }
        log.error("\(what, privacy: .public): \(error.code, privacy: .public)")
        if error == .unauthorized {
            lostPairing()
        } else if case .status(403, "displays_off", _) = error {
            health.failed(error.code)
            switchedOff()
        } else {
            health.failed(error.code)
        }
    }

    /// Displays switched off while paired: the token stays, the content goes
    /// from the screen (and a call is left).
    private func switchedOff() {
        guard !displaysOff else { return }
        log.info("displays are switched off")
        displaysOff = true
        Task { await call.close(.left, tellServer: false) }
    }

    private struct Silent: Error {}
    private struct Ended: Error {}

    private func eventsLoop() async {
        var attempt = 0
        while !Task.isCancelled {
            guard let api else { return }
            do {
                let lines = try await api.events()
                streamConnected = true
                attempt = 0
                health.succeeded(at: now())
                lastSign = now()
                parser = SSEParser()
                // The state is the truth after a reconnect.
                trigger.fire()
                try await withThrowingTaskGroup(of: Void.self) { group in
                    group.addTask {
                        for try await line in lines { await self.receive(line) }
                        throw Ended()
                    }
                    group.addTask {
                        while true {
                            try await Task.sleep(for: .seconds(5))
                            if await self.silence() > 60 { throw Silent() }
                        }
                    }
                    defer { group.cancelAll() }
                    try await group.next()
                }
            } catch is Silent {
                log.info("event stream silent, reconnecting")
            } catch is Ended {
                log.info("event stream ended")
            } catch {
                handle(error, during: "events")
            }
            if Task.isCancelled { return }
            if case .display = phase {} else { return }
            if streamConnected {
                streamConnected = false
                // Down: the state loop falls back to reading every 60 s.
                trigger.fire()
            }
            let delay = Backoff.delay(attempt: attempt, random: random())
            attempt += 1
            do { try await sleep(delay) } catch { return }
        }
    }

    private func silence() -> TimeInterval { now().timeIntervalSince(lastSign) }

    private func receive(_ line: String) {
        lastSign = now()
        if let message = parser.feed(line) { handle(DisplayEvent(message)) }
    }

    public func handle(_ event: DisplayEvent) {
        switch event {
        case .state:
            trigger.fire()
        case .content(let id, let rev):
            if let rev { contentRevs[id] = rev }
            skipped.remove(id)
            content.invalidate(id, rev: rev)
        case .present(let move):
            guard state?.present?.id == move.id else { return }
            if let index = move.index {
                state?.present?.index = index
                moves += 1
            }
            present.apply(move)
        case .notes(let rev):
            notes.changed(rev: rev)
        case .call(let event):
            call.handle(event)
        case .identify:
            identifyUntil = now().addingTimeInterval(10)
        case .reload:
            etag = nil
            skipped = []
            contentRevs = [:]
            cache.clear()
            content.reset()
            present.clear()
            notes.clear()
            trigger.fire()
        case .unknown(let name):
            log.debug("unknown event \(name, privacy: .public)")
        }
    }

    private func heartbeatLoop() async {
        // After the first answer of the state, so `showing` is known.
        do { try await sleep(5) } catch { return }
        while !Task.isCancelled {
            guard let api else { return }
            let showing = call.isJoined ? "call" : screen()?.showing ?? "off"
            let beat = Heartbeat(appVersion: device.appVersion, osVersion: device.osVersion, showing: showing, uptime: uptime, error: health.lastError)
            do {
                try await api.heartbeat(beat)
                health.succeeded(at: now())
            } catch {
                handle(error, during: "heartbeat")
            }
            do { try await sleep(60) } catch { return }
        }
    }
}

/// Wakes a waiting loop early (an event, coming back from standby).
@MainActor
final class Trigger {
    private var continuation: CheckedContinuation<Void, Never>?
    private var pending = false
    private var generation = 0

    func fire() {
        if let continuation {
            self.continuation = nil
            continuation.resume()
        } else {
            pending = true
        }
    }

    func wait(upTo seconds: TimeInterval) async {
        if pending {
            pending = false
            return
        }
        generation += 1
        let mine = generation
        let timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.generation == mine, let continuation = self.continuation else { return }
            self.continuation = nil
            continuation.resume()
        }
        await withCheckedContinuation { self.continuation = $0 }
        timer.cancel()
    }
}
