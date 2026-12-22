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
//   /mock/event/<event>         identify | reload | caption | point | recording | ended
//   /mock/join/<answer>         ok | not_started | full: how the next joins answer
//   /mock/next, /mock/prev      the presentation's next or previous slide
//   /mock/fail/<status>         every /api/display answer fails (0: works again)
//   /mock/drop/<n>              the next n room actions happen, but their answer is
//                               lost (the connection breaks): the app tries again
//   /mock/slow/<ms>             room actions answer that much later (0: at once)
//   /mock/kind/<kind>           room | door: what kind of display it is
//   /mock/appearance/<value>    dark | light | auto
//   /mock/unpair                the token ends (401: back to pairing)
//   /mock/off, /mock/on         displays switched off (403 displays_off) and on
//
// Calls: with LIVEKIT_URL, LIVEKIT_KEY and LIVEKIT_SECRET (`livekit-server
// --dev` is ws://<host>:7880, devkey, secret) joining gives a real token for
// the room "display-mock"; without them join.reason is "no_media_server".
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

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
const SLIDES = Array.from({ length: 6 }, (_, i) => ({ type: "slide", blocks: i === 0 ? [h(1, "Quartalsbericht"), p("Q4, Stand Dezember")] : [h(1, `Folie ${i + 1}`), { type: "list", ordered: true, items: ["Umsatz", "Kosten", "Ausblick"].map((t) => ({ spans: [text(t)], depth: 0 })) }, ...(i % 2 ? [{ type: "image", imageUrl: "/api/display/media/photo", width: 1600, height: 900 }] : [])] }));
const PICTURES = { logo: [320, 96, [65, 70, 230]], photo: [1600, 900, [70, 130, 120]], board: [1920, 1080, [230, 225, 210]] };

const base64url = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
function livekitToken(env, identity, publish) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ iss: env.LIVEKIT_KEY, sub: identity, name: "Raum Alster", nbf: now - 5, exp: now + 300, metadata: JSON.stringify({ person: identity, device: identity, room: true }), video: { room: "display-mock", roomJoin: true, canSubscribe: true, canPublish: publish, canPublishData: false, canPublishSources: publish ? ["microphone", "camera"] : [] } })}`;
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
  let shareCode = "4821";
  let joinAnswer = "ok";

  const media = (publish) => ({ url: env.LIVEKIT_URL, token: livekitToken(env, "room-mock", publish), expiresAt: Date.now() + 5 * MIN });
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
    call = null;
    send("state");
  }
  const publicBooking = (b) => {
    const { title, organizer, ...rest } = b;
    return {
      ...rest,
      ...(b.private ? {} : { title, organizer }),
      join: b.private ? null : { kind: "flowplan", available: livekit, ...(livekit ? {} : { reason: "no_media_server" }) },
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
      source: "flowplan",
    };
  }
  const rev = (type) => createHash("sha256").update(JSON.stringify(CONTENT[type].body)).digest("hex").slice(0, 8);
  function state() {
    const now = Date.now();
    const wall = scene === "wall";
    const presenting = scene === "present" || scene === "board-present";
    return {
      version: 1,
      at: now,
      zone: "Europe/Berlin",
      lang: "de",
      hour12: false,
      display: { id: "display0", name: wall ? "Foyer" : "Besprechungsraum Alster", kind: wall ? "wall" : kind },
      brand: { name: "Beispiel GmbH", accent: "#4146E6", logoUrl: "/api/display/media/logo" },
      appearance,
      power: { on: scene !== "off", until: now + 120 * MIN },
      message: scene === "message" ? { id: "m1", text: "Probealarm um 11 Uhr. Bitte bleiben Sie am Platz.", level: "urgent", until: now + 10 * MIN } : null,
      room: wall ? null : room(),
      playlist: { rotateSeconds: 15, items: Object.keys(CONTENT).map((type) => ({ id: type, type, title: CONTENT[type].title, rev: rev(type), seconds: null })), until: now + 60 * MIN },
      present: presenting ? { id: "present0", kind: scene === "present" ? "slides" : "board", title: "Quartalsbericht", by: "Anna", count: SLIDES.length, index: slide } : null,
      call,
      share: { code: shareCode, url: `https://flowplan.example/share-screen/${shareCode}`, expiresAt: now + 15 * MIN, active: scene === "share" && livekit ? { name: "Laptop von Ben", media: media(false) } : null },
      features: { book: true, checkin: true, calls: true, screenShare: true, notes: true },
    };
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
  function callAction(action, body) {
    if (action === "join") {
      if (!livekit) return [409, { error: "Dafür braucht der Server einen Medienserver.", code: "no_media_server" }];
      if (scene === "recording" && !body.consent) return [428, { error: "Dieser Anruf wird aufgezeichnet.", code: "consent" }];
      if (joinAnswer === "not_started") return [409, { error: "Der Anruf hat noch nicht begonnen.", code: "not_started" }];
      if (joinAnswer === "full") return [409, { error: "Der Anruf ist voll.", code: "full" }];
      call = { callId: "call0", title: "Sprint-Planung", since: Date.now() };
      send("state");
      return [200, { callId: "call0", title: "Sprint-Planung", media: media(true), me: "room-mock", publish: { microphone: true, camera: true, screen: false }, captions: true, recording: scene === "recording" ? { kind: "av" } : null }];
    }
    if (action === "token") return livekit ? [200, { media: media(true) }] : [409, { error: "Kein Medienserver.", code: "no_media_server" }];
    if (action === "alive") return call ? [200, { ok: true }] : [410, { error: "Der Anruf ist beendet.", code: "ended" }];
    if (action === "leave") {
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
        else if (value === "point") send("present", { id: "present0", index: slide, pointer: { x: 0.6, y: 0.4 } });
        else if (value === "recording") send("call", { callId: "call0", type: "recording" });
        else if (value === "ended") {
          call = null;
          send("call", { callId: "call0", type: "ended" });
          send("state");
        }
        else send(value);
      } else if (what === "next" || what === "prev") {
        slide = Math.max(0, Math.min(SLIDES.length - 1, slide + (what === "next" ? 1 : -1)));
        send("present", { id: "present0", index: slide });
      } else if (what === "fail") fail = Number(value) || 0;
      else if (what === "drop") drop = Number(value) || 0;
      else if (what === "join") joinAnswer = ["not_started", "full"].includes(value) ? value : "ok";
      else if (what === "slow") slow = Number(value) || 0;
      else if (what === "kind") kind = value === "door" ? "door" : "room";
      else if (what === "appearance") appearance = ["light", "auto"].includes(value) ? value : "dark";
      else if (what === "off" || what === "on") off = what === "off";
      else if (what === "unpair") {
        token = null;
        for (const stream of streams) stream.end();
      }
      if (["kind", "appearance"].includes(what)) send("state");
      return reply(200, { scene, slide, fail, drop, slow, kind, appearance, join: joinAnswer, call: !!call, bookings: bookings.length, paired: !!token, livekit, scenes: ["free", "busy", "private", "checkin", "wall", "off", "present", "board-present", "message", "share", "call", "recording"] });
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
      if (Date.now() < pair.at + pairAfter) return reply(200, { state: "waiting", pollMs: 3000 });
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
    if (area === "state") return tagged(state());
    if (area === "heartbeat") return reply(200, { ok: true });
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
      const found = CONTENT[id];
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
      shareCode = String(1000 + (randomBytes(2).readUInt16BE() % 9000));
      setScene("busy");
      return reply(200, { ok: true });
    }
    if (area === "present") {
      if (request.method === "POST") {
        slide = Math.max(0, Math.min(SLIDES.length - 1, Number(body.index) || 0));
        send("present", { id: "present0", index: slide });
        return reply(200, { ok: true });
      }
      const n = Number(index);
      if (!SLIDES[n]) return reply(404, { error: "Nicht gefunden.", code: "not_found" });
      return tagged(scene === "board-present" ? { index: n, type: "picture", imageUrl: "/api/display/media/board", width: 1920, height: 1080 } : { index: n, ...SLIDES[n] });
    }
    if (area === "notes") {
      if (!room().current) return reply(404, { error: "Keine Notizen.", code: "no_notes" });
      return tagged({ rev: "n1", title: "Sprint-Planung", agenda: [{ type: "list", ordered: true, items: ["Rückblick", "Ziele", "Verschiedenes"].map((t) => ({ spans: [text(t)], depth: 0 })) }], tasks: [{ text: "Angebot schicken", person: "Ben", due: day(2), done: false }, { text: "Raum buchen", done: true }], decisions: [{ text: "Start ist am Montag" }], transcribing: true, summary: [] });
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
