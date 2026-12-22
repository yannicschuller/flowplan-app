import Foundation

// Content and render models (displays.md §5 to §7). A type the app does not
// know decodes to `.unknown(type)` and is skipped or shown as nothing.

public enum ContentType: String, Sendable {
    case dashboard, board, calendar, announcements, roomPlan, welcome, qr, page, picture, unavailable
}

/// Flowplan's palette; null or an unknown name is no colour.
public enum PaletteColor: String, Sendable, CaseIterable {
    case gray, brown, orange, yellow, green, blue, purple, pink, red
}

public typealias ColorName = Open<PaletteColor>

/// `GET /api/display/content/{id}`.
public struct Content: Codable, Sendable, Equatable {
    public var id: String
    public var type: Open<ContentType>
    public var title: String?
    public var rev: String?
    public var updatedAt: Millis?
    public var body: ContentBody

    enum CodingKeys: String, CodingKey { case id, type, title, rev, updatedAt, body }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? container.decodeIfPresent(String.self, forKey: .id)) ?? ""
        type = try container.decode(Open<ContentType>.self, forKey: .type)
        title = try? container.decodeIfPresent(String.self, forKey: .title)
        rev = try? container.decodeIfPresent(String.self, forKey: .rev)
        updatedAt = try? container.decodeIfPresent(Millis.self, forKey: .updatedAt)
        body = ContentBody.decode(type: type, from: container, key: .body)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(type, forKey: .type)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(rev, forKey: .rev)
        try container.encodeIfPresent(updatedAt, forKey: .updatedAt)
        try body.encode(into: &container, key: .body)
    }
}

public enum ContentBody: Sendable, Equatable {
    case dashboard(DashboardBody)
    case board(BoardBody)
    case calendar(CalendarBody)
    case announcements(AnnouncementsBody)
    case roomPlan(RoomPlanBody)
    case welcome(WelcomeBody)
    case qr(QRBody)
    case page(PageBody)
    case picture(PictureBody)
    /// May not be shown any more: skip it.
    case unavailable
    /// A type this app does not know yet.
    case unknown(String)

    static func decode<K: CodingKey>(type: Open<ContentType>, from container: KeyedDecodingContainer<K>, key: K) -> ContentBody {
        func body<T: Decodable>(_: T.Type) -> T? { try? container.decodeIfPresent(T.self, forKey: key) }
        // A missing body reads as an empty one of its type.
        func empty<T: Decodable>(_: T.Type) -> T? { try? JSONDecoder.display.decode(T.self, from: Data("{}".utf8)) }
        func either<T: Decodable>(_ t: T.Type) -> T? { body(t) ?? empty(t) }
        switch type.known {
        case .dashboard: return either(DashboardBody.self).map(ContentBody.dashboard) ?? .unknown(type.raw)
        case .board: return either(BoardBody.self).map(ContentBody.board) ?? .unknown(type.raw)
        case .calendar: return either(CalendarBody.self).map(ContentBody.calendar) ?? .unknown(type.raw)
        case .announcements: return either(AnnouncementsBody.self).map(ContentBody.announcements) ?? .unknown(type.raw)
        case .roomPlan: return either(RoomPlanBody.self).map(ContentBody.roomPlan) ?? .unknown(type.raw)
        case .welcome: return either(WelcomeBody.self).map(ContentBody.welcome) ?? .unknown(type.raw)
        case .qr: return either(QRBody.self).map(ContentBody.qr) ?? .unknown(type.raw)
        case .page: return either(PageBody.self).map(ContentBody.page) ?? .unknown(type.raw)
        case .picture: return either(PictureBody.self).map(ContentBody.picture) ?? .unknown(type.raw)
        case .unavailable: return .unavailable
        case nil: return .unknown(type.raw)
        }
    }

    func encode<K: CodingKey>(into container: inout KeyedEncodingContainer<K>, key: K) throws {
        switch self {
        case .dashboard(let body): try container.encode(body, forKey: key)
        case .board(let body): try container.encode(body, forKey: key)
        case .calendar(let body): try container.encode(body, forKey: key)
        case .announcements(let body): try container.encode(body, forKey: key)
        case .roomPlan(let body): try container.encode(body, forKey: key)
        case .welcome(let body): try container.encode(body, forKey: key)
        case .qr(let body): try container.encode(body, forKey: key)
        case .page(let body): try container.encode(body, forKey: key)
        case .picture(let body): try container.encode(body, forKey: key)
        case .unavailable, .unknown: break
        }
    }
}

public struct DashboardBody: Codable, Sendable, Equatable {
    @Lossy public var tiles: [Tile]
}

public struct BoardBody: Codable, Sendable, Equatable {
    @Lossy public var columns: [BoardColumn]
}

public struct BoardColumn: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
    public var color: ColorName
    @Safe public var count: Int?
    @Lossy public var cards: [Card]
}

public struct Card: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Default<Blank> public var title: String
    @Safe public var due: String?
    @Default<False> public var overdue: Bool
    @Lossy public var people: [String]
    @Lossy public var fields: [CardField]
}

public struct CardField: Codable, Sendable, Equatable {
    @Default<Blank> public var name: String
    @Default<Blank> public var text: String
    public var color: ColorName
}

public struct CalendarBody: Codable, Sendable, Equatable {
    @Safe public var from: String?
    @Safe public var days: Int?
    @Lossy public var events: [CalendarEvent]
}

public struct CalendarEvent: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Safe public var day: String?
    @Safe public var endDay: String?
    /// null: all day.
    @Safe public var start: Millis?
    @Safe public var end: Millis?
    @Default<Blank> public var title: String
    public var color: ColorName
    @Safe public var location: String?
}

public struct AnnouncementsBody: Codable, Sendable, Equatable {
    @Lossy public var items: [Announcement]
}

public struct Announcement: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Default<Blank> public var title: String
    @Lossy public var blocks: [Block]
    @Safe public var imageUrl: String?
    @Safe public var author: String?
    @Safe public var at: Millis?
}

public struct RoomPlanBody: Codable, Sendable, Equatable {
    @Lossy public var rooms: [RoomPlanRoom]
}

public struct RoomPlanRoom: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
    @Safe public var capacity: Int?
    public var status: Open<Room.Status>
    @Safe public var statusUntil: Millis?
    @Safe public var label: String?
}

public struct WelcomeBody: Codable, Sendable, Equatable {
    @Safe public var headline: String?
    @Lossy public var guests: [String]
    @Lossy public var text: [Block]
    @Safe public var imageUrl: String?
}

public struct QRBody: Codable, Sendable, Equatable {
    @Lossy public var items: [QRItem]
}

public struct PageBody: Codable, Sendable, Equatable {
    @Lossy public var blocks: [Block]
}

public struct PictureBody: Codable, Sendable, Equatable {
    @Default<Blank> public var imageUrl: String
    @Safe public var width: Double?
    @Safe public var height: Double?
}

// MARK: - Tiles (§6)

public struct Tile: Codable, Sendable, Equatable, Identifiable {
    public enum Size: String, Sendable { case small, medium, large, full }

    public var id: String
    public var size: Open<Size>
    public var title: String?
    public var kind: TileKind

    /// Columns of the 4-column grid; an unknown size is one column.
    public var columns: Int {
        switch size.known {
        case .small, nil: 1
        case .medium: 2
        case .large: 3
        case .full: 4
        }
    }

    enum CodingKeys: String, CodingKey { case id, size, title }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? container.decodeIfPresent(String.self, forKey: .id)) ?? ""
        size = try container.decode(Open<Size>.self, forKey: .size)
        title = try? container.decodeIfPresent(String.self, forKey: .title)
        let type = try TypeKey(from: decoder).type
        func read<T: Decodable>(_: T.Type) -> T? { try? T(from: decoder) }
        switch type {
        case "number": kind = read(NumberTile.self).map(TileKind.number) ?? .unknown(type)
        case "chart": kind = read(ChartTile.self).map(TileKind.chart) ?? .unknown(type)
        case "table": kind = read(TableTile.self).map(TileKind.table) ?? .unknown(type)
        case "board": kind = read(BoardBody.self).map(TileKind.board) ?? .unknown(type)
        case "calendar": kind = read(CalendarBody.self).map(TileKind.calendar) ?? .unknown(type)
        case "text": kind = read(PageBody.self).map(TileKind.text) ?? .unknown(type)
        case "unavailable": kind = .unavailable
        default: kind = .unknown(type)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(size, forKey: .size)
        try container.encodeIfPresent(title, forKey: .title)
        try encoder.encodeType(kind.type)
        switch kind {
        case .number(let tile): try tile.encode(to: encoder)
        case .chart(let tile): try tile.encode(to: encoder)
        case .table(let tile): try tile.encode(to: encoder)
        case .board(let body): try body.encode(to: encoder)
        case .calendar(let body): try body.encode(to: encoder)
        case .text(let body): try body.encode(to: encoder)
        case .unavailable, .unknown: break
        }
    }
}

public enum TileKind: Sendable, Equatable {
    case number(NumberTile)
    case chart(ChartTile)
    case table(TableTile)
    case board(BoardBody)
    case calendar(CalendarBody)
    case text(PageBody)
    case unavailable
    case unknown(String)

    var type: String {
        switch self {
        case .number: "number"
        case .chart: "chart"
        case .table: "table"
        case .board: "board"
        case .calendar: "calendar"
        case .text: "text"
        case .unavailable: "unavailable"
        case .unknown(let type): type
        }
    }
}

public struct NumberTile: Codable, Sendable, Equatable {
    @Default<Blank> public var text: String
    @Safe public var value: Double?
    @Safe public var target: Double?
    @Safe public var progress: Double?
    @Safe public var caption: String?
}

public struct ChartTile: Codable, Sendable, Equatable {
    public enum Kind: String, Sendable { case bar, horizontal, line, donut }
    public var kind: Open<Kind>
    @Safe public var unit: String?
    @Lossy public var points: [ChartPoint]
}

public struct ChartPoint: Codable, Sendable, Equatable {
    @Default<Blank> public var label: String
    @Default<Zero> public var value: Double
    @Safe public var text: String?
    public var color: ColorName
}

public struct TableTile: Codable, Sendable, Equatable {
    @Lossy public var columns: [TableColumn]
    @Lossy public var rows: [TableRow]
    @Safe public var more: Int?
}

public struct TableColumn: Codable, Sendable, Equatable, Identifiable {
    public enum Align: String, Sendable { case start, end }
    @Default<Blank> public var id: String
    @Default<Blank> public var name: String
    public var align: Open<Align>
}

public struct TableRow: Codable, Sendable, Equatable, Identifiable {
    @Default<Blank> public var id: String
    @Lossy public var cells: [TableCell]
}

public struct TableCell: Codable, Sendable, Equatable {
    @Default<Blank> public var text: String
    public var color: ColorName
    @Default<False> public var done: Bool
}

// MARK: - Blocks and spans (§6)

public struct Span: Codable, Sendable, Equatable {
    @Default<Blank> public var text: String
    @Default<False> public var bold: Bool
    @Default<False> public var italic: Bool
    @Default<False> public var strike: Bool
    @Default<False> public var code: Bool
    public var color: ColorName
}

public struct ListItem: Codable, Sendable, Equatable {
    @Lossy public var spans: [Span]
    @Default<ZeroInt> public var depth: Int
    /// Differs from the list's only for nested lists; nil: as the list.
    @Safe public var ordered: Bool?
    @Safe public var checked: Bool?
}

public indirect enum Block: Codable, Sendable, Equatable {
    case heading(level: Int, spans: [Span])
    case paragraph(spans: [Span])
    /// `start`: the number an ordered list goes on with; nil is 1.
    case list(ordered: Bool, start: Int?, items: [ListItem])
    case quote(blocks: [Block])
    case callout(color: ColorName, icon: String?, blocks: [Block])
    case code(text: String, language: String?)
    case image(ImageBlock)
    case table(header: Bool, rows: [[[Span]]])
    case divider
    /// What a TV cannot show, named.
    case unsupported(label: String)
    /// A type this app does not know yet: shown as nothing.
    case unknown(String)

    private struct Fields: Codable {
        @Safe var level: Int? = nil
        @Lossy var spans: [Span] = []
        @Default<False> var ordered: Bool = false
        @Safe var start: Int? = nil
        @Lossy var items: [ListItem] = []
        @Lossy var blocks: [Block] = []
        var color = ColorName(raw: "")
        @Safe var icon: String? = nil
        @Safe var text: String? = nil
        @Safe var language: String? = nil
        @Default<False> var header: Bool = false
        @Lossy var rows: [[Row]] = []
        @Safe var label: String? = nil
    }

    /// A table cell: a list of spans, lossy as everything else.
    private struct Row: Codable, Equatable, Sendable {
        @Lossy var spans: [Span]
        init(spans: [Span]) { self.spans = spans }
        init(from decoder: Decoder) throws { spans = try Lossy<Span>(from: decoder).wrappedValue }
        func encode(to encoder: Encoder) throws { try Lossy(wrappedValue: spans).encode(to: encoder) }
    }

    public init(from decoder: Decoder) throws {
        let type = try TypeKey(from: decoder).type
        let f = try Fields(from: decoder)
        switch type {
        case "heading": self = .heading(level: min(3, max(1, f.level ?? 1)), spans: f.spans)
        case "paragraph": self = .paragraph(spans: f.spans)
        case "list": self = .list(ordered: f.ordered, start: f.start, items: f.items)
        case "quote": self = .quote(blocks: f.blocks)
        case "callout": self = .callout(color: f.color, icon: f.icon, blocks: f.blocks)
        case "code": self = .code(text: f.text ?? "", language: f.language)
        case "image": self = (try? ImageBlock(from: decoder)).map(Block.image) ?? .unknown(type)
        case "table": self = .table(header: f.header, rows: f.rows.map { $0.map(\.spans) })
        case "divider": self = .divider
        case "unsupported": self = .unsupported(label: f.label ?? "")
        default: self = .unknown(type)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var f = Fields()
        let type: String
        switch self {
        case .heading(let level, let spans): type = "heading"; f.level = level; f.spans = spans
        case .paragraph(let spans): type = "paragraph"; f.spans = spans
        case .list(let ordered, let start, let items): type = "list"; f.ordered = ordered; f.start = start; f.items = items
        case .quote(let blocks): type = "quote"; f.blocks = blocks
        case .callout(let color, let icon, let blocks): type = "callout"; f.color = color; f.icon = icon; f.blocks = blocks
        case .code(let text, let language): type = "code"; f.text = text; f.language = language
        case .image(let image):
            try encoder.encodeType("image")
            try image.encode(to: encoder)
            return
        case .table(let header, let rows): type = "table"; f.header = header; f.rows = rows.map { $0.map(Row.init(spans:)) }
        case .divider: type = "divider"
        case .unsupported(let label): type = "unsupported"; f.label = label
        case .unknown(let raw): type = raw
        }
        try encoder.encodeType(type)
        try f.encode(to: encoder)
    }
}

public struct ImageBlock: Codable, Sendable, Equatable {
    @Default<Blank> public var imageUrl: String
    @Safe public var width: Double?
    @Safe public var height: Double?
    @Safe public var alt: String?
}

// MARK: - Presenting (§7)

/// `GET /api/display/present/{id}/slides/{index}`.
public struct Slide: Codable, Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        case slide([Block])
        case picture(PictureBody)
        case unknown(String)
    }

    public var index: Int
    public var kind: Kind

    enum CodingKeys: String, CodingKey { case index, blocks }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        index = (try? container.decodeIfPresent(Int.self, forKey: .index)) ?? 0
        let type = try TypeKey(from: decoder).type
        switch type {
        case "slide": kind = .slide(try container.decode(Lossy<Block>.self, forKey: .blocks).wrappedValue)
        case "picture": kind = (try? PictureBody(from: decoder)).map(Kind.picture) ?? .unknown(type)
        default: kind = .unknown(type)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(index, forKey: .index)
        switch kind {
        case .slide(let blocks):
            try encoder.encodeType("slide")
            try container.encode(blocks, forKey: .blocks)
        case .picture(let picture):
            try encoder.encodeType("picture")
            try picture.encode(to: encoder)
        case .unknown(let type):
            try encoder.encodeType(type)
        }
    }
}
