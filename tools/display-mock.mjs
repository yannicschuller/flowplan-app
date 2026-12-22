// A stand-in for a Flowplan server with displays (flowplan#1480), for work on
// the Apple TV app before the server is ready. It answers what the contract
// says (docs/specs/displays.md in yannicschuller/flowplan), without any
// dependency:
//
//   node tools/display-mock.mjs [port]          (default 4400)
//
// Pairing: the display's code is accepted by itself after 5 seconds.
// Steer it while it runs (GET, also from a browser):
//
//   /mock                       what is possible
//   /mock/scene/<name>          free | busy | private | checkin | wall | off |
//                               present | board-present | message | share | call | recording
//                               (call: another display of the room is in the call)
//   /mock/event/<event>         identify | reload | caption | point | zoom | clear | recording | ended
//                               (point: the pointer, zoom: 2× around a point,
//                               clear: neither)
//                               recording-ask | recording-stop | recording-off: a
//                               recording that starts during the call asks the room,
//                               ends, is over (the `recording` event of §8; the room's
//                               answer comes as a second call/join with `consent`:
//                               here yes records, no stops it)
//                               takeover: another display of the room joins the
//                               call; this one gets `ended`, state.call stays
//   /mock/sent/<how>            somebody sends their call here (§8, #1518), a new
//                               one each time: anna | unnamed | quiet (nobody may
//                               speak here) | recorded (428 until the room agrees)
//                               | off; on the scene `wall` it only listens
//   /mock/speak/<answer>        call/speak: ok | late (the running connection never
//                               gets the right, the new `media` has it) | denied
//   /mock/join/<answer>         ok | not_started | full | listeners (a webinar: the
//                               room only listens): how the next joins answer
//   /mock/source/<source>       flowplan | external (an external calendar: no
//                               check-in, no end or extend, private) |
//                               external-shown (the same, titles shown)
//   /mock/version/<n>           the state's version (2: newer than the app knows)
//   /mock/laptop/<name>         on the scene `share`: another laptop shares, in its
//                               own media room (share-1, share-2 …)
//   /mock/sharetoken/<seconds>  how long the shared screen's tokens are valid
//   /mock/slide/<text>          the shown slide changes (its heading, or the
//                               whiteboard's picture); original: as it was
//   /mock/sharecode/<seconds>   the laptop's code ends in that many seconds (a new
//                               one comes); every code works once
//   /mock/next, /mock/prev      the presentation's next or previous slide
//   /mock/notes/<step>          add (a task, a decision, the summary grows) |
//                               done (the first open task done) | transcribing
//                               (on and off) | long (many of everything) |
//                               hidden (404 no_notes) | reset
//   /mock/fail/<status>         every /api/display answer fails (0: works again)
//   /mock/drop/<n>              the next n room actions happen, but their answer is
//                               lost (the connection breaks): the app tries again
//   /mock/slow/<ms>             room actions answer that much later (0: at once)
//   /mock/kind/<kind>           room | door: what kind of display it is
//   /mock/appearance/<value>    dark | light | auto
//   /mock/unpair                the token ends (401: back to pairing)
//   /mock/off, /mock/on         displays switched off (403 displays_off) and on
//   /mock/content/<variant>     normal | long (long names, many items: pages
//                               and "+14 more"; very full slides) | empty (empty lists)
//   /mock/only/<type>           the playlist has only that item (all: every one)
//   /mock/rotate/<seconds>      rotateSeconds of the playlist (default 15)
//   /mock/gone/<type>           that item answers `unavailable` (none: all back)
//   /mock/lang/<code>           de | en | es | fr | hi | pl | pt | ru | zh: the
//                               store screenshots' texts in that language
//                               (tools/display-mock-store.mjs; none: as written)
//   /mock/hold/<1|0>            pairing codes wait and are not accepted (1) or
//                               are accepted after 5 seconds again (0)
//
// Calls: with LIVEKIT_URL, LIVEKIT_KEY and LIVEKIT_SECRET (`livekit-server
// --dev` is ws://<host>:7880, devkey, secret) joining gives a real token for
// the room "display-mock"; without them join.reason is "no_media_server".
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { LANGS, translate } from "./display-mock-store.mjs";

const MIN = 60_000;
const text = (value, marks = {}) => ({ text: value, ...marks });
const p = (value) => ({ type: "paragraph", spans: [text(value)] });
const h = (level, value) => ({ type: "heading", level, spans: [text(value)] });

// A plain PNG with stripes: enough to see that pictures load and scale.
function png(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const light = Math.floor((x + y) / 80) % 2 ? 24 : 0;
      rows.set([Math.min(255, r + light), Math.min(255, g + light), Math.min(255, b + light)], y * (width * 3 + 1) + 1 + x * 3);
    }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const day = (offset) => new Date(Date.now() + offset * 1440 * MIN).toISOString().slice(0, 10);
const card = (id, title, more = {}) => ({ id, title, ...more });
const COLUMNS = [
  { id: "c1", name: "Offen", color: "gray", count: 12, cards: [card("k1", "Angebot für ACME", { due: day(0), people: ["Anna"] }), card("k2", "Messestand buchen", { due: day(-1), overdue: true }), card("k3", "Preisliste prüfen")] },
  { id: "c2", name: "In Arbeit", color: "blue", count: 2, cards: [card("k4", "Release 2.4", { people: ["Ben", "Cem"], fields: [{ name: "Priorität", text: "Hoch", color: "red" }] }), card("k5", "Neue Startseite")] },
  { id: "c3", name: "Fertig", color: "green", count: 31, cards: [card("k6", "Newsletter Dezember")] },
];
const EVENTS = [
  { id: "e1", day: day(0), endDay: day(0), start: Date.now() + 60 * MIN, end: Date.now() + 90 * MIN, title: "Sprint-Planung", color: "blue", location: "Alster" },
  { id: "e2", day: day(1), endDay: day(3), start: null, end: null, title: "Messe Hannover", color: "orange" },
];
const CONTENT = {
  dashboard: {
    title: "Vertrieb",
    body: {
      tiles: [
        { id: "t1", size: "small", title: "Umsatz im Dezember", type: "number", text: "12.400 €", value: 12400, target: 20000, progress: 0.62, caption: "Ziel 20.000 €" },
        { id: "t2", size: "small", title: "Offene Anfragen", type: "number", text: "17", value: 17, target: null, progress: null },
        { id: "t3", size: "medium", title: "Anfragen pro Tag", type: "chart", kind: "bar", unit: "", points: ["Mo", "Di", "Mi", "Do", "Fr"].map((label, i) => ({ label, value: [4, 9, 6, 12, 7][i], text: String([4, 9, 6, 12, 7][i]), color: "blue" })) },
        { id: "t4", size: "medium", title: "Quellen", type: "chart", kind: "donut", unit: "%", points: [["Web", 52, "blue"], ["Empfehlung", 31, "green"], ["Messe", 17, "orange"]].map(([label, value, color]) => ({ label, value, text: `${value} %`, color })) },
        { id: "t5", size: "medium", title: "Nächste Abschlüsse", type: "table", columns: [{ id: "a", name: "Firma", align: "start" }, { id: "b", name: "Status", align: "start" }, { id: "c", name: "Wert", align: "end" }], rows: [["ACME", "Verhandlung", "yellow", "8.000 €"], ["Novak KG", "Zugesagt", "green", "4.400 €"], ["Ein Unternehmen mit einem sehr langen Namen GmbH & Co. KG", "Offen", "gray", "1.200 €"]].map(([name, status, color, value], i) => ({ id: `r${i}`, cells: [{ text: name }, { text: status, color }, { text: value }] })), more: 14 },
        { id: "t6", size: "full", title: "Hinweis", type: "text", blocks: [p("Am Freitag schließt das Lager um 14 Uhr.")] },
        { id: "t7", size: "small", title: "Entzogen", type: "unavailable" },
        { id: "t8", size: "small", title: "Neuer Typ", type: "somethingNew" },
      ],
    },
  },
  announcements: { title: "Neues im Haus", body: { items: [{ id: "a1", title: "Weihnachtsfeier am Donnerstag", author: "Anna Berg", at: Date.now() - 180 * MIN, imageUrl: "/api/display/media/photo", blocks: [p("Treffpunkt 17 Uhr im Foyer. Partner sind willkommen."), { type: "list", ordered: false, items: [{ spans: [text("Buffet ab 18 Uhr")], depth: 0 }, { spans: [text("Bitte bis Mittwoch zusagen", { bold: true })], depth: 0 }] }] }, { id: "a2", title: "Neue Parkplätze", at: Date.now() - 2880 * MIN, blocks: [p("Hinter Halle 3 gibt es zwölf neue Plätze.")] }] } },
  roomPlan: { title: "Räume", body: { rooms: [["Alster", 8, "busy", 45], ["Elbe", 14, "free", null], ["Bille", 4, "checkin", 6]].map(([name, capacity, status, minutes], i) => ({ id: `room${i}`, name, capacity, status, statusUntil: minutes === null ? null : Date.now() + minutes * MIN })) } },
  board: { title: "Team-Board", body: { columns: COLUMNS } },
  calendar: { title: "Diese Woche", body: { from: day(0), days: 7, events: EVENTS } },
  welcome: { title: "Willkommen", body: { headline: "Herzlich willkommen", guests: ["Frau Novak, Novak KG", "Herr Lind, ACME"], text: [p("Bitte melden Sie sich am Empfang.")], imageUrl: "/api/display/media/photo" } },
  qr: { title: "Für Gäste", body: { items: [{ id: "q1", title: "Gäste-WLAN", text: "Netz: Gast", qr: "WIFI:T:WPA;S:Gast;P:willkommen;;" }, { id: "q2", title: "Feedback", text: "Wie war das Meeting?", qr: "https://flowplan.example/forms/feedback" }] } },
  page: { title: "Hausordnung", body: { blocks: [h(1, "Hausordnung"), p("Kurz und wichtig."), { type: "callout", color: "yellow", icon: "💡", blocks: [p("Der letzte macht das Licht aus.")] }, { type: "table", header: true, rows: [[[text("Tag")], [text("Dienst")]], [[text("Montag")], [text("Anna")]]] }, { type: "unsupported", label: "Video" }] } },
  picture: { title: "Whiteboard", body: { imageUrl: "/api/display/media/board", width: 1920, height: 1080 } },
};
// Long and empty variants of the contents (/mock/content/long, /empty).
const LONG_NAME = "Ein außergewöhnlich langer Name, der auf keinen Fernseher in eine Zeile passt, GmbH & Co. KG";
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const LONG = {
  dashboard: {
    title: `Vertrieb und Kundenservice im ganzen Jahr 2026 mit allen Standorten in Deutschland, Österreich und der Schweiz`,
    body: {
      tiles: [
        ...CONTENT.dashboard.body.tiles.slice(0, 2).map((t) => ({ ...t, title: `${t.title} in allen Filialen und Außenstellen zusammen` })),
        { id: "l1", size: "small", title: "Sehr große Zahl", type: "number", text: "1.234.567.890 €", value: 1234567890, caption: "Eine Unterschrift, die so lang ist, dass sie umbrechen muss, und noch länger" },
        { id: "l2", size: "small", title: "Ohne Text", type: "number", text: "", value: 0.5, progress: 1.4 },
        { id: "l3", size: "large", title: "Vierzig Punkte", type: "chart", kind: "bar", unit: "", points: many(40, (i) => ({ label: `KW ${i + 1}`, value: (i * 37) % 23, text: String((i * 37) % 23), color: i % 7 ? "blue" : "red" })) },
        { id: "l4", size: "small", title: "Linie", type: "chart", kind: "line", unit: "", points: many(12, (i) => ({ label: `M${i + 1}`, value: Math.round(50 + 40 * Math.sin(i / 2)), color: null })) },
        { id: "l5", size: "medium", title: "Horizontal", type: "chart", kind: "horizontal", unit: "", points: many(9, (i) => ({ label: `Team ${["Nord", "Süd", "Ost", "West", "Mitte", "Ausland", "Online", "Partner", LONG_NAME][i]}`, value: 9 - i, text: `${9 - i}`, color: "green" })) },
        { id: "l6", size: "medium", title: "Viele Quellen", type: "chart", kind: "donut", unit: "", points: many(14, (i) => ({ label: `Quelle ${i + 1} mit langem Namen`, value: 15 - i, text: `${15 - i} %`, color: ["blue", "green", "orange", "purple", "pink", "red", "yellow", "brown", "gray"][i % 9] })) },
        { id: "l7", size: "full", title: "Alle Abschlüsse", type: "table", columns: [{ id: "a", name: "Firma", align: "start" }, { id: "b", name: "Ansprechperson", align: "start" }, { id: "c", name: "Status", align: "start" }, { id: "d", name: "Wert", align: "end" }], rows: many(20, (i) => ({ id: `lr${i}`, cells: [{ text: i % 3 ? `Firma ${i + 1}` : LONG_NAME }, { text: "Anna Berg" }, { text: i % 2 ? "Offen" : "Zugesagt", color: i % 2 ? "gray" : "green", done: i % 5 === 0 }, { text: `${(i + 1) * 1000} €` }] })), more: 14 },
        { id: "l8", size: "medium", title: "Board im Dashboard", type: "board", columns: [] },
        { id: "l9", size: "medium", title: "Kalender im Dashboard", type: "calendar", from: day(0), days: 7, events: [] },
      ],
    },
  },
  announcements: { title: "Neues im Haus", body: { items: many(10, (i) => ({ id: `la${i}`, title: i === 0 ? `${LONG_NAME}: alles, was Sie zur Weihnachtsfeier wissen müssen, und noch etwas mehr` : `Mitteilung ${i + 1}`, author: i % 2 ? "Anna Berg" : null, at: Date.now() - i * 600 * MIN, imageUrl: i % 3 === 0 ? "/api/display/media/photo" : null, blocks: many(i === 0 ? 14 : 2, (k) => (k % 4 === 3 ? { type: "list", ordered: true, items: many(4, (j) => ({ spans: [text(`Punkt ${j + 1} mit etwas Text`)], depth: j % 2 })) } : p(`Absatz ${k + 1}. Hier steht ein längerer Text, damit die Mitteilung über mehrere ruhige Seiten geht und nichts davon verkleinert werden muss, um auf den Bildschirm zu passen.`))) })) } },
  roomPlan: { title: "Alle Räume", body: { rooms: many(14, (i) => ({ id: `lroom${i}`, name: i === 1 ? LONG_NAME : `Raum ${i + 1}`, capacity: 4 + i, status: ["free", "busy", "checkin"][i % 3], statusUntil: i % 4 === 0 ? null : Date.now() + (i + 1) * 15 * MIN, label: i % 5 === 0 ? "2. OG" : null })) } },
  board: { title: "Team-Board", body: { columns: many(7, (c) => ({ id: `lc${c}`, name: c === 0 ? LONG_NAME : `Spalte ${c + 1}`, color: ["gray", "blue", "green", "orange", "purple", "red", "pink"][c], count: c === 0 ? 44 : 30, cards: many(c === 3 ? 0 : 30, (k) => card(`lk${c}-${k}`, k === 0 ? `${LONG_NAME} mit einer Aufgabe, die drei Zeilen braucht` : `Karte ${k + 1}`, { due: k % 3 ? undefined : day(k % 2 ? -2 : 3), overdue: k % 6 === 0, people: k % 2 ? ["Anna", "Ben"] : [], fields: k % 4 === 1 ? [{ name: "Priorität", text: "Hoch", color: "red" }] : [] })) })) } },
  calendar: { title: "Diese Woche", body: { from: day(0), days: 7, events: [...many(14, (i) => ({ id: `le${i}`, day: day(0), endDay: day(0), start: Date.now() + i * 30 * MIN, end: Date.now() + (i * 30 + 25) * MIN, title: i === 0 ? LONG_NAME : `Termin ${i + 1}`, color: "blue", location: i % 3 ? "Raum Alster" : null })), { id: "le-x", day: day(2), endDay: day(5), start: null, end: null, title: "Messe Hannover über mehrere Tage", color: "orange" }] } },
  welcome: { title: "Willkommen", body: { headline: "Herzlich willkommen bei der Beispiel GmbH in Hamburg", guests: many(16, (i) => (i === 0 ? LONG_NAME : `Gast ${i + 1}, Firma ${i + 1}`)), text: [p("Bitte melden Sie sich am Empfang.")], imageUrl: "/api/display/media/photo" } },
  qr: { title: "Für Gäste", body: { items: many(5, (i) => ({ id: `lq${i}`, title: i === 0 ? LONG_NAME : `Code ${i + 1}`, text: "Mit der Kamera scannen", qr: `https://flowplan.example/q/${i}` })) } },
  page: { title: "Hausordnung", body: { blocks: [h(1, LONG_NAME), ...many(8, (i) => p(`Abschnitt ${i + 1}: Ein Absatz mit Text, der über mehrere Zeilen geht, damit die Seite lang genug für mehrere Seiten wird. Fett, kursiv und farbig gemischt.`)), { type: "paragraph", spans: [text("Fett ", { bold: true }), text("kursiv ", { italic: true }), text("durchgestrichen ", { strike: true }), text("code ", { code: true }), text("rot", { color: "red" })] }, { type: "list", ordered: true, start: 4, items: [{ spans: [text("Vier")], depth: 0 }, { spans: [text("Eingerückt")], depth: 1 }, { spans: [text("Eingerückt zwei")], depth: 1 }, { spans: [text("Fünf")], depth: 0 }, { spans: [text("Erledigt")], depth: 0, checked: true }, { spans: [text("Offen")], depth: 0, checked: false }] }, { type: "quote", blocks: [p("Ein Zitat, das zeigt, wie Zitate aussehen.")] }, { type: "code", text: "E = m · c²", language: "math" }, { type: "divider" }, { type: "image", imageUrl: "/api/display/media/board", width: 1920, height: 1080, alt: "Whiteboard" }, h(2, "Zweite Überschrift"), h(3, "Dritte Überschrift"), { type: "unsupported", label: "Mermaid-Diagramm" }, { type: "unsupported", label: "" }, { type: "sparkle" }] } },
  picture: CONTENT.picture,
};
const EMPTY = {
  dashboard: { title: "Leer", body: { tiles: [{ id: "e1", size: "medium", title: "Keine Zeilen", type: "table", columns: [{ id: "a", name: "Firma", align: "start" }], rows: [] }, { id: "e2", size: "medium", title: "Keine Punkte", type: "chart", kind: "bar", points: [] }, { id: "e3", size: "medium", title: "Leeres Board", type: "board", columns: [] }, { id: "e4", size: "medium", title: "Leerer Kalender", type: "calendar", from: day(0), days: 7, events: [] }] } },
  announcements: { title: "Neues im Haus", body: { items: [] } },
  roomPlan: { title: "Räume", body: { rooms: [] } },
  board: { title: "Team-Board", body: { columns: [{ id: "c1", name: "Offen", color: "gray", count: 0, cards: [] }, { id: "c2", name: "Fertig", color: "green", count: 0, cards: [] }] } },
  calendar: { title: "Diese Woche", body: { from: day(0), days: 7, events: [] } },
  welcome: { title: "Willkommen", body: { headline: "", guests: [], text: [] } },
  qr: { title: "Für Gäste", body: { items: [] } },
  page: { title: "Leere Seite", body: { blocks: [] } },
  picture: CONTENT.picture,
};
const VARIANTS = { normal: CONTENT, long: LONG, empty: EMPTY };

// Slides as full as a slide gets: they still have to fit on the screen.
const FULL_SLIDES = [
  [h(1, "Alles auf einer Folie"), ...Array.from({ length: 6 }, (_, i) => p(`Absatz ${i + 1}: ${"Ein langer Satz, der zeigt, wie voll eine Folie werden kann, bevor sie kleiner wird. ".repeat(3)}`)), { type: "list", ordered: false, items: Array.from({ length: 24 }, (_, i) => ({ spans: [text(`Punkt ${i + 1} mit etwas Text`)], depth: i % 3 })) }],
  [h(1, "Tabelle und Bild"), { type: "table", header: true, rows: Array.from({ length: 14 }, (_, r) => Array.from({ length: 6 }, (_, c) => [text(r === 0 ? `Spalte ${c + 1}` : `${r * 100 + c} €`)])) }, { type: "image", imageUrl: "/api/display/media/photo", width: 1600, height: 900 }, p("Darunter noch ein Absatz.")],
  [h(1, "Kurz")],
];
const SLIDES = Array.from({ length: 6 }, (_, i) => ({ type: "slide", blocks: i === 0 ? [h(1, "Quartalsbericht"), p("Q4, Stand Dezember")] : [h(1, `Folie ${i + 1}`), { type: "list", ordered: true, items: ["Umsatz", "Kosten", "Ausblick"].map((t) => ({ spans: [text(t)], depth: 0 })) }, ...(i % 2 ? [{ type: "image", imageUrl: "/api/display/media/photo", width: 1600, height: 900 }] : [])] }));
const PICTURES = { logo: [320, 96, [65, 70, 230]], photo: [1600, 900, [70, 130, 120]], board: [1920, 1080, [230, 225, 210]] };

// A zone in which it is about ten in the morning now (Etc/GMT-2 is UTC+2).
function storeZone(now) {
  const offset = ((((10 - new Date(now).getUTCHours()) % 24) + 36) % 24) - 12;
  return offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

const base64url = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
// The media server gives a running connection the right to send, as the
// server does after call/speak (LiveKit's RoomService). Best effort.
function livekitAllow(env, identity, publish) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ iss: env.LIVEKIT_KEY, sub: "mock", nbf: now - 5, exp: now + 60, video: { room: "display-mock", roomAdmin: true } })}`;
  const jwt = `${body}.${createHmac("sha256", env.LIVEKIT_SECRET).update(body).digest("base64url")}`;
  void fetch(`${env.LIVEKIT_URL.replace(/^ws/, "http")}/twirp/livekit.RoomService/UpdateParticipant`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
    body: JSON.stringify({ room: "display-mock", identity, permission: { can_subscribe: true, can_publish: publish, can_publish_data: false, can_publish_sources: publish ? ["MICROPHONE", "CAMERA"] : [] } }),
  }).catch(() => {});
}
function livekitToken(env, identity, publish, room = "display-mock") {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ iss: env.LIVEKIT_KEY, sub: identity, name: "Raum Alster", nbf: now - 5, exp: now + 300, metadata: JSON.stringify({ person: identity, device: identity, room: true }), video: { room, roomJoin: true, canSubscribe: true, canPublish: publish, canPublishData: false, canPublishSources: publish ? ["microphone", "camera"] : [] } })}`;
  return `${body}.${createHmac("sha256", env.LIVEKIT_SECRET).update(body).digest("base64url")}`;
}

/** @param {{ env?: Record<string, string | undefined>, pairAfter?: number }} [options] */
export function createMock({ env = process.env, pairAfter = 5000 } = {}) {
  const livekit = !!(env.LIVEKIT_URL && env.LIVEKIT_KEY && env.LIVEKIT_SECRET);
  const pairs = new Map();
  const answered = new Map();
  const streams = new Set();
  let token = null;
  let fail = 0;
  let drop = 0;
  let slow = 0;
  let kind = "room";
  let appearance = "dark";
  let off = false;
  let scene = "busy";
  let bookings = [];
  let slide = 0;
  let call = null;
  // The laptop's code (§8): 8 letters and digits, once and for 15 minutes.
  const shareLetters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const newShareCode = (minutes = 15) => ({ code: [...randomBytes(8)].map((n) => shareLetters[n % shareLetters.length]).join(""), expiresAt: Date.now() + minutes * MIN });
  let share = { code: "7K4M2QXP", expiresAt: Date.now() + 15 * MIN };
  // A recording that starts during the call: { status, kind, by } or null.
  let recording = null;
  // The answers of the room to `asking`, in order (for the tests).
  const consents = [];
  // flowplan | external | external-shown
  let source = "flowplan";
  let stateVersion = 1;
  let joinAnswer = "ok";
  // The call that was sent here: { id, title, by, how, joined, granted, at }.
  let sent = null;
  let speakAnswer = "ok";
  // What the display asked of it (for the tests).
  let sentLog = { joins: 0, speaks: 0, leaves: 0 };
  const listens = () => scene === "wall";
  const currentSent = () => {
    // Not joined for 3 minutes: taken out.
    if (sent && !sent.joined && Date.now() > sent.at + 3 * MIN) sent = null;
    return sent && { id: sent.id, callId: "call0", title: sent.title, by: sent.by, listens: listens() };
  };
  let variant = "normal";
  let only = "all";
  let rotate = 15;
  let storeLang = null;
  let hold = false;
  const gone = new Set();
  const contents = () => VARIANTS[variant] ?? CONTENT;
  // A new presentation (another id) when the slides change.
  const presentId = () => (variant === "long" ? "present-long" : "present0");
  const slides = () => (variant === "long" ? [...SLIDES.slice(0, 1), ...FULL_SLIDES.map((blocks) => ({ type: "slide", blocks })), ...SLIDES.slice(1)] : SLIDES);
  // The live notes of the running booking (§9), changed with /mock/notes.
  const NOTES = () => ({ version: 1, shown: true, transcribing: true, tasks: [{ text: "Angebot schicken", person: "Ben", due: day(2), done: false }, { text: "Raum buchen", done: true }], decisions: [{ text: "Start ist am Montag" }], summary: [] });
  let notes = NOTES();
  const notesBody = () => ({ title: "Sprint-Planung", agenda: [{ type: "list", ordered: true, items: ["Rückblick", "Ziele", "Verschiedenes"].map((t) => ({ spans: [text(t)], depth: 0 })) }], tasks: notes.tasks, decisions: notes.decisions, transcribing: notes.transcribing, summary: notes.summary });
  const notesRev = () => `n${notes.version}`;
  function changeNotes(step) {
    if (step === "add") {
      const n = notes.tasks.length + 1;
      notes.tasks = [...notes.tasks, { text: `Aufgabe ${n} aus dem Gespräch`, person: n % 2 ? "Anna" : undefined, done: false }];
      notes.decisions = [...notes.decisions, { text: `Entscheidung ${notes.decisions.length + 1}` }];
      notes.summary = [...notes.summary, p(`Abschnitt ${notes.summary.length + 1} der Zusammenfassung: besprochen wurden Ziele und nächste Schritte.`)];
    } else if (step === "done") {
      const open = notes.tasks.find((t) => !t.done);
      if (open) open.done = true;
    } else if (step === "transcribing") notes.transcribing = !notes.transcribing;
    else if (step === "long") {
      notes.tasks = Array.from({ length: 22 }, (_, i) => ({ text: `Aufgabe ${i + 1}: ${LONG_NAME}`, person: i % 3 ? "Ben" : undefined, due: i % 4 ? undefined : day(i), done: i % 5 === 0 }));
      notes.decisions = Array.from({ length: 12 }, (_, i) => ({ text: `Entscheidung ${i + 1}: ${LONG_NAME}` }));
      notes.summary = Array.from({ length: 10 }, (_, i) => p(`Absatz ${i + 1} der Zusammenfassung. ${LONG_NAME}.`));
    } else if (step === "hidden") notes.shown = false;
    else if (step === "reset") notes = NOTES();
    if (step !== "reset") notes.version++;
    send("notes", { rev: notesRev() });
  }

  // Who shares the screen; every laptop has its own media room.
  let laptop = { id: "laptop-1", name: "Laptop von Ben", room: "display-mock", seconds: 4 * 3600 };
  let laptops = 1;
  // The state as it was asked for: with or without a tag (for the tests).
  let stateReads = { full: 0, conditional: 0 };
  let slideReads = { fresh: 0, unchanged: 0 };
  let edited = {};
  let lastShowing = null;
  const media = (publish, room) => ({ url: env.LIVEKIT_URL, token: livekitToken(env, "room-mock", publish, room), expiresAt: Date.now() + 5 * MIN });
  const send = (event, data = {}) => {
    for (const stream of streams) stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  function setScene(name) {
    scene = name;
    const now = Date.now();
    const at = (from, to, more) => ({ id: randomUUID(), start: now + from * MIN, end: now + to * MIN, private: false, checkin: null, title: "Sprint-Planung", organizer: "Anna Berg", ...more });
    const later = [at(90, 120, { title: "Kundentermin ACME", organizer: "Ben Kurz" }), at(150, 180, { private: true })];
    bookings = {
      free: later,
      wall: later,
      private: [at(-10, 35, { private: true }), ...later],
      checkin: [at(-4, 26, { checkin: { required: true, done: false, by: now + 6 * MIN } }), ...later],
    }[name] ?? [at(-10, 35, { checkin: { required: true, done: true, by: now } }), ...later];
    slide = 0;
    // "call": another display of the room is in the call (state.call alone).
    call = name === "call" ? { callId: "call0", title: "Sprint-Planung", since: now - 5 * MIN } : null;
    recording = null;
    sent = null;
    consents.length = 0;
    notes = NOTES();
    send("state");
  }
  const publicBooking = (b) => {
    const { title, organizer, ...rest } = b;
    // An external calendar's events (§4): no check-in, no call, neither end
    // nor extend, private unless the administrator lets the room show them.
    if (source !== "flowplan") {
      const hidden = source === "external" || b.private;
      return { ...rest, private: hidden, ...(hidden ? {} : { title, organizer }), checkin: null, join: null, canEnd: false, canExtend: [] };
    }
    const reason = !livekit ? "no_media_server" : joinAnswer === "listeners" ? "listeners_only" : null;
    return {
      ...rest,
      ...(b.private ? {} : { title, organizer }),
      join: b.private ? null : { kind: "flowplan", available: livekit, ...(reason ? { reason } : {}) },
      canEnd: true,
      canExtend: [15, 30],
    };
  };
  function room() {
    const now = Date.now();
    bookings = bookings.filter((b) => b.end > now && !(b.checkin && !b.checkin.done && b.checkin.by < now)).sort((a, b) => a.start - b.start);
    const current = bookings.find((b) => b.start <= now) ?? null;
    const next = bookings.filter((b) => b.start > now);
    const free = next.length ? Math.floor((next[0].start - now) / MIN) : 60;
    return {
      id: "room0",
      name: "Alster",
      capacity: 8,
      equipment: ["screen", "camera", "whiteboard", "phone"],
      status: !current ? "free" : current.checkin && !current.checkin.done ? "checkin" : "busy",
      statusUntil: current ? current.end : (next[0]?.start ?? null),
      current: current && publicBooking(current),
      next: next.slice(0, 8).map(publicBooking),
      book: { minutes: [15, 30, 60].filter((m) => m <= free), maxMinutes: Math.min(60, free) },
      guestQr: CONTENT.qr.body.items.slice(0, 1),
      source: source === "flowplan" ? "flowplan" : "external",
    };
  }
  const rev = (type) => (gone.has(type) ? "gone" : createHash("sha256").update(JSON.stringify(contents()[type].body)).digest("hex").slice(0, 8));
  function state() {
    const now = Date.now();
    const wall = scene === "wall";
    const presenting = scene === "present" || scene === "board-present";
    return {
      version: stateVersion,
      at: now,
      // Store screenshots show a working morning wherever they are made.
      zone: storeLang ? storeZone(now) : "Europe/Berlin",
      lang: storeLang ?? "de",
      hour12: storeLang === "en",
      display: { id: "display0", name: wall ? "Foyer" : "Besprechungsraum Alster", kind: wall ? "wall" : kind },
      brand: { name: "Beispiel GmbH", accent: "#4146E6", logoUrl: "/api/display/media/logo" },
      appearance,
      power: { on: scene !== "off", until: now + 120 * MIN },
      message: scene === "message" ? { id: "m1", text: "Probealarm um 11 Uhr. Bitte bleiben Sie am Platz.", level: "urgent", until: now + 10 * MIN } : null,
      room: wall ? null : room(),
      playlist: { rotateSeconds: rotate, items: Object.keys(CONTENT).filter((type) => only === "all" || only === type).map((type) => ({ id: type, type, title: contents()[type].title, rev: rev(type), seconds: null })), until: now + 60 * MIN },
      present: presenting ? { id: presentId(), kind: scene === "present" ? "slides" : "board", title: "Quartalsbericht", by: "Anna", count: slides().length, index: slide } : null,
      call,
      sent: currentSent(),
      // Null while black (§8); during a call the laptop's screen goes into the call.
      share: scene === "off" ? null : { ...currentShare(), url: `https://flowplan.example/share-screen/${currentShare().code}`, active: scene === "share" && livekit && !call ? { id: laptop.id, name: laptop.name, media: { ...media(false, laptop.room), expiresAt: now + laptop.seconds * 1000 } } : null },
      features: { book: true, checkin: true, calls: true, screenShare: true, notes: true },
    };
  }

  // A code that ended is followed by a new one.
  function currentShare() {
    if (share.expiresAt <= Date.now()) share = newShareCode();
    return share;
  }

  // Changes of the room, as the server answers them.
  function roomAction(action, body) {
    const now = Date.now();
    const found = bookings.find((b) => b.id === body.booking);
    const conflict = [409, { error: "Da war jemand schneller.", code: "conflict", state: state() }];
    if (action === "book") {
      const end = now + Number(body.minutes) * MIN;
      if (!(Number(body.minutes) > 0) || bookings.some((b) => b.start < end && b.end > now)) return conflict;
      bookings.push({ id: randomUUID(), start: now, end, private: false, checkin: null, title: "Spontan gebucht", organizer: "Besprechungsraum Alster" });
    } else if (!found) return conflict;
    else if (action === "checkin") {
      if (!found.checkin) return [409, { error: "Hier ist kein Check-in nötig.", code: "not_now" }];
      found.checkin.done = true;
    } else if (action === "extend") {
      const end = found.end + Number(body.minutes) * MIN;
      if (bookings.some((b) => b !== found && b.start < end && b.end > found.end)) return conflict;
      found.end = end;
    } else if (action === "end") bookings = bookings.filter((b) => b !== found);
    else return [404, { error: "Unbekannte Aktion.", code: "not_found" }];
    send("state");
    return [200, { ok: true, state: state() }];
  }
  // In a webinar the room only listens (§8).
  const sentAnswer = () => (sent ? { sent: { by: sent.by, speak: !listens() && sent.how !== "quiet" } } : {});
  const publish = () => (joinAnswer === "listeners" || (sent && !sent.granted) ? { microphone: false, camera: false, screen: false } : { microphone: true, camera: true, screen: false });
  function callAction(action, body) {
    if (action === "join") {
      if (!livekit) return [409, { error: "Dafür braucht der Server einen Medienserver.", code: "no_media_server" }];
      // The room's answer to a recording that started during the call (§8):
      // the answer and a fresh media, the connection stays.
      if (body.callId && typeof body.consent === "boolean" && call && body.callId === call.callId) {
        consents.push(body.consent);
        if (sent) {
          // Every fresh join closes the sending again.
          sent.granted = false;
          livekitAllow(env, "room-mock", false);
        }
        recording = body.consent && recording ? { ...recording, status: "recording" } : null;
        send("call", { callId: call.callId, type: "recording", recording });
        return [200, { callId: call.callId, title: call.title, media: media(joinAnswer !== "listeners"), me: "room-mock", publish: publish(), captions: true, recording, ...sentAnswer() }];
      }
      if (body.callId) {
        if (!currentSent() || body.callId !== "call0") return [410, { error: "Der Anruf ist beendet.", code: "ended" }];
        sentLog.joins++;
        if (sent.how === "recorded" && !listens() && !body.consent) return [428, { error: "Dieser Anruf wird aufgezeichnet.", code: "consent" }];
        sent.joined = true;
        sent.granted = false;
        call = { callId: "call0", title: sent.title, since: Date.now() };
        recording = sent.how === "recorded" ? { status: "recording", kind: "av", by: "Anna" } : null;
        send("state");
        return [200, { callId: "call0", title: sent.title, media: media(false), me: "room-mock", publish: publish(), captions: false, recording, ...sentAnswer() }];
      }
      if (scene === "recording" && !body.consent) return [428, { error: "Dieser Anruf wird aufgezeichnet.", code: "consent" }];
      if (joinAnswer === "not_started") return [409, { error: "Der Anruf hat noch nicht begonnen.", code: "not_started" }];
      if (joinAnswer === "full") return [409, { error: "Der Anruf ist voll.", code: "full" }];
      call = { callId: "call0", title: "Sprint-Planung", since: Date.now() };
      recording = scene === "recording" ? { status: "recording", kind: "av", by: "Anna" } : null;
      send("state");
      return [200, { callId: "call0", title: "Sprint-Planung", media: media(joinAnswer !== "listeners"), me: "room-mock", publish: publish(), captions: true, recording }];
    }
    if (action === "token") return livekit ? [200, { media: media(!sent || sent.granted) }] : [409, { error: "Kein Medienserver.", code: "no_media_server" }];
    if (action === "alive") return call ? [200, { ok: true }] : [410, { error: "Der Anruf ist beendet.", code: "ended" }];
    if (action === "media" && sent && !sent.granted) return [403, { error: "Hier hat noch niemand etwas eingeschaltet.", code: "not_allowed" }];
    if (action === "speak") {
      sentLog.speaks++;
      if (!sent || !call) return [410, { error: "Der Anruf ist beendet.", code: "ended" }];
      if (speakAnswer === "denied" || !sentAnswer().sent.speak) return [403, { error: "Dieses Display hört nur zu.", code: "not_allowed" }];
      sent.granted = true;
      if (speakAnswer !== "late") livekitAllow(env, "room-mock", true);
      return [200, { publish: publish(), media: media(true) }];
    }
    if (action === "leave") {
      if (sent) sentLog.leaves++;
      sent = null;
      call = null;
      send("state");
    }
    return [200, { ok: true }];
  }

  setScene("busy");

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://mock");
    const path = url.pathname;
    const reply = (status, body, headers = {}) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
      response.end(body === null ? undefined : JSON.stringify(body));
    };
    // Tags leave out what changes with every read (the clock, tokens).
    const tagged = (body) => {
      if (storeLang) body = translate(body, storeLang);
      const tag = `"d1-${createHash("sha256").update(JSON.stringify(body, (key, value) => (["at", "until", "token", "expiresAt"].includes(key) ? undefined : value))).digest("hex").slice(0, 16)}"`;
      if (request.headers["if-none-match"] === tag) return reply(304, null, { ETag: tag });
      return reply(200, body, { ETag: tag });
    };
    let body = {};
    if (request.method === "POST") {
      let raw = "";
      for await (const part of request) raw += part;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return reply(400, { error: "Ungültige Eingabe.", code: "invalid" });
      }
    }
    console.log(new Date().toLocaleTimeString(), request.method, path, request.method === "POST" ? Object.keys(body).join(",") : "");

    if (path.startsWith("/mock")) {
      const [, , what, value] = path.split("/");
      if (what === "scene") setScene(value);
      else if (what === "event") {
        if (value === "caption") send("call", { callId: "call0", type: "captions", name: "Anna", text: "Dann fangen wir mit dem Angebot an." });
        else if (value === "point") send("present", { id: presentId(), index: slide, pointer: { x: 0.6, y: 0.4 } });
        else if (value === "zoom") send("present", { id: presentId(), index: slide, pointer: { x: 0.3, y: 0.35 }, zoom: { x: 0.3, y: 0.35, scale: 2 } });
        else if (value === "clear") send("present", { id: presentId(), index: slide });
        else if (value === "recording") {
          recording = { status: "recording", kind: "av", by: "Anna" };
          send("call", { callId: "call0", type: "recording", recording });
        } else if (value === "recording-ask") {
          recording = { status: "asking", kind: "av", by: "Anna" };
          send("call", { callId: "call0", type: "recording", recording });
        } else if (value === "recording-stop") {
          recording = recording && { ...recording, status: "stopping" };
          send("call", { callId: "call0", type: "recording", recording });
        } else if (value === "recording-off") {
          recording = null;
          send("call", { callId: "call0", type: "recording", recording: null });
        } else if (value === "takeover") {
          // The room is in the call once (§8): the other display has it now.
          send("call", { callId: "call0", type: "ended" });
          call = { callId: "call0", title: "Sprint-Planung", since: call?.since ?? Date.now() };
          send("state");
        } else if (value === "ended") {
          call = null;
          sent = null;
          send("call", { callId: "call0", type: "ended" });
          send("state");
        }
        else send(value);
      } else if (what === "next" || what === "prev") {
        slide = Math.max(0, Math.min(slides().length - 1, slide + (what === "next" ? 1 : -1)));
        send("present", { id: presentId(), index: slide });
      } else if (what === "notes") changeNotes(value);
      else if (what === "fail") fail = Number(value) || 0;
      else if (what === "drop") drop = Number(value) || 0;
      else if (what === "join") {
        joinAnswer = ["not_started", "full", "listeners"].includes(value) ? value : "ok";
        send("state");
      } else if (what === "sent") {
        // The server ends whatever call this display is in.
        if (call) send("call", { callId: call.callId, type: "ended" });
        call = null;
        recording = null;
        sentLog = { joins: 0, speaks: 0, leaves: 0 };
        sent = ["anna", "unnamed", "quiet", "recorded"].includes(value) ? { id: randomUUID(), title: listens() ? "Sprint-Planung" : "Meeting", by: value === "unnamed" ? "" : "Anna Berg", how: value, joined: false, granted: false, at: Date.now() } : null;
        send("state");
      } else if (what === "speak") {
        speakAnswer = ["late", "denied"].includes(value) ? value : "ok";
      } else if (what === "source") {
        source = ["external", "external-shown"].includes(value) ? value : "flowplan";
        send("state");
      } else if (what === "version") {
        stateVersion = Number(value) || 1;
        send("state");
      } else if (what === "laptop") {
        laptops++;
        laptop = { ...laptop, id: `laptop-${laptops}`, name: `Laptop von ${value ?? "Mara"}`, room: `share-${laptops}` };
        send("state");
      } else if (what === "sharetoken") {
        laptop = { ...laptop, seconds: Number(value) || 0 };
      } else if (what === "slide") {
        // No event: the display asks by itself.
        if (value === "original") edited = {};
        else edited[slide] = decodeURIComponent(value ?? "Neu");
      } else if (what === "sharecode") {
        share = newShareCode((Number(value) || 0) / 60);
        send("state");
      }
      else if (what === "slow") slow = Number(value) || 0;
      else if (what === "kind") kind = value === "door" ? "door" : "room";
      else if (what === "appearance") appearance = ["light", "auto"].includes(value) ? value : "dark";
      else if (what === "off" || what === "on") off = what === "off";
      else if (what === "content" && VARIANTS[value]) {
        variant = value;
        send("state");
      } else if (what === "only") {
        only = value || "all";
        send("state");
      } else if (what === "rotate") {
        rotate = Number(value) || 15;
        send("state");
      } else if (what === "lang") {
        storeLang = LANGS.includes(value) ? value : null;
        send("state");
      } else if (what === "hold") hold = value === "1";
      else if (what === "gone") {
        if (value === "none") gone.clear();
        else gone.add(value);
        send("state");
      }
      else if (what === "unpair") {
        token = null;
        for (const stream of streams) stream.end();
      }
      if (["kind", "appearance", "off"].includes(what)) send("state");
      return reply(200, { scene, slide, fail, drop, slow, kind, appearance, join: joinAnswer, stateReads, slideReads, showing: lastShowing, laptop: laptop.id, sent: currentSent(), sentLog, granted: !!sent?.granted, speak: speakAnswer, call: !!call, bookings: bookings.length, variant, only, rotate, gone: [...gone], lang: storeLang, hold, paired: !!token, livekit, recording, consents, source, share: currentShare().code, scenes: ["free", "busy", "private", "checkin", "wall", "off", "present", "board-present", "message", "share", "call", "recording"] });
    }
    if (fail) return reply(fail, { error: "Absichtlicher Fehler des Mocks.", code: "mock" });

    if (off && path.startsWith("/api/display/")) return reply(403, { error: "Bildschirme sind ausgeschaltet.", code: "displays_off" });

    if (path === "/api/display/pair" && request.method === "POST") {
      const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      const pair = { secret: randomBytes(32).toString("base64url"), code: [...randomBytes(8)].map((n) => letters[n % letters.length]).join(""), at: Date.now() };
      const pairId = randomUUID();
      pairs.set(pairId, pair);
      return reply(201, { pairId, secret: pair.secret, code: pair.code, url: `https://flowplan.example/#settings/displays/pair/${pair.code}`, at: Date.now(), expiresAt: pair.at + 10 * MIN, pollMs: 3000 });
    }
    if (path === "/api/display/pair/poll" && request.method === "POST") {
      const pair = pairs.get(body.pairId);
      if (!pair || pair.secret !== body.secret || Date.now() > pair.at + 10 * MIN) return reply(410, { error: "Der Code ist abgelaufen.", code: "expired" });
      if (hold || Date.now() < pair.at + pairAfter) return reply(200, { state: "waiting", pollMs: 3000 });
      token = pair.token ??= `fpt_${randomBytes(30).toString("base64url")}`;
      return reply(200, { state: "paired", token, display: { id: "display0", name: "Besprechungsraum Alster" } });
    }
    if (!path.startsWith("/api/display/")) return reply(404, { error: "Nicht gefunden.", code: "not_found" });
    if (!token || request.headers.authorization !== `Bearer ${token}`) return reply(401, { error: "Nicht gekoppelt.", code: "unpaired" });

    const [, , , area, id, , index] = path.split("/");
    if (area === "token" && request.method === "DELETE") {
      token = null;
      return reply(200, { ok: true });
    }
    if (area === "state") {
      stateReads[request.headers["if-none-match"] ? "conditional" : "full"]++;
      return tagged(state());
    }
    if (area === "heartbeat") {
      lastShowing = body.showing ?? null;
      return reply(200, { ok: true });
    }
    if (area === "events") {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      response.write(": hello\n\n");
      streams.add(response);
      const alive = setInterval(() => response.write(": alive\n\n"), 20_000);
      response.on("close", () => {
        clearInterval(alive);
        streams.delete(response);
      });
      return;
    }
    if (area === "content") {
      const found = contents()[id];
      if (found && gone.has(id)) return tagged({ id, type: "unavailable" });
      return found ? tagged({ id, type: id, title: found.title, rev: rev(id), updatedAt: 0, body: found.body }) : reply(403, { error: "Nicht zugewiesen.", code: "not_assigned" });
    }
    if (area === "media") {
      const picture = PICTURES[id];
      if (!picture) return reply(404, { error: "Nicht gefunden.", code: "not_found" });
      const width = Math.min(Number(url.searchParams.get("w")) || picture[0], picture[0]);
      response.writeHead(200, { "Content-Type": "image/png" });
      return response.end(png(width, Math.round((picture[1] * width) / picture[0]), picture[2]));
    }
    if (area === "room" && request.method === "POST") {
      const key = request.headers["idempotency-key"];
      if (!key) return reply(400, { error: "Idempotency-Key fehlt.", code: "idempotency_key_required" });
      if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
      if (!answered.has(key)) answered.set(key, roomAction(id, body));
      if (drop > 0) {
        drop--;
        return request.socket.destroy();
      }
      return reply(...answered.get(key));
    }
    if (area === "call" && request.method === "POST") return reply(...callAction(id, body));
    if (area === "share" && request.method === "POST") {
      // A code works once: the next laptop needs a new one.
      share = newShareCode();
      setScene("busy");
      return reply(200, { ok: true });
    }
    if (area === "present") {
      if (request.method === "POST") {
        slide = Math.max(0, Math.min(slides().length - 1, Number(body.index) || 0));
        send("present", { id: presentId(), index: slide });
        return reply(200, { ok: true });
      }
      const n = Number(index);
      if (!slides()[n]) return reply(404, { error: "Nicht gefunden.", code: "not_found" });
      const change = edited[n];
      const blocks = slides()[n].blocks;
      const answer = tagged(
        scene === "board-present"
          ? { index: n, type: "picture", imageUrl: change ? "/api/display/media/photo" : "/api/display/media/board", width: change ? 1600 : 1920, height: change ? 900 : 1080 }
          : { index: n, ...slides()[n], ...(change ? { blocks: [h(1, change), ...blocks.slice(1)] } : {}) },
      );
      slideReads[response.statusCode === 304 ? "unchanged" : "fresh"]++;
      return answer;
    }
    if (area === "notes") {
      if (!room().current || !notes.shown) return reply(404, { error: "Keine Notizen.", code: "no_notes" });
      return tagged({ rev: notesRev(), ...notesBody() });
    }
    return reply(404, { error: "Nicht gefunden.", code: "not_found" });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]) || 4400;
  createMock().listen(port, () => {
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
    console.log(`Display mock: http://localhost:${port} (simulator)${lan ? `, http://${lan}:${port} (Apple TV)` : ""}, steer it at /mock`);
  });
}
