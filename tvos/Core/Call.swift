import Foundation

// A call's decisions (displays.md §8), without any view and without the
// media SDK: who is in it, what is large, when the bar hides, what an
// answer of the server means. CallModel.swift follows them; the app's
// LiveKit engine only reports what it sees.

/// One device in the media room, as the engine sees it.
public struct CallParticipant: Sendable, Equatable, Identifiable {
    /// The identity in the media room.
    public var id: String
    /// `metadata.person`: several devices of one person count as one.
    public var person: String
    public var name: String
    public var isLocal: Bool
    /// `metadata.room`: another room display.
    public var isRoom: Bool
    /// No microphone track, or a muted one.
    public var muted: Bool
    public var speaking: Bool
    /// A camera picture that is not muted.
    public var camera: Bool
    /// A shared screen.
    public var screen: Bool

    public init(id: String, person: String? = nil, name: String, isLocal: Bool = false, isRoom: Bool = false, muted: Bool = true, speaking: Bool = false, camera: Bool = false, screen: Bool = false) {
        self.id = id
        self.person = person.flatMap { $0.isEmpty ? nil : $0 } ?? id
        self.name = name
        self.isLocal = isLocal
        self.isRoom = isRoom
        self.muted = muted
        self.speaking = speaking
        self.camera = camera
        self.screen = screen
    }

    /// `participant.metadata` = `{ "person", "device", "room"? }` (§8).
    public struct Metadata: Decodable, Sendable, Equatable {
        @Safe public var person: String?
        @Safe public var device: String?
        @Default<False> public var room: Bool

        public static func parse(_ text: String?) -> Metadata? {
            guard let text, let data = text.data(using: .utf8) else { return nil }
            return try? JSONDecoder.display.decode(Metadata.self, from: data)
        }
    }
}

/// What a tile shows: a person (all their devices together) or a screen.
public struct CallTile: Sendable, Equatable, Identifiable {
    public enum Kind: Sendable, Equatable { case person, screen }
    public var id: String
    public var kind: Kind
    public var name: String
    /// The device whose picture the tile shows (its camera or its screen).
    public var device: String
    public var muted: Bool
    public var speaking: Bool
    public var video: Bool
    public var isRoom: Bool

    public init(id: String, kind: Kind, name: String, device: String, muted: Bool, speaking: Bool, video: Bool, isRoom: Bool) {
        self.id = id
        self.kind = kind
        self.name = name
        self.device = device
        self.muted = muted
        self.speaking = speaking
        self.video = video
        self.isRoom = isRoom
    }
}

/// The view the remote toggles between.
public enum CallView: String, Sendable, CaseIterable {
    case gallery
    case speaker
}

/// What is on screen in a call.
public enum CallLayout: Sendable, Equatable {
    /// Nobody else is here yet.
    case alone
    /// Up to `galleryLimit` tiles of equal size; `more` are not shown.
    case gallery([CallTile], more: Int)
    /// One large tile and a strip of the others.
    case large(CallTile, strip: [CallTile], more: Int)

    public static let galleryLimit = 9
    public static let stripLimit = 5

    /// - Parameters:
    ///   - participants: everybody but this room.
    ///   - view: what the remote chose.
    ///   - lastSpoke: when each person last spoke, for the speaker view.
    public static func decide(_ participants: [CallParticipant], view: CallView, lastSpoke: [String: Date]) -> CallLayout {
        let tiles = CallPeople.tiles(participants)
        let people = tiles.filter { $0.kind == .person }
        guard !tiles.isEmpty else { return .alone }
        // A shared screen is always large, with the people in a strip.
        if let screen = tiles.first(where: { $0.kind == .screen }) {
            let rest = tiles.filter { $0.id != screen.id }
            return .large(screen, strip: Array(rest.prefix(stripLimit)), more: max(0, rest.count - stripLimit))
        }
        switch view {
        case .gallery:
            return .gallery(Array(people.prefix(galleryLimit)), more: max(0, people.count - galleryLimit))
        case .speaker:
            let main = speaker(people, lastSpoke: lastSpoke) ?? people[0]
            let rest = people.filter { $0.id != main.id }
            return .large(main, strip: Array(rest.prefix(stripLimit)), more: max(0, rest.count - stripLimit))
        }
    }

    /// Whoever speaks now, else whoever spoke last, else the first with a picture.
    static func speaker(_ people: [CallTile], lastSpoke: [String: Date]) -> CallTile? {
        if let now = people.first(where: \.speaking) { return now }
        let spoke = people.compactMap { tile in lastSpoke[tile.id].map { (tile, $0) } }.max { $0.1 < $1.1 }
        return spoke?.0 ?? people.first(where: \.video)
    }
}

public enum CallPeople {
    /// One tile per person (their devices together: speaking if one speaks,
    /// muted if all are, the picture of the first device with a camera) and
    /// one per shared screen, in the order they came.
    public static func tiles(_ participants: [CallParticipant]) -> [CallTile] {
        var order: [String] = []
        var groups: [String: [CallParticipant]] = [:]
        for participant in participants where !participant.isLocal {
            if groups[participant.person] == nil { order.append(participant.person) }
            groups[participant.person, default: []].append(participant)
        }
        var tiles: [CallTile] = []
        for person in order {
            let devices = groups[person] ?? []
            let first = devices[0]
            let pictured = devices.first(where: \.camera) ?? devices.first(where: \.speaking) ?? first
            tiles.append(CallTile(
                id: "person:\(person)", kind: .person, name: devices.first(where: { !$0.name.isEmpty })?.name ?? "",
                device: pictured.id, muted: devices.allSatisfy(\.muted), speaking: devices.contains(where: \.speaking),
                video: pictured.camera, isRoom: devices.allSatisfy(\.isRoom)
            ))
        }
        for participant in participants where participant.screen && !participant.isLocal {
            tiles.append(CallTile(id: "screen:\(participant.id)", kind: .screen, name: participant.name, device: participant.id, muted: true, speaking: false, video: true, isRoom: participant.isRoom))
        }
        return tiles
    }

    /// How many people are in the call besides this room.
    public static func count(_ participants: [CallParticipant]) -> Int {
        Set(participants.filter { !$0.isLocal }.map(\.person)).count
    }
}

/// The remote's bar: it hides after a while without a press; the
/// microphone's state stays on screen all the time (the view's business).
public enum CallControls {
    public static let hideAfter: TimeInterval = 8

    public static func visible(lastInput: Date?, now: Date) -> Bool {
        guard let lastInput else { return true }
        return now.timeIntervalSince(lastInput) < hideAfter
    }
}

/// A line of captions: shown for 6 s, never stored (§8).
public struct Caption: Sendable, Equatable, Identifiable {
    public static let shownFor: TimeInterval = 6
    public let id: UUID
    public var name: String
    public var text: String
    public var until: Date

    public init(id: UUID = UUID(), name: String, text: String, until: Date) {
        self.id = id
        self.name = name
        self.text = text
        self.until = until
    }

    /// The newest lines still due, at most `limit`, oldest first.
    public static func shown(_ captions: [Caption], now: Date, limit: Int = 2) -> [Caption] {
        Array(captions.filter { $0.until > now }.suffix(limit))
    }
}

/// What the room brings into a call: a camera and a microphone come only
/// from an iPhone or iPad nearby (Continuity Camera). Without them the room
/// joins as a viewer and says so.
public struct CallDevices: Sendable, Equatable {
    public var camera: Bool
    public var microphone: Bool
    /// The system lets the app present the device picker (Apple TV 4K 2nd
    /// generation and newer, tvOS 17).
    public var pickerSupported: Bool
    /// Camera or microphone access was refused in Settings.
    public var denied: Bool

    public init(camera: Bool = false, microphone: Bool = false, pickerSupported: Bool = false, denied: Bool = false) {
        self.camera = camera
        self.microphone = microphone
        self.pickerSupported = pickerSupported
        self.denied = denied
    }

    public var viewerOnly: Bool { !camera && !microphone }
}

/// How a call ended, for the sentence shown for a few seconds afterwards.
public enum CallEnd: Sendable, Equatable {
    /// 410 `ended`, the `ended` event, or the media room closed for good.
    case ended
    /// The room left by itself (the remote, standby).
    case left
    /// 409 `full`
    case full
    /// 403 `not_allowed`
    case notAllowed
    /// 409 `no_media_server`
    case noMediaServer
    /// No answer, the media server unreachable, anything else.
    case failed

    public static let shownFor: TimeInterval = 6
}

/// What an error answer of `POST /api/display/call/join` means.
public enum JoinOutcome: Sendable, Equatable {
    /// 428 `consent`: ask on the screen, then join with `consent: true`.
    case askConsent
    /// 409 `not_started`: nobody started the call; the button waits and
    /// tries again by itself.
    case wait
    case unpaired
    /// Network trouble: try again a few times.
    case retry
    case end(CallEnd)

    public static let waitInterval: TimeInterval = 10

    public static func decide(_ error: APIError) -> JoinOutcome {
        switch error {
        case .unauthorized: return .unpaired
        case .unreachable, .undecodable: return .retry
        case .status(428, _, _): return .askConsent
        case .status(409, "not_started", _): return .wait
        case .status(409, "full", _): return .end(.full)
        case .status(409, "no_media_server", _): return .end(.noMediaServer)
        case .status(403, _, _): return .end(.notAllowed)
        case .status(429, _, _), .status(500...599, _, _): return .retry
        case .conflict(let code, _) where code == "not_started": return .wait
        default: return .end(.failed)
        }
    }
}

/// What a failed join of a call that was sent here means (§8): it is tried
/// again every 10 seconds while the state names it, unless the server says
/// that it is over or not for this display.
public enum SentOutcome: Sendable, Equatable {
    case askConsent
    case unpaired
    case again(after: TimeInterval)
    case end(CallEnd)

    public static let againInterval: TimeInterval = 10
    /// The server takes a display out that has not joined after 3 minutes;
    /// a little later the display gives up as well when it hears nothing.
    public static let deadline: TimeInterval = 3 * 60 + 10

    /// - Parameter listens: a display of one's own is never asked.
    public static func decide(_ error: APIError, listens: Bool) -> SentOutcome {
        switch error {
        case .unauthorized: return .unpaired
        case .status(428, _, _) where !listens: return .askConsent
        case .status(410, _, _): return .end(.ended)
        case .status(403, _, _): return .end(.notAllowed)
        case .status(409, "no_media_server", _): return .end(.noMediaServer)
        case .status(_, _, let retryAfter): return .again(after: max(againInterval, retryAfter ?? 0))
        default: return .again(after: againInterval)
        }
    }
}

/// Why the microphone or the camera did not go on after a press in a call
/// that was sent here; shown for a few seconds.
public enum SpeakProblem: Sendable, Equatable {
    /// 403 of `call/speak`
    case notAllowed
    case failed
    case noMicrophone
    case noCamera

    public static let shownFor: TimeInterval = 8
}

/// When to ask for a new media token: a minute before it ends, so that a
/// reconnect always has one that works (§8: needed after `expiresAt`, a
/// running connection lives on).
public enum TokenPlan {
    public static func renewIn(expiresAt: Millis?, now: Date) -> TimeInterval {
        guard let expiresAt, expiresAt > 0 else { return 4 * 60 }
        return max(10, expiresAt.date.timeIntervalSince(now) - 60)
    }

    public static func isValid(_ media: Media?, now: Date) -> Bool {
        guard let media, media.url?.isEmpty == false, media.token?.isEmpty == false else { return false }
        guard let expiresAt = media.expiresAt, expiresAt > 0 else { return true }
        return expiresAt.date > now.addingTimeInterval(5)
    }
}

extension Booking {
    /// A call the display can join from the room view: the server's own
    /// (`join.kind: flowplan`), with `features.calls`.
    public func joinable(_ features: Features?) -> Bool {
        guard features?.calls == true, let join, join.kind.known == .flowplan else { return false }
        // `not_started` keeps the button: it waits for the start (§8).
        return join.available || join.reason == "not_started"
    }
}
