import Foundation
import Testing
@testable import FlowplanCore

@Suite("Models decode the mock's answers")
struct DecodingTests {
    @Test(arguments: Fixture.scenes)
    func state(scene: String) throws {
        let state = try Fixture.decode(DisplayState.self, "state-\(scene)")
        #expect(state.version == 1)
        #expect(state.at > 0)
        #expect(state.display?.name.isEmpty == false)
        #expect(state.playlist?.items.count == 9)
        #expect(state.features?.book == true)
        #expect(state.appearance.known == .dark)
        // Round trip: what the cache writes reads back the same.
        let again = try JSONDecoder.display.decode(DisplayState.self, from: JSONEncoder.display.encode(state))
        #expect(again == state)
    }

    @Test func sceneDetails() throws {
        #expect(try Fixture.decode(DisplayState.self, "state-off").isOn == false)
        #expect(try Fixture.decode(DisplayState.self, "state-busy").isOn)
        let wall = try Fixture.decode(DisplayState.self, "state-wall")
        #expect(wall.display?.kind.known == .wall)
        #expect(wall.room == nil)
        let busy = try Fixture.decode(DisplayState.self, "state-busy")
        #expect(busy.room?.status.known == .busy)
        #expect(busy.room?.current?.title == "Sprint-Planung")
        #expect(busy.room?.equipment == ["screen", "camera", "whiteboard", "phone"])
        #expect(busy.room?.next.count == 2)
        #expect(busy.room?.current?.join?.reason == "no_media_server")
        let privateScene = try Fixture.decode(DisplayState.self, "state-private")
        #expect(privateScene.room?.current?.private == true)
        #expect(privateScene.room?.current?.title == nil)
        #expect(privateScene.room?.current?.organizer == nil)
        let checkin = try Fixture.decode(DisplayState.self, "state-checkin")
        #expect(checkin.room?.status.known == .checkin)
        #expect(checkin.room?.current?.checkin?.done == false)
        let message = try Fixture.decode(DisplayState.self, "state-message")
        #expect(message.message?.isUrgent == true)
        #expect(message.message?.text.hasPrefix("Probealarm") == true)
        let present = try Fixture.decode(DisplayState.self, "state-present")
        #expect(present.present?.kind.known == .slides)
        #expect(present.present?.count == 6)
        #expect(try Fixture.decode(DisplayState.self, "state-board-present").present?.kind.known == .board)
        #expect(try Fixture.decode(DisplayState.self, "state-share").share?.code?.count == 8)
    }

    @Test func pairing() throws {
        let start = try Fixture.decode(PairStart.self, "pair")
        #expect(start.code.count == 8)
        #expect(start.pollMs == 3000)
        #expect(start.url.hasSuffix(start.code))
        let paired = try Fixture.decode(PairPoll.self, "pair-paired")
        #expect(paired.state.known == .paired)
        #expect(paired.token?.hasPrefix("fpt_") == true)
        #expect(paired.display?.name == "Besprechungsraum Alster")
        let expired = try Fixture.decode(ErrorBody.self, "pair-expired")
        #expect(expired.code == "expired")
        #expect(try Fixture.decode(ErrorBody.self, "unpaired").code == "unpaired")
    }

    @Test(arguments: Fixture.contents)
    func content(type: String) throws {
        let content = try Fixture.decode(Content.self, "content-\(type)")
        #expect(content.type.raw == type)
        #expect(content.title?.isEmpty == false)
        if case .unknown = content.body { Issue.record("\(type) did not decode") }
        let again = try JSONDecoder.display.decode(Content.self, from: JSONEncoder.display.encode(content))
        #expect(again == content)
    }

    @Test func dashboardKeepsUnknownTilesWithoutFailing() throws {
        let content = try Fixture.decode(Content.self, "content-dashboard")
        guard case .dashboard(let body) = content.body else { Issue.record("not a dashboard"); return }
        #expect(body.tiles.count == 8)
        #expect(body.tiles.map(\.kind.type) == ["number", "number", "chart", "chart", "table", "text", "unavailable", "somethingNew"])
        guard case .table(let table) = body.tiles[4].kind else { Issue.record("not a table"); return }
        #expect(table.more == 14)
        #expect(table.rows[0].cells[1].color.known == .yellow)
        #expect(table.columns[2].align.known == .end)
        guard case .chart(let chart) = body.tiles[3].kind else { Issue.record("not a chart"); return }
        #expect(chart.kind.known == .donut)
        #expect(body.tiles[3].columns == 2)
    }

    @Test func pageBlocks() throws {
        let content = try Fixture.decode(Content.self, "content-page")
        guard case .page(let page) = content.body else { Issue.record("not a page"); return }
        #expect(page.blocks.count == 5)
        #expect(page.blocks[0] == .heading(level: 1, spans: [try JSONDecoder.display.decode(Span.self, from: Data(#"{"text":"Hausordnung"}"#.utf8))]))
        if case .callout(let color, let icon, let blocks) = page.blocks[2] {
            #expect(color.known == .yellow)
            #expect(icon == "💡")
            #expect(blocks.count == 1)
        } else { Issue.record("no callout") }
        if case .table(let header, let rows) = page.blocks[3] {
            #expect(header)
            #expect(rows.count == 2)
            #expect(rows[1][1].first?.text == "Anna")
        } else { Issue.record("no table") }
        #expect(page.blocks[4] == .unsupported(label: "Video"))
    }

    @Test func slidesAndNotes() throws {
        let first = try Fixture.decode(Slide.self, "slide-0")
        guard case .slide(let blocks) = first.kind else { Issue.record("not a slide"); return }
        #expect(blocks.count == 2)
        let second = try Fixture.decode(Slide.self, "slide-1")
        guard case .slide(let more) = second.kind else { Issue.record("not a slide"); return }
        #expect(more.contains { if case .image = $0 { true } else { false } })
        let picture = try Fixture.decode(Slide.self, "slide-picture")
        guard case .picture(let body) = picture.kind else { Issue.record("not a picture"); return }
        #expect(body.width == 1920)
        let notes = try Fixture.decode(Notes.self, "notes")
        #expect(notes.tasks.count == 2)
        #expect(notes.decisions.first?.text == "Start ist am Montag")
        #expect(notes.transcribing)
    }

    @Test func errors() throws {
        #expect(try Fixture.decode(ErrorBody.self, "content-not-assigned").code == "not_assigned")
        #expect(try Fixture.decode(ErrorBody.self, "call-join-no-media").code == "no_media_server")
        let conflict = try Fixture.decode(ErrorBody.self, "room-conflict")
        #expect(conflict.code == "conflict")
        #expect(conflict.state?.room != nil)
    }
}

@Suite("Unknown fields, types and colours never fail")
struct ToleranceTests {
    @Test func unknownEverything() throws {
        let json = #"""
        {
          "version": 2, "at": 1766300000000, "zone": "Mars/Olympus", "hour12": "yes",
          "display": { "id": "d", "name": "Lobby", "kind": "hologram", "extra": [1, 2] },
          "brand": { "name": 7, "accent": "not a colour" },
          "appearance": "sepia",
          "power": { "on": "maybe" },
          "message": { "id": "m", "text": "Hi", "level": "critical", "until": "soon" },
          "room": { "id": "r", "name": "Alster", "status": "haunted", "equipment": ["teleporter", 5, null],
                    "current": null, "next": [ { "id": "b", "start": 1, "end": 2, "private": false, "checkin": "x" }, "garbage", 42 ],
                    "guestQr": "none", "source": "smoke-signals" },
          "playlist": { "rotateSeconds": "fast", "items": [ { "id": "i", "type": "hologram", "title": "New", "rev": 3 }, 17 ] },
          "present": { "id": "p", "kind": "dance", "count": "many" },
          "share": { "code": 4821, "active": { "name": "Ben", "media": { "url": "wss://x", "token": "secret", "future": true } } },
          "features": { "book": true, "teleport": true },
          "somethingNew": { "nested": [ { "deep": true } ] }
        }
        """#
        let state = try JSONDecoder.display.decode(DisplayState.self, from: Data(json.utf8))
        #expect(state.version == 2)
        #expect(state.hour12 == false)
        #expect(state.display?.kind.known == nil)
        #expect(state.display?.kind.raw == "hologram")
        #expect(state.brand?.name == nil)
        #expect(HexColor.parse(state.brand?.accent) == nil)
        #expect(state.appearance.known == nil)
        #expect(state.isOn)
        #expect(state.message?.isUrgent == true) // a new level is never quieter
        #expect(state.message?.until == nil)
        #expect(state.room?.status.known == nil)
        #expect(state.room?.equipment == ["teleporter"])
        #expect(state.room?.next.count == 1)
        #expect(state.room?.next.first?.checkin == nil)
        #expect(state.room?.guestQr.isEmpty == true)
        #expect(state.playlist?.items.count == 1)
        #expect(state.playlist?.items.first?.type.known == nil)
        #expect(state.playlist?.items.first?.rev == nil)
        #expect(state.present?.count == 0)
        #expect(state.share?.code == nil)
        #expect(state.features?.book == true)
    }

    @Test func unknownBlocksTilesAndColours() throws {
        let json = #"""
        { "id": "x", "type": "page", "title": "T", "body": { "blocks": [
          { "type": "hologram", "spans": [] },
          { "type": "paragraph", "spans": [ { "text": "a", "color": "ultraviolet", "sparkle": true }, 5 ] },
          { "type": "heading", "level": 9, "spans": [ { "text": "h" } ] },
          { "type": "image", "imageUrl": "/api/display/media/x", "width": "wide" },
          "not a block",
          { "type": "list", "items": [ { "spans": [ { "text": "i" } ], "depth": "deep" } ] }
        ] } }
        """#
        let content = try JSONDecoder.display.decode(Content.self, from: Data(json.utf8))
        guard case .page(let page) = content.body else { Issue.record("not a page"); return }
        #expect(page.blocks.count == 5)
        #expect(page.blocks[0] == .unknown("hologram"))
        if case .paragraph(let spans) = page.blocks[1] {
            #expect(spans.count == 1)
            #expect(spans[0].color.known == nil)
            #expect(spans[0].color.raw == "ultraviolet")
        } else { Issue.record("no paragraph") }
        if case .heading(let level, _) = page.blocks[2] { #expect(level == 3) } else { Issue.record("no heading") }
        if case .image(let image) = page.blocks[3] { #expect(image.width == nil) } else { Issue.record("no image") }
        if case .list(_, _, let items) = page.blocks[4] { #expect(items.first?.depth == 0) } else { Issue.record("no list") }
    }

    @Test func unknownContentTypeAndMissingBody() throws {
        let unknown = try JSONDecoder.display.decode(Content.self, from: Data(#"{ "id": "x", "type": "hologram", "body": { "x": 1 } }"#.utf8))
        #expect(unknown.body == .unknown("hologram"))
        let unavailable = try JSONDecoder.display.decode(Content.self, from: Data(#"{ "id": "x", "type": "unavailable" }"#.utf8))
        #expect(unavailable.body == .unavailable)
        let empty = try JSONDecoder.display.decode(Content.self, from: Data(#"{ "id": "x", "type": "board" }"#.utf8))
        #expect(empty.body == .board(BoardBody(columns: [])))
    }

    @Test func secretsNeverInDescriptions() throws {
        let start = try Fixture.decode(PairStart.self, "pair")
        #expect(!String(describing: start).contains(start.secret))
        var dumped = ""
        dump(start, to: &dumped)
        #expect(!dumped.contains(start.secret))
        let token = DisplayToken("fpt_supersecret")
        #expect(!String(describing: token).contains("supersecret"))
        #expect(!String(reflecting: token).contains("supersecret"))
        dumped = ""
        dump(token, to: &dumped)
        #expect(!dumped.contains("supersecret"))
        let paired = try Fixture.decode(PairPoll.self, "pair-paired")
        #expect(!String(describing: paired).contains("fpt_"))
        let pairing = Pairing(server: ServerAddress(url: URL(string: "https://x.example")!), token: "fpt_supersecret", name: "A")
        #expect(!String(describing: pairing).contains("supersecret"))
        let media = try JSONDecoder.display.decode(Media.self, from: Data(#"{"url":"wss://x","token":"jwt-secret"}"#.utf8))
        #expect(!String(describing: media).contains("jwt-secret"))
    }
}
