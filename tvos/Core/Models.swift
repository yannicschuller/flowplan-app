import Foundation

// The models of the display API (docs/specs/displays.md in
// yannicschuller/flowplan, contract v1). Field names are the contract's.

// MARK: - Pairing (§2)

public struct PairRequest: Codable, Sendable, Equatable {
    public var deviceId: String
    public var platform: String
    public var model: String
    public var appVersion: String
    public var osVersion: String
    public var lang: String

    public init(deviceId: String, platform: String = "tvos", model: String, appVersion: String, osVersion: String, lang: String) {
        self.deviceId = deviceId
        self.platform = platform
        self.model = model
        self.appVersion = appVersion
        self.osVersion = osVersion
        self.lang = lang
    }
}

/// The answer of `POST /api/display/pair`. `secret` is never shown or logged.
public struct PairStart: Codable, Sendable, Equatable, CustomStringConvertible, CustomReflectable {
    @Default<Blank> public var pairId: String
    @Default<Blank> public var secret: String
    @Default<Blank> public var code: String
    @Default<Blank> public var url: String
    @Default<Zero> public var expiresAt: Millis
    @Safe public var pollMs: Double?

    public var description: String { "PairStart(code: \(code), expiresAt: \(expiresAt))" }
    public var customMirror: Mirror { Mirror(self, children: ["code": code, "expiresAt": expiresAt]) }

    /// `K7QM2WPD` as `K7QM 2WPD`.
    public var groupedCode: String { PairStart.group(code) }

    public static func group(_ code: String) -> String {
        var out = ""
        for (index, character) in code.enumerated() {
            if index > 0, index % 4 == 0 { out.append(" ") }
            out.append(character)
        }
        return out
    }
}

public struct PairPoll: Codable, Sendable, Equatable, CustomStringConvertible, CustomReflectable {
    public enum State: String, Sendable { case waiting, paired }
    public var state: Open<State>
    @Safe public var pollMs: Double?
    @Safe public var token: String?
    @Safe public var display: DisplayIdentity?

    public var description: String { "PairPoll(state: \(state.raw))" }
    public var customMirror: Mirror { Mirror(self, children: ["state": state.raw]) }
}

public struct DisplayIdentity: Codable, Sendable, Equatable {
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
}

/// The display's token. Its value never appears in a description or a log.
public struct DisplayToken: Sendable, Equatable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public let value: String
    public init(_ value: String) { self.value = value }
    public var description: String { "DisplayToken(redacted)" }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: []) }
}

/// An error answer: `{ "error", "code" }`, for a room conflict with the
/// fresh state.
public struct ErrorBody: Codable, Sendable, Equatable {
    @Safe public var error: String?
    @Safe public var code: String?
    @Safe public var state: DisplayState?
}

// MARK: - State (§3)

public struct DisplayState: Codable, Sendable, Equatable {
    @Default<ZeroInt> public var version: Int
    @Default<Zero> public var at: Millis
    @Safe public var zone: String?
    @Safe public var lang: String?
    @Default<False> public var hour12: Bool
    @Safe public var display: DisplayInfo?
    @Safe public var brand: Brand?
    public var appearance: Open<Appearance>
    @Safe public var power: Power?
    @Safe public var message: AdminMessage?
    @Safe public var room: Room?
    @Safe public var playlist: Playlist?
    @Safe public var present: Present?
    @Safe public var call: CallState?
    /// Somebody sent their running call here (§8, #1518); absent on an
    /// older server.
    @Safe public var sent: Sent?
    @Safe public var share: Share?
    @Safe public var features: Features?

    public enum Appearance: String, Sendable { case dark, light, auto }

    /// `power` missing means on: only `on: false` is a black screen.
    public var isOn: Bool { power?.on ?? true }
}

public struct DisplayInfo: Codable, Sendable, Equatable {
    public enum Kind: String, Sendable { case room, door, wall }
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
    public var kind: Open<Kind>
}

public struct Brand: Codable, Sendable, Equatable {
    @Safe public var name: String?
    @Safe public var accent: String?
    @Safe public var logoUrl: String?
}

public struct Power: Codable, Sendable, Equatable {
    @Default<True> public var on: Bool
    @Safe public var until: Millis?
}

public struct AdminMessage: Codable, Sendable, Equatable {
    public enum Level: String, Sendable { case info, urgent }
    @Default<Blank> public var id: String
    @Default<Blank> public var text: String
    public var level: Open<Level>
    @Safe public var until: Millis?

    /// Anything but `info` is shown as urgent: a new level is never quieter
    /// than the one the app knows.
    public var isUrgent: Bool { level.known != .info }
}

public struct Playlist: Codable, Sendable, Equatable {
    @Safe public var rotateSeconds: Double?
    @Lossy public var items: [PlaylistItem]
    @Safe public var until: Millis?
}

public struct PlaylistItem: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    public var type: Open<ContentType>
    @Safe public var title: String?
    @Safe public var rev: String?
    @Safe public var seconds: Double?
}

public struct Present: Codable, Sendable, Equatable {
    public enum Kind: String, Sendable { case slides, board }
    @Default<Blank> public var id: String
    public var kind: Open<Kind>
    @Safe public var title: String?
    @Safe public var by: String?
    @Default<ZeroInt> public var count: Int
    @Default<ZeroInt> public var index: Int
}

public struct CallState: Codable, Sendable, Equatable {
    @Default<Blank> public var callId: String
    @Safe public var title: String?
    @Safe public var since: Millis?
}

/// A call somebody sent to this display: it joins by itself (§8, #1518).
public struct Sent: Codable, Sendable, Equatable {
    /// Of the sending, not of the call: a new one is a new sending, also
    /// of the same call.
    @Default<Blank> public var id: String
    @Default<Blank> public var callId: String
    @Safe public var title: String?
    /// Who sent it; may be empty.
    @Safe public var by: String?
    /// A display of one's own (`kind: wall`): it only watches and listens.
    @Default<False> public var listens: Bool

    /// Nothing can be joined without both.
    public var isValid: Bool { !id.isEmpty && !callId.isEmpty }
    /// The sender's name, or nil when nobody is named.
    public var sender: String? {
        guard let name = by?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return name
    }
}

public struct Share: Codable, Sendable, Equatable {
    @Safe public var code: String?
    @Safe public var url: String?
    @Safe public var expiresAt: Millis?
    @Safe public var active: ShareActive?
}

public struct ShareActive: Codable, Sendable, Equatable {
    /// Of this share: another id is another laptop in another media room.
    @Safe public var id: String?
    @Safe public var name: String?
    @Safe public var media: Media?
}

/// Access to the media server. The token never appears in a description.
public struct Media: Codable, Sendable, Equatable, CustomStringConvertible, CustomReflectable {
    @Safe public var url: String?
    @Safe public var token: String?
    @Safe public var expiresAt: Millis?
    public var description: String { "Media(url: \(url ?? "-"))" }
    public var customMirror: Mirror { Mirror(self, children: ["url": url as Any]) }
}

public struct Features: Codable, Sendable, Equatable {
    @Default<False> public var book: Bool
    @Default<False> public var checkin: Bool
    @Default<False> public var calls: Bool
    @Default<False> public var screenShare: Bool
    @Default<False> public var notes: Bool
}

// MARK: - Room (§4)

public struct Room: Codable, Sendable, Equatable {
    public enum Status: String, Sendable { case free, busy, checkin }
    public enum Source: String, Sendable { case flowplan, external }
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
    @Safe public var capacity: Int?
    @Lossy public var equipment: [String]
    public var status: Open<Status>
    @Safe public var statusUntil: Millis?
    @Safe public var current: Booking?
    @Lossy public var next: [Booking]
    @Safe public var book: BookOptions?
    @Lossy public var guestQr: [QRItem]
    public var source: Open<Source>
}

public struct Booking: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Default<Zero> public var start: Millis
    @Default<Zero> public var end: Millis
    @Default<False> public var `private`: Bool
    @Safe public var title: String?
    @Safe public var organizer: String?
    @Safe public var checkin: Checkin?
    @Safe public var join: Join?
    @Default<False> public var canEnd: Bool
    @Lossy public var canExtend: [Int]
}

public struct Checkin: Codable, Sendable, Equatable {
    @Default<False> public var required: Bool
    @Default<False> public var done: Bool
    @Safe public var by: Millis?
}

public struct Join: Codable, Sendable, Equatable {
    public enum Kind: String, Sendable { case flowplan, external }
    public var kind: Open<Kind>
    @Default<False> public var available: Bool
    @Safe public var reason: String?
}

public struct BookOptions: Codable, Sendable, Equatable {
    @Lossy public var minutes: [Int]
    @Safe public var maxMinutes: Int?
}

public struct QRItem: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Safe public var title: String?
    @Safe public var text: String?
    @Default<Blank> public var qr: String
}

/// The answer of a room action: `{ "ok": true, "state": State }`.
public struct RoomActionAnswer: Codable, Sendable, Equatable {
    @Default<False> public var ok: Bool
    @Safe public var state: DisplayState?
}

public enum RoomAction: String, Sendable { case book, checkin, extend, end }

public struct RoomActionBody: Codable, Sendable, Equatable {
    public var booking: String?
    public var minutes: Int?
    public init(booking: String? = nil, minutes: Int? = nil) {
        self.booking = booking
        self.minutes = minutes
    }
}

// MARK: - Heartbeat (§3)

public struct Heartbeat: Codable, Sendable, Equatable {
    public var appVersion: String
    public var osVersion: String
    public var showing: String
    public var uptime: Int
    public var error: String?

    public init(appVersion: String, osVersion: String, showing: String, uptime: Int, error: String?) {
        self.appVersion = appVersion
        self.osVersion = osVersion
        self.showing = showing
        self.uptime = uptime
        self.error = error
    }

    // `error` is sent as null when there is none.
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(appVersion, forKey: .appVersion)
        try container.encode(osVersion, forKey: .osVersion)
        try container.encode(showing, forKey: .showing)
        try container.encode(uptime, forKey: .uptime)
        try container.encode(error, forKey: .error)
    }
}

public struct OK: Codable, Sendable, Equatable {
    @Default<False> public var ok: Bool
}

// MARK: - Calls (§8)

public struct CallJoin: Codable, Sendable, Equatable {
    @Default<Blank> public var callId: String
    @Safe public var title: String?
    @Safe public var media: Media?
    @Safe public var me: String?
    @Safe public var publish: Publish?
    @Default<False> public var captions: Bool
    @Safe public var recording: Recording?
    /// Only for a call that was sent here.
    @Safe public var sent: SentJoin?
}

/// `sent` of the join answer: whether somebody at the display may switch
/// microphone and camera on (`call/speak`).
public struct SentJoin: Codable, Sendable, Equatable {
    @Safe public var by: String?
    @Default<False> public var speak: Bool
}

/// The answer of `call/speak`.
public struct SpeakAnswer: Codable, Sendable, Equatable {
    @Safe public var publish: Publish?
    @Safe public var media: Media?
}

public struct Publish: Codable, Sendable, Equatable {
    @Default<False> public var microphone: Bool
    @Default<False> public var camera: Bool
    @Default<False> public var screen: Bool
}

/// `recording` of a join answer and of a `recording` event (§8).
public struct Recording: Codable, Sendable, Equatable {
    public enum Status: String, Sendable { case asking, recording, stopping }
    public enum Kind: String, Sendable { case av, audio }
    /// A status the app does not know counts as `recording`: never quieter
    /// than what the app knows.
    public var status: Open<Status>
    public var kind: Open<Kind>
    /// Who started it; null when nobody is named.
    @Safe public var by: String?

    public init(status: Status, kind: Kind = .av, by: String? = nil) {
        self.status = Open(status)
        self.kind = Open(kind)
        self.by = by
    }

    /// The room is asked whether it agrees.
    public var isAsking: Bool { status.known == .asking }
    /// The sign "Recording" belongs on screen (asking is a question first).
    public var isRecording: Bool { status.known != .asking }
    public var isStopping: Bool { status.known == .stopping }
    /// Only the sound is recorded.
    public var audioOnly: Bool { kind.known == .audio }
}

public struct CallJoinBody: Codable, Sendable, Equatable {
    public var booking: String?
    public var callId: String?
    public var consent: Bool?
    public init(booking: String? = nil, callId: String? = nil, consent: Bool? = nil) {
        self.booking = booking
        self.callId = callId
        self.consent = consent
    }
}

public struct CallMediaBody: Codable, Sendable, Equatable {
    public var callId: String
    public var mic: Bool
    public var cam: Bool
    public init(callId: String, mic: Bool, cam: Bool) {
        self.callId = callId
        self.mic = mic
        self.cam = cam
    }
}

public struct MediaAnswer: Codable, Sendable, Equatable {
    @Safe public var media: Media?
}

// MARK: - Notes (§9)

public struct Notes: Codable, Sendable, Equatable {
    @Safe public var rev: String?
    @Safe public var title: String?
    @Lossy public var agenda: [Block]
    @Lossy public var tasks: [NoteTask]
    @Lossy public var decisions: [Decision]
    @Default<False> public var transcribing: Bool
    @Lossy public var summary: [Block]

    /// Something to show. A recording is announced without notes (§9): the
    /// answer then has `transcribing: true` and nothing else.
    public var hasContent: Bool {
        !agenda.isEmpty || !tasks.isEmpty || !decisions.isEmpty || !summary.isEmpty
    }
}

public struct NoteTask: Codable, Sendable, Equatable {
    @Default<Blank> public var text: String
    @Safe public var person: String?
    @Safe public var due: String?
    @Default<False> public var done: Bool
}

public struct Decision: Codable, Sendable, Equatable {
    @Default<Blank> public var text: String
}
