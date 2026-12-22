import Foundation
import Testing
@testable import FlowplanCore

/// A call's decisions without a view and without LiveKit (§8).
@Suite("Calls: decisions")
struct CallTests {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder.display.decode(T.self, from: Data(json.utf8))
    }

    private func person(_ id: String, person: String? = nil, name: String? = nil, muted: Bool = true, speaking: Bool = false, camera: Bool = true, screen: Bool = false, local: Bool = false) -> CallParticipant {
        CallParticipant(id: id, person: person, name: name ?? id.capitalized, isLocal: local, muted: muted, speaking: speaking, camera: camera, screen: screen)
    }

    @Test func devicesOfOnePersonAreOneTile() {
        let list = [
            person("room", local: true),
            person("anna-laptop", person: "anna", name: "Anna", muted: true, camera: false),
            person("anna-phone", person: "anna", name: "Anna", muted: false, speaking: true, camera: true),
            person("ben", name: "Ben"),
        ]
        let tiles = CallPeople.tiles(list)
        #expect(tiles.map(\.id) == ["person:anna", "person:ben"])
        #expect(tiles[0].device == "anna-phone")
        #expect(tiles[0].muted == false)
        #expect(tiles[0].speaking)
        #expect(tiles[0].video)
        #expect(CallPeople.count(list) == 2)
    }

    @Test func aloneWithoutOthers() {
        #expect(CallLayout.decide([person("room", local: true)], view: .gallery, lastSpoke: [:]) == .alone)
    }

    @Test func galleryShowsNineAndCountsTheRest() {
        let list = (0..<12).map { person("p\($0)") }
        guard case .gallery(let tiles, let more) = CallLayout.decide(list, view: .gallery, lastSpoke: [:]) else { Issue.record("no gallery"); return }
        #expect(tiles.count == 9)
        #expect(more == 3)
    }

    @Test func speakerViewShowsWhoSpeaksOrSpokeLast() {
        let list = [person("anna"), person("ben"), person("cem")]
        let spoke = ["person:ben": Date(timeIntervalSince1970: 10), "person:cem": Date(timeIntervalSince1970: 20)]
        guard case .large(let main, let strip, _) = CallLayout.decide(list, view: .speaker, lastSpoke: spoke) else { Issue.record("not large"); return }
        #expect(main.id == "person:cem")
        #expect(strip.map(\.id) == ["person:anna", "person:ben"])
        var speaking = list
        speaking[0].speaking = true
        guard case .large(let now, _, _) = CallLayout.decide(speaking, view: .speaker, lastSpoke: spoke) else { Issue.record("not large"); return }
        #expect(now.id == "person:anna")
    }

    @Test func aSharedScreenIsLargeWithAStrip() {
        let list = [person("anna"), person("ben", screen: true)]
        for view in CallView.allCases {
            guard case .large(let main, let strip, _) = CallLayout.decide(list, view: view, lastSpoke: [:]) else { Issue.record("not large"); return }
            #expect(main.id == "screen:ben")
            #expect(main.kind == .screen)
            #expect(strip.map(\.id) == ["person:anna", "person:ben"])
        }
    }

    @Test func theBarHidesTheMicrophoneStateStays() {
        let start = Date(timeIntervalSince1970: 1000)
        #expect(CallControls.visible(lastInput: start, now: start.addingTimeInterval(7)))
        #expect(!CallControls.visible(lastInput: start, now: start.addingTimeInterval(8)))
        #expect(CallControls.visible(lastInput: nil, now: start))
    }

    @Test func captionsLastSixSeconds() {
        let start = Date(timeIntervalSince1970: 1000)
        let lines = (0..<3).map { Caption(name: "Anna", text: "\($0)", until: start.addingTimeInterval(Caption.shownFor + Double($0))) }
        #expect(Caption.shown(lines, now: start).map(\.text) == ["1", "2"])
        #expect(Caption.shown(lines, now: start.addingTimeInterval(7.5)).map(\.text) == ["2"])
        #expect(Caption.shown(lines, now: start.addingTimeInterval(9)).isEmpty)
    }

    @Test func joinAnswers() {
        #expect(JoinOutcome.decide(.status(428, code: "consent", retryAfter: nil)) == .askConsent)
        #expect(JoinOutcome.decide(.status(409, code: "not_started", retryAfter: nil)) == .wait)
        #expect(JoinOutcome.decide(.status(409, code: "full", retryAfter: nil)) == .end(.full))
        #expect(JoinOutcome.decide(.status(409, code: "no_media_server", retryAfter: nil)) == .end(.noMediaServer))
        #expect(JoinOutcome.decide(.status(403, code: "not_allowed", retryAfter: nil)) == .end(.notAllowed))
        #expect(JoinOutcome.decide(.unauthorized) == .unpaired)
        #expect(JoinOutcome.decide(.unreachable(.timedOut)) == .retry)
        #expect(JoinOutcome.decide(.status(503, code: nil, retryAfter: nil)) == .retry)
    }

    @Test func aNewTokenAMinuteBeforeTheEnd() throws {
        let now = Date(timeIntervalSince1970: 1000)
        #expect(TokenPlan.renewIn(expiresAt: (1000 + 300) * 1000, now: now) == 240)
        #expect(TokenPlan.renewIn(expiresAt: (1000 + 30) * 1000, now: now) == 10)
        #expect(TokenPlan.renewIn(expiresAt: nil, now: now) == 240)
        #expect(TokenPlan.isValid(try decode(Media.self, #"{"url":"wss://x","token":"t","expiresAt":1060000}"#), now: now))
        #expect(!TokenPlan.isValid(try decode(Media.self, #"{"url":"wss://x","token":"t","expiresAt":1002000}"#), now: now))
        #expect(!TokenPlan.isValid(try decode(Media.self, #"{"token":"t"}"#), now: now))
    }

    @Test func metadataOfTheMediaRoom() {
        let metadata = CallParticipant.Metadata.parse(#"{"person":"p1","device":"d1","room":true}"#)
        #expect(metadata?.person == "p1")
        #expect(metadata?.room == true)
        #expect(CallParticipant.Metadata.parse("not json") == nil)
        #expect(CallParticipant.Metadata.parse(#"{"device":"d"}"#)?.room == false)
    }

    @Test func whoMayJoinFromTheRoomView() throws {
        let state = try Fixture.decode(DisplayState.self, "state-busy")
        var booking = try #require(state.room?.current)
        let features = try decode(Features.self, #"{"calls":true}"#)
        booking.join = try decode(Join.self, #"{"kind":"flowplan","available":true}"#)
        #expect(booking.joinable(features))
        #expect(!booking.joinable(try decode(Features.self, #"{"calls":false}"#)))
        #expect(!booking.joinable(nil))
        booking.join = try decode(Join.self, #"{"kind":"flowplan","available":false,"reason":"not_started"}"#)
        #expect(booking.joinable(features))
        booking.join = try decode(Join.self, #"{"kind":"flowplan","available":false,"reason":"no_media_server"}"#)
        #expect(!booking.joinable(features))
        booking.join = try decode(Join.self, #"{"kind":"external","available":true}"#)
        #expect(!booking.joinable(features))
    }
}
