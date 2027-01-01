// Files on their way from the page to the share sheet: a file link, which the
// page fetches with its cookies (bridge-script.ts downloadScript) and hands
// over in pieces – each is written before the next one is asked for, so a
// large file is never in memory as a whole –, and an export the page has made
// itself (FlowplanApp.saveFile), which comes whole. One loads at a time, the
// others wait. The window shows how far it is and what went wrong
// (screens/DownloadProgress.tsx).
//
// Pure; src/native/downloads.ts has the files and the share sheet.

export type DownloadMessage =
  | { type: "download"; id: string; step: "begin"; name: string; mime: string; total: number }
  | { type: "download"; id: string; step: "piece"; base64: string; bytes: number }
  // alive: the answer to "ping".
  | { type: "download"; id: string; step: "end" | "alive" }
  | { type: "downloadFailed"; id: string };

export type DownloadFiles = {
  // A new, empty file; where it is.
  create: (id: string, name: string) => string;
  append: (uri: string, base64: string) => Promise<void>;
  // Free bytes on the device; null: unknown.
  free: () => number | null;
  remove: (uri: string) => void;
  // Through when the share sheet is closed; rejected when it never opened.
  share: (uri: string, mime: string) => Promise<void>;
};

// What the window shows; name: as soon as it is known.
export type DownloadShown = { id: string; name: string | null; received: number; total: number; failed: false | "failed" | "noSpace" };

type Item = {
  id: string;
  // The page fetches this address, or has handed over this content.
  url: string | null;
  content: string | null;
  name: string | null;
  mime: string;
  received: number;
  // 0: unknown.
  total: number;
  uri: string | null;
  step: "waits" | "loads" | "ready" | "failed";
  noSpace: boolean;
};

// Nothing heard from the page for so long: it is asked, and without an answer
// it is gone (another document came in its place).
export const QUIET_MS = 10_000;
export const ANSWERS_MS = 5000;
// What stays free on the device: iOS ends an app that writes to a full disk.
const SPARE = 32 * 1024 * 1024;

export const downloadEvent = (id: string, ask: "next" | "ping" | "stop") =>
  `window.dispatchEvent(new CustomEvent("flowplan:download", { detail: ${JSON.stringify({ id, ask })} })); true;`;

// A name the file system takes (255 bytes at most on Android), never a path.
// A long one keeps its ending: it says which apps can open the file.
const MAX_NAME = 200;
const bytesOf = (code: number) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
export function fileName(name: unknown): string {
  const safe = String(name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  if (/^[.\s]*$/.test(safe)) return "download";
  const ending = /\.[a-z0-9]{1,10}$/i.exec(safe)?.[0] ?? "";
  let room = MAX_NAME - ending.length;
  let start = "";
  for (const char of safe.slice(0, safe.length - ending.length)) {
    room -= bytesOf(char.codePointAt(0)!);
    if (room < 0) break;
    start += char;
  }
  return start + ending;
}

// The folder of each file is named after its id, which begins with the time:
// what an earlier start left behind is found by it.
let count = 0;
const newId = (now: number) => `${now.toString(36)}-${++count}`;
export function madeAt(id: string): number | null {
  const time = /^([0-9a-z]{6,12})-\d+$/.exec(id)?.[1];
  return time ? parseInt(time, 36) : null;
}

export class Downloads {
  private items: Item[] = [];
  private inFront = false;
  private quiet: ReturnType<typeof setTimeout> | null = null;
  private shown: DownloadShown | null = null;
  private listeners = new Set<() => void>();
  private cleared = 0;
  // A share sheet is open. What the person taps in the window ends that: it
  // is not under a sheet then, whatever became of the last one's answer.
  private sharing = false;
  constructor(
    // In the page.
    private run: (script: string) => void,
    private script: (url: string, id: string) => string,
    private files: DownloadFiles,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.shown;

  // A file link was tapped; again while it is on its way: nothing more.
  start(url: string) {
    this.sharing = false;
    if (this.items.some((item) => item.url === url && item.step !== "failed")) return this.next();
    this.add({ url, content: null, name: null, mime: "" });
  }
  // An export of the page.
  save(name: unknown, base64: unknown, mime: unknown) {
    if (typeof base64 === "string") this.add({ url: null, content: base64, name: fileName(name), mime: String(mime ?? "") });
  }
  // The share sheet can open: the window is in front and nothing of the app
  // lies over it.
  front(on: boolean) {
    this.inFront = on;
    this.next();
  }
  // The page is gone, and what it was fetching with it.
  pageGone() {
    const item = this.loading();
    if (item?.url) this.fail(item);
  }
  // The buttons of what is shown.
  retry() {
    const item = this.head();
    if (item?.step !== "failed") return;
    this.sharing = false;
    // Complete, only the share sheet did not open.
    item.step = item.uri ? "ready" : "waits";
    this.next();
  }
  cancel() {
    const item = this.head();
    if (!item) return;
    this.sharing = false;
    this.drop(item);
    this.next();
  }
  // Another instance in the window, or the window goes.
  clear() {
    this.cleared++;
    for (const item of [...this.items]) this.drop(item);
    this.tell();
  }

  async message(message: DownloadMessage) {
    const item = this.loading();
    if (!item?.url || item.id !== message.id) return;
    const there = () => item.id === message.id && item.step === "loads" && this.items.includes(item);
    this.listen(item);
    if (message.type === "downloadFailed") return this.fail(item);
    try {
      if (message.step === "begin") {
        item.name = fileName(message.name);
        item.mime = String(message.mime ?? "");
        item.total = message.total > 0 ? message.total : 0;
        if (!this.room(item.total)) return this.refuse(item, true);
        item.uri = this.files.create(item.id, item.name);
      } else if (message.step === "piece") {
        if (!item.uri || typeof message.base64 !== "string") return this.refuse(item);
        if (!this.room(message.base64.length)) return this.refuse(item, true);
        await this.files.append(item.uri, message.base64);
        if (!there()) return;
        item.received += message.bytes > 0 ? message.bytes : 0;
      } else if (message.step === "end") {
        if (!item.uri) return this.refuse(item);
        this.unwatch();
        item.step = "ready";
        return this.next();
      } else return;
      this.run(downloadEvent(item.id, "next"));
      this.tell();
    } catch {
      if (there()) this.refuse(item);
    }
  }

  private add(what: Pick<Item, "url" | "content" | "name" | "mime">) {
    // It takes the place of what failed before.
    for (const item of this.items.filter((each) => each.step === "failed")) this.drop(item);
    this.items.push({ id: newId(Date.now()), received: 0, total: 0, uri: null, step: "waits", noSpace: false, ...what });
    this.next();
  }
  private loading = () => this.items.find((item) => item.step === "loads");
  private head = () => this.items.find((item) => item.step === "failed") ?? this.items[0];

  private next() {
    // One share sheet at a time: the system opens no second one over it.
    const ready = this.inFront && !this.sharing ? this.items.find((each) => each.step === "ready") : null;
    if (ready) this.share(ready);
    const item = this.loading() ? null : this.items.find((each) => each.step === "waits");
    if (item) {
      // Its own id for every try: what the last one still says is not taken.
      Object.assign(item, { id: newId(Date.now()), step: "loads", received: 0, total: 0, noSpace: false });
      if (item.url) {
        this.listen(item);
        this.run(this.script(item.url, item.id));
      } else void this.write(item);
    }
    this.tell();
  }
  private async write(item: Item) {
    const { id } = item;
    const there = () => item.id === id && item.step === "loads" && this.items.includes(item);
    try {
      if (!this.room(item.content!.length)) return this.fail(item, true);
      item.uri = this.files.create(id, item.name!);
      item.received = item.total = Math.floor((item.content!.length / 4) * 3);
      await this.files.append(item.uri, item.content!);
      if (!there()) return;
      item.step = "ready";
      this.next();
    } catch {
      if (there()) this.fail(item);
    }
  }
  private share(item: Item) {
    this.items = this.items.filter((each) => each !== item);
    const { cleared } = this;
    this.sharing = true;
    void this.files
      .share(item.uri!, item.mime)
      .catch(() => {
        if (cleared !== this.cleared) return this.files.remove(item.uri!);
        item.step = "failed";
        this.items.push(item);
      })
      .then(() => {
        this.sharing = false;
        this.next();
      });
  }

  private room(bytes: number) {
    const free = this.files.free();
    return typeof free !== "number" || free - bytes > SPARE;
  }
  private fail(item: Item, noSpace = false) {
    if (item.step === "loads") this.unwatch();
    if (item.uri) this.files.remove(item.uri);
    Object.assign(item, { uri: null, step: "failed", noSpace });
    this.next();
  }
  // The app gives up: the page stops fetching.
  private refuse(item: Item, noSpace = false) {
    this.run(downloadEvent(item.id, "stop"));
    this.fail(item, noSpace);
  }
  private drop(item: Item) {
    if (item.step === "loads") {
      this.unwatch();
      if (item.url) this.run(downloadEvent(item.id, "stop"));
    }
    if (item.uri) this.files.remove(item.uri);
    this.items = this.items.filter((each) => each !== item);
  }

  private listen(item: Item, asked = false) {
    this.unwatch();
    this.quiet = setTimeout(
      () => {
        if (asked) return this.fail(item);
        this.listen(item, true);
        this.run(downloadEvent(item.id, "ping"));
      },
      asked ? ANSWERS_MS : QUIET_MS,
    );
  }
  private unwatch() {
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = null;
  }

  private tell() {
    const item = this.head();
    this.shown = item
      ? { id: item.id, name: item.name, received: item.received, total: item.total, failed: item.step === "failed" ? (item.noSpace ? "noSpace" : "failed") : false }
      : null;
    for (const listener of [...this.listeners]) listener();
  }
}
