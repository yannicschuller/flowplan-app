// The background mail check's IMAP conversation (src/native/mail-watch.ts):
// sign in, ask the inbox for UIDNEXT, UIDVALIDITY and UNSEEN (STATUS), and
// only when there are new UIDs read their envelopes (EXAMINE, UID FETCH
// ENVELOPE FLAGS) – never a body, never a write (EXAMINE is read-only, so
// nothing is marked read). Pure: the bytes go through a MailTransport (the
// native TLS socket, modules/flowplan-mail; a scripted server in
// test/mail-watch.test.ts).

export interface MailTransport {
  write(data: Uint8Array): Promise<void>;
  // A chunk (may be empty), or null once the server closed.
  read(): Promise<Uint8Array | null>;
  close(): void;
}

export type ImapAuth = { kind: "password"; password: string } | { kind: "oauth"; accessToken: string };

// What the check remembers per inbox between runs.
export type InboxState = { uidValidity: number; uidNext: number };

export type NewMail = { uid: number; from: string; fromAddress: string; subject: string; date: string };

export type CheckResult = {
  state: InboxState;
  unseen: number;
  // New unread mails since the last check (newest first, at most `limit`),
  // and how many there were in all.
  mails: NewMail[];
  newCount: number;
};

export class ImapError extends Error {
  constructor(
    readonly code: "auth" | "protocol" | "closed" | "no",
    message: string,
  ) {
    super(message);
    this.name = "ImapError";
  }
}

// ---- Bytes ----

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i],
      b = bytes[i + 1],
      c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const out: number[] = [];
  let buffer = 0,
    bits = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}
export function utf8Encode(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(out);
}
// UTF-8, invalid sequences as U+FFFD.
export function utf8Decode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const a = bytes[i];
    let need = 0,
      code = 0;
    if (a < 0x80) {
      out += String.fromCharCode(a);
      i++;
      continue;
    } else if (a >= 0xc2 && a < 0xe0) (need = 1), (code = a & 31);
    else if (a >= 0xe0 && a < 0xf0) (need = 2), (code = a & 15);
    else if (a >= 0xf0 && a < 0xf5) (need = 3), (code = a & 7);
    else {
      out += "\ufffd";
      i++;
      continue;
    }
    let ok = i + need < bytes.length;
    for (let k = 1; ok && k <= need; k++) {
      const b = bytes[i + k];
      if ((b & 0xc0) !== 0x80) ok = false;
      else code = (code << 6) | (b & 63);
    }
    if (!ok || (need === 2 && code < 0x800) || (need === 3 && (code < 0x10000 || code > 0x10ffff)) || (code >= 0xd800 && code <= 0xdfff)) {
      out += "\ufffd";
      i++;
      continue;
    }
    out += String.fromCodePoint(code);
    i += need + 1;
  }
  return out;
}
// Windows-1252's characters at 0x80–0x9F (ISO-8859-1 has control codes there).
const CP1252 = "€\ufffd‚ƒ„…†‡ˆ‰Š‹Œ\ufffdŽ\ufffd\ufffd‘’“”•–—˜™š›œ\ufffdžŸ";
function decodeCharset(bytes: Uint8Array, charset: string): string {
  const name = charset.toLowerCase().replace(/\*.*$/, "");
  if (name === "utf-8" || name === "utf8" || name === "us-ascii") return utf8Decode(bytes);
  if (/^(iso-8859-1|iso-8859-15|latin1|windows-1252|cp1252)$/.test(name))
    return Array.from(bytes, (b) => (b >= 0x80 && b < 0xa0 && name !== "iso-8859-1" ? CP1252[b - 0x80] : String.fromCharCode(b))).join("");
  // Anything else: as UTF-8 (often right, never worse than the raw bytes).
  return utf8Decode(bytes);
}

// RFC 2047 encoded words ("=?UTF-8?B?…?=", "=?ISO-8859-1?Q?…?="); the
// space between two of them goes.
export function decodeWords(text: string): string {
  return text
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, "$1")
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (_, charset: string, encoding: string, data: string) => {
      if (encoding.toUpperCase() === "B") return decodeCharset(fromBase64(data), charset);
      const bytes: number[] = [];
      for (let i = 0; i < data.length; i++) {
        const char = data[i];
        if (char === "_") bytes.push(32);
        else if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(data.slice(i + 1, i + 3))) {
          bytes.push(parseInt(data.slice(i + 1, i + 3), 16));
          i += 2;
        } else bytes.push(char.charCodeAt(0) & 255);
      }
      return decodeCharset(Uint8Array.from(bytes), charset);
    });
}

// ---- Responses ----

// One response: its line (literals as \u0000<n>\u0000 placeholders) and the
// literals' bytes.
export type Response = { line: string; literals: Uint8Array[] };
export type Value = string | null | Value[];

const MAX_RESPONSE = 4 * 1024 * 1024;

export class ResponseReader {
  private buffer = new Uint8Array(0);
  constructor(private transport: MailTransport) {}

  private async more() {
    const chunk = await this.transport.read();
    if (chunk === null) throw new ImapError("closed", "The server closed the connection.");
    if (!chunk.length) return;
    if (this.buffer.length + chunk.length > MAX_RESPONSE) throw new ImapError("protocol", "Response too long.");
    const next = new Uint8Array(this.buffer.length + chunk.length);
    next.set(this.buffer);
    next.set(chunk, this.buffer.length);
    this.buffer = next;
  }

  private async lineEnd(from: number): Promise<number> {
    for (;;) {
      for (let i = from; i + 1 < this.buffer.length; i++) if (this.buffer[i] === 13 && this.buffer[i + 1] === 10) return i;
      from = Math.max(0, this.buffer.length - 1);
      await this.more();
    }
  }

  async next(): Promise<Response> {
    let line = "";
    const literals: Uint8Array[] = [];
    let start = 0;
    for (;;) {
      const end = await this.lineEnd(start);
      const text = utf8Decode(this.buffer.subarray(start, end));
      const literal = /\{(\d{1,9})\}$/.exec(text);
      if (!literal) {
        line += text;
        this.buffer = this.buffer.slice(end + 2);
        return { line, literals };
      }
      const size = Number(literal[1]);
      if (size > MAX_RESPONSE) throw new ImapError("protocol", "Literal too long.");
      line += text.slice(0, literal.index) + `\u0000${literals.length}\u0000`;
      while (this.buffer.length < end + 2 + size) await this.more();
      literals.push(this.buffer.slice(end + 2, end + 2 + size));
      start = end + 2 + size;
    }
  }
}

// The values of an untagged response after its first words: atoms and
// numbers as strings, NIL as null, quoted strings and literals as text,
// parenthesised lists as arrays.
export function parseValues(response: Response): Value[] {
  const { line, literals } = response;
  let i = 0;
  const list = (close: string | null): Value[] => {
    const out: Value[] = [];
    while (i < line.length) {
      const char = line[i];
      if (char === " ") {
        i++;
      } else if (char === "(") {
        i++;
        out.push(list(")"));
      } else if (char === ")") {
        if (close !== ")") throw new ImapError("protocol", "Unbalanced list.");
        i++;
        return out;
      } else if (char === '"') {
        let value = "";
        i++;
        while (i < line.length && line[i] !== '"') {
          if (line[i] === "\\" && i + 1 < line.length) i++;
          value += line[i++];
        }
        if (line[i] !== '"') throw new ImapError("protocol", "Unterminated string.");
        i++;
        out.push(value);
      } else if (char === "\u0000") {
        const end = line.indexOf("\u0000", i + 1);
        const bytes = literals[Number(line.slice(i + 1, end))];
        if (!bytes || end < 0) throw new ImapError("protocol", "Bad literal.");
        out.push(utf8Decode(bytes));
        i = end + 1;
      } else {
        let atom = "";
        // Brackets belong to the atom (BODY[], [UIDNEXT 5]) – with their
        // spaces, so a response code stays one value.
        let depth = 0;
        while (i < line.length && (depth > 0 || !" ()\"\u0000".includes(line[i]))) {
          if (line[i] === "[") depth++;
          else if (line[i] === "]") depth = Math.max(0, depth - 1);
          atom += line[i++];
        }
        out.push(atom.toUpperCase() === "NIL" ? null : atom);
      }
    }
    if (close) throw new ImapError("protocol", "Unterminated list.");
    return out;
  };
  return list(null);
}

// ---- Commands ----

// A string as IMAP wants it: quoted when plain ASCII without CR/LF, else a
// literal (sent after the server's "+").
type Arg = { quoted: string } | { literal: Uint8Array };
export function imapString(value: string): Arg {
  if (/^[\x20-\x7e]*$/.test(value) && value.length < 1000) return { quoted: `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"` };
  return { literal: utf8Encode(value) };
}

export class ImapSession {
  private reader: ResponseReader;
  private tag = 0;
  constructor(private transport: MailTransport) {
    this.reader = new ResponseReader(transport);
  }

  async greeting() {
    const response = await this.reader.next();
    if (/^\* (OK|PREAUTH)\b/i.test(response.line)) return;
    if (/^\* BYE\b/i.test(response.line)) throw new ImapError("no", response.line.slice(6, 200));
    throw new ImapError("protocol", "No greeting.");
  }

  // Sends a command made of text and arguments; collects the untagged
  // responses until the tagged one. `onContinue` answers a "+" that is not
  // a literal's (AUTHENTICATE's error challenge).
  async command(parts: (string | Arg)[], onContinue?: (response: Response) => Uint8Array): Promise<Response[]> {
    const tag = `F${++this.tag}`;
    const untagged: Response[] = [];
    let pending: Uint8Array[] = [utf8Encode(`${tag} `)];
    const literals: Uint8Array[] = [];
    for (const part of parts) {
      if (typeof part === "string") pending.push(utf8Encode(part));
      else if ("quoted" in part) pending.push(utf8Encode(part.quoted));
      else {
        pending.push(utf8Encode(`{${part.literal.length}}\r\n`));
        await this.transport.write(concat(pending));
        pending = [];
        // Wait for the go-ahead before the literal's bytes.
        for (;;) {
          const response = await this.reader.next();
          if (response.line.startsWith("+")) break;
          if (response.line.startsWith(`${tag} `)) throw new ImapError("no", tagText(response.line));
          untagged.push(response);
        }
        pending.push(part.literal);
        literals.push(part.literal);
      }
    }
    pending.push(utf8Encode("\r\n"));
    await this.transport.write(concat(pending));
    for (;;) {
      const response = await this.reader.next();
      if (response.line.startsWith(`${tag} `)) {
        const status = response.line.slice(tag.length + 1, tag.length + 4).toUpperCase();
        if (status === "OK ") return untagged;
        throw new ImapError("no", tagText(response.line));
      }
      if (response.line.startsWith("+")) {
        await this.transport.write(onContinue ? onContinue(response) : utf8Encode("\r\n"));
        continue;
      }
      if (/^\* BYE\b/i.test(response.line)) {
        // A BYE before LOGOUT's OK is the server leaving.
        if (parts[0] !== "LOGOUT") throw new ImapError("closed", response.line.slice(6, 200));
      }
      untagged.push(response);
    }
  }

  async login(user: string, auth: ImapAuth) {
    try {
      if (auth.kind === "password") await this.command(["LOGIN ", imapString(user), " ", imapString(auth.password)]);
      else {
        const token = toBase64(utf8Encode(`user=${user}\u0001auth=Bearer ${auth.accessToken}\u0001\u0001`));
        // SASL-IR; on an error the server sends a challenge, answered empty.
        await this.command([`AUTHENTICATE XOAUTH2 ${token}`], () => utf8Encode("\r\n"));
      }
    } catch (error) {
      // The server is busy or down for now (RFC 5530), or a limit of
      // connections: nothing is wrong with the sign-in.
      if (error instanceof ImapError && error.code === "no" && /\[(UNAVAILABLE|INUSE|LIMIT|SERVERBUG)\]/i.test(error.message)) throw new ImapError("closed", error.message);
      if (error instanceof ImapError && error.code === "no") throw new ImapError("auth", error.message);
      throw error;
    }
  }

  async logout() {
    try {
      await this.command(["LOGOUT"]);
    } catch {}
  }
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
const tagText = (line: string) => line.replace(/^\S+ \S+ ?/, "").slice(0, 200);

// ---- The check ----

const number = (value: Value | undefined) => (typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : null);

export function parseStatus(responses: Response[]): { uidNext: number; uidValidity: number; unseen: number } | null {
  for (const response of responses) {
    if (!/^\* STATUS /i.test(response.line)) continue;
    const values = parseValues({ line: response.line.slice(9), literals: response.literals });
    const items = values.find((v): v is Value[] => Array.isArray(v));
    if (!items) continue;
    const map = new Map<string, number | null>();
    for (let i = 0; i + 1 < items.length; i += 2) if (typeof items[i] === "string") map.set((items[i] as string).toUpperCase(), number(items[i + 1]));
    const uidNext = map.get("UIDNEXT"),
      uidValidity = map.get("UIDVALIDITY"),
      unseen = map.get("UNSEEN");
    if (uidNext == null || uidValidity == null) return null;
    return { uidNext, uidValidity, unseen: unseen ?? 0 };
  }
  return null;
}

const text = (value: Value | undefined) => (typeof value === "string" ? value : "");
function firstAddress(value: Value | undefined): { name: string; address: string } {
  if (!Array.isArray(value) || !Array.isArray(value[0])) return { name: "", address: "" };
  const [name, , mailbox, host] = value[0] as Value[];
  const address = mailbox && host ? `${text(mailbox)}@${text(host)}` : text(mailbox);
  return { name: decodeWords(text(name)).trim(), address };
}

export function parseFetches(responses: Response[]): { uid: number; seen: boolean; mail: NewMail }[] {
  const out: { uid: number; seen: boolean; mail: NewMail }[] = [];
  for (const response of responses) {
    const head = /^\* \d+ FETCH /i.exec(response.line);
    if (!head) continue;
    let values: Value[];
    try {
      values = parseValues({ line: response.line.slice(head[0].length), literals: response.literals });
    } catch {
      continue;
    }
    const items = values[0];
    if (!Array.isArray(items)) continue;
    let uid: number | null = null,
      seen = false,
      envelope: Value[] | null = null;
    for (let i = 0; i + 1 < items.length; i += 2) {
      const key = text(items[i]).toUpperCase();
      const value = items[i + 1];
      if (key === "UID") uid = number(value);
      else if (key === "FLAGS" && Array.isArray(value)) seen = value.some((f) => text(f).toLowerCase() === "\\seen");
      else if (key === "ENVELOPE" && Array.isArray(value)) envelope = value;
    }
    if (uid === null || !envelope) continue;
    const from = firstAddress(envelope[2]);
    out.push({
      uid,
      seen,
      mail: { uid, from: from.name || from.address, fromAddress: from.address, subject: decodeWords(text(envelope[1])).replace(/\s+/g, " ").trim(), date: text(envelope[0]) },
    });
  }
  return out;
}

// The check of one inbox. Without a state (first run) or after the inbox
// was rebuilt (UIDVALIDITY changed) only the state is taken: no
// notifications for mail that was there before.
export async function checkInbox(
  transport: MailTransport,
  options: { user: string; auth: ImapAuth; state: InboxState | null; limit?: number },
): Promise<CheckResult> {
  const limit = options.limit ?? 5;
  const session = new ImapSession(transport);
  try {
    await session.greeting();
    await session.login(options.user, options.auth);
    const status = parseStatus(await session.command(["STATUS INBOX (UIDNEXT UIDVALIDITY UNSEEN)"]));
    if (!status) throw new ImapError("protocol", "No STATUS answer.");
    const state = { uidValidity: status.uidValidity, uidNext: status.uidNext };
    const previous = options.state;
    if (!previous || previous.uidValidity !== status.uidValidity || status.uidNext <= previous.uidNext) {
      await session.logout();
      return { state, unseen: status.unseen, mails: [], newCount: 0 };
    }
    // At most the last 50 new UIDs are looked at.
    const from = Math.max(previous.uidNext, status.uidNext - 50);
    await session.command(["EXAMINE INBOX"]);
    const fetched = parseFetches(await session.command([`UID FETCH ${from}:* (UID FLAGS ENVELOPE)`]));
    // "n:*" brings the last message even when its UID is below n.
    const fresh = fetched.filter((f) => f.uid >= from && !f.seen).sort((a, b) => b.uid - a.uid);
    await session.logout();
    return { state, unseen: status.unseen, mails: fresh.slice(0, limit).map((f) => f.mail), newCount: fresh.length };
  } finally {
    transport.close();
  }
}
