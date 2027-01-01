// Android: one round of fresh answers for the widgets of several profiles
// (src/native/suite.ts), with the phone's files, launcher and instances as
// stand-ins (screen.ts).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { load, stubs } from "./screen";
import type { WidgetRequest } from "../src/widgets/api";

const files = new Map<string, string>();
const writes: string[] = [];
stubs["expo-file-system"] = {
  Paths: { document: "doc" },
  File: class {
    path: string;
    constructor(...parts: string[]) {
      this.path = parts.join("/");
    }
    get exists() {
      return files.has(this.path);
    }
    textSync = () => files.get(this.path) ?? "";
    create = () => void files.set(this.path, "");
    delete = () => void files.delete(this.path);
    write = async (text: string) => {
      writes.push(this.path);
      await new Promise((resolve) => setImmediate(resolve));
      files.set(this.path, text);
    };
  },
};
Object.assign(stubs["react-native"], { Appearance: { getColorScheme: () => "light", addChangeListener: () => ({ remove: () => {} }) } });
stubs["expo-constants"] = { default: {} };
stubs["expo-application"] = {};
stubs["/modules/flowplan-native/src"] = { reloadWidgets: () => {}, setWidgetProfiles: () => "same", setWidgetSession: () => "same", widgetAccents: () => ({}), widgetActionError: () => null };
stubs["/modules/flowplan-android/src"] = { setWidgetPreview: () => {}, widgetPreviewsSupported: () => false };
stubs["/widgets/android-suite"] = { SUITE_CLICKS: { complete: "complete" }, renderSuite: (view: unknown) => view };

const HOME = { id: "home", name: "Home", server: "https://home.example" };
const WORK = { id: "work", name: "Work", server: "https://work.example" };
let profiles = [HOME, WORK];
const accents: Record<string, string> = {};
stubs["/store"] = {
  store: {
    profiles: () => ({ active: "home", profiles }),
    deviceTokenOf: (id: string) => `fpd_${id}`,
    setDeviceTokenOf: () => {},
    clockOf: () => null,
    instanceAccent: () => null,
    setInstanceAccent: (id: string, accent: string) => void (accents[id] = accent),
    customHeaders: () => [],
  },
};

// The home screen: its widgets, and what is drawn when.
let onScreen: { widgetName: string; widgetId: number }[] = [];
const drawn: { id: number; view: Record<string, unknown> }[] = [];
stubs["react-native-android-widget"] = {
  requestPinWidget: async () => {},
  getWidgetInfo: async (name: string) => onScreen.filter((w) => w.widgetName === name).map((w) => ({ ...w, width: 300, height: 300 })),
  requestWidgetUpdateById: async ({ widgetId, renderWidget }: { widgetId: number; renderWidget: (info: { width: number; height: number }) => Record<string, unknown> }) => {
    drawn.push({ id: widgetId, view: renderWidget({ width: 300, height: 300 }) });
  },
};

// Each instance answers when the test says so.
type Answer = { ok: boolean; value?: Map<string, unknown>; status?: number; error?: string };
const asked = new Map<string, { requests: WidgetRequest[]; answer: (result: Answer) => void }>();
stubs["/widgets/api"] = {
  widgetAction: async () => ({ ok: true, value: {} }),
  widgetData: (target: { server: string }, requests: WidgetRequest[]) =>
    new Promise<Answer>((resolve) => void asked.set(target.server, { requests, answer: resolve })),
};
const look = (accent: string) => ({ accent, accentDark: accent, onAccent: "#ffffff", onAccentDark: "#000000" });
const tasks = (accent: string) => (requests: WidgetRequest[]): Answer => ({
  ok: true,
  value: new Map(requests.map((r) => [r.id, { id: r.id, kind: r.kind, ok: true, data: { items: [] }, theme: look(accent) }])),
});
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

const suite = load("../src/native/suite", "android") as typeof import("../src/native/suite");
const drawnIds = () => drawn.map((d) => d.id).sort();

beforeEach(() => {
  files.clear();
  asked.clear();
  drawn.length = writes.length = 0;
  profiles = [HOME, WORK];
  onScreen = [
    { widgetName: "FlowplanTaskList", widgetId: 1 },
    { widgetName: "FlowplanTaskList", widgetId: 2 },
  ];
  files.set("doc/widget-bindings.json", JSON.stringify({ 2: { profile: "work", color: "instance" } }));
});

test("an instance that does not answer does not keep the widgets of the others", async () => {
  const round = suite.refreshAndroidSuite({ fetch: true, force: true });
  await settle();
  // Both are asked at once, each for its own widgets.
  assert.deepEqual([...asked.keys()].sort(), [HOME.server, WORK.server]);
  assert.deepEqual(asked.get(WORK.server)!.requests.map((r) => r.id), ["2"]);
  assert.deepEqual(drawn, []);
  const work = asked.get(WORK.server)!;
  work.answer(tasks("#aa0000")(work.requests));
  await settle();
  assert.deepEqual(drawnIds(), [2]);
  asked.get(HOME.server)!.answer({ ok: false, status: 0, error: "" });
  await round;
  // The other one from what is kept; nothing twice.
  assert.deepEqual(drawnIds(), [1, 2]);
});

test("the looks of all profiles are kept in one file, written once", async () => {
  files.set("doc/widget-themes.json", JSON.stringify({ gone: look("#123456") }));
  const round = suite.refreshAndroidSuite({ fetch: true, force: true });
  await settle();
  const [home, work] = [asked.get(HOME.server)!, asked.get(WORK.server)!];
  home.answer(tasks("#00aa00")(home.requests));
  work.answer(tasks("#aa0000")(work.requests));
  await round;
  const looks = JSON.parse(files.get("doc/widget-themes.json")!) as Record<string, { accent: string }>;
  assert.deepEqual(Object.fromEntries(Object.entries(looks).map(([id, look]) => [id, look.accent])), { gone: "#123456", home: "#00aa00", work: "#aa0000" });
  assert.equal(writes.filter((path) => path === "doc/widget-themes.json").length, 1);
  assert.deepEqual(accents, { home: "#00aa00", work: "#aa0000" });
  assert.deepEqual(drawnIds(), [1, 2]);
});

test("one profile: its widgets are drawn once, after what was tapped is settled", async () => {
  profiles = [HOME];
  files.set("doc/widget-actions.json", JSON.stringify({ pending: {}, confirmed: { "task:doc:p1::0": 5 }, failed: {} }));
  const round = suite.refreshAndroidSuite({ fetch: true, force: true });
  await settle();
  const home = asked.get(HOME.server)!;
  home.answer(tasks("#00aa00")(home.requests));
  await round;
  assert.deepEqual(drawnIds(), [1, 2]);
  assert.deepEqual(JSON.parse(files.get("doc/widget-actions.json")!).confirmed, {});
});

test("several profiles: what was tapped is drawn as the instance says once the round is through", async () => {
  files.set("doc/widget-actions.json", JSON.stringify({ pending: {}, confirmed: { "task:doc:p1::0": 5 }, failed: {} }));
  const round = suite.refreshAndroidSuite({ fetch: true, force: true });
  await settle();
  const [home, work] = [asked.get(HOME.server)!, asked.get(WORK.server)!];
  work.answer(tasks("#aa0000")(work.requests));
  await settle();
  home.answer(tasks("#00aa00")(home.requests));
  await round;
  // At once with the tap still marked, and all of them again without it.
  assert.deepEqual(drawnIds(), [1, 1, 2, 2]);
});

test("a cockpit of all instances shows the reachable ones without waiting for the last", async () => {
  onScreen = [{ widgetName: "FlowplanCockpit", widgetId: 7 }];
  files.set("doc/widget-settings.json", JSON.stringify({ home: { 7: { kind: "cockpit", config: { instances: "all" } } } }));
  files.delete("doc/widget-bindings.json");
  const round = suite.refreshAndroidSuite({ fetch: true, force: true });
  await settle();
  assert.deepEqual([...asked.keys()].sort(), [HOME.server, WORK.server]);
  const work = asked.get(WORK.server)!;
  work.answer({ ok: true, value: new Map(work.requests.map((r) => [r.id, { id: r.id, kind: r.kind, ok: true, data: { checks: [] } }])) });
  await settle();
  assert.deepEqual(drawnIds(), [7]);
  asked.get(HOME.server)!.answer({ ok: false, status: 0, error: "" });
  await round;
  assert.deepEqual(drawnIds(), [7, 7]);
});
