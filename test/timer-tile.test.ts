// The "Timer" tile in Quick Settings (Android, flowplan#1467): what it shows,
// the action a tap asks for, the timer "start" picks, and the wiring between
// TypeScript and Kotlin that no compiler here can check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TIMER_TILE_CLICK, tileAction, tileStart, timerTile } from "../src/timer-stop";
import { timerProps, type Summary } from "../src/summary";
import { t } from "../src/i18n";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const texts = { start: "Timer starten", starting: "Wird gestartet …", stopping: "Wird gestoppt …", startFailed: "Nicht gestartet", stopFailed: "Nicht gestoppt", noRecent: "Starte einen Timer in Flowplan" };
const summary = { timer: { start: 1_700_000_000_000, title: "Write offer", database: "Work", url: "/#page=e&row=f" } } as unknown as Summary;

test("the tile: on with the timer's title, off with Start, and what the last tap could not do", () => {
  const props = timerProps(summary, "de")!;
  assert.deepEqual(timerTile(props, "running", texts), { active: true, subtitle: "Write offer", starting: texts.starting, stopping: texts.stopping });
  assert.deepEqual(timerTile(null, "idle", texts), { active: false, subtitle: "Timer starten", starting: texts.starting, stopping: texts.stopping });
  // Not stopped: still running, the tile stays on.
  assert.equal(timerTile(props, "stopFailed", texts).active, true);
  assert.equal(timerTile(props, "stopFailed", texts).subtitle, "Nicht gestoppt");
  // Started, but the summary did not come: on, so the next tap stops it.
  assert.deepEqual([timerTile(null, "started", texts).active, timerTile(null, "started", texts).subtitle], [true, ""]);
  assert.equal(timerTile(null, "startFailed", texts).active, false);
  assert.equal(timerTile(null, "startFailed", texts).subtitle, "Nicht gestartet");
  assert.equal(timerTile(null, "noRecent", texts).subtitle, texts.noRecent);
  // A long title stays a line.
  assert.equal(timerTile({ ...props, title: "x".repeat(200) }, "running", texts).subtitle.length, 80);
});

test("a tap asks only for start or stop", () => {
  assert.equal(tileAction({ action: "timer.start", source: "tile" }), "timer.start");
  assert.equal(tileAction({ action: "timer.stop" }), "timer.stop");
  assert.equal(tileAction({ action: "task.complete" }), null);
  assert.equal(tileAction({}), null);
  assert.equal(tileAction(undefined), null);
});

test("start: the most recent timer of the Time widget's answer; one that runs already is only drawn", () => {
  assert.deepEqual(tileStart({ timer: null, recent: [{ pageId: "p", rowId: "r", fieldId: "f", title: "Offer" }, { pageId: "q", rowId: "s", fieldId: "g" }] }), {
    start: { pageId: "p", rowId: "r", fieldId: "f" },
  });
  assert.deepEqual(tileStart({ timer: { start: 1, title: "Offer" }, recent: [{ pageId: "p", rowId: "r", fieldId: "f" }] }), { running: true });
  assert.equal(tileStart({ timer: null, recent: [] }), null);
  assert.equal(tileStart({ timer: null, recent: [{ pageId: "p", rowId: "", fieldId: "f" }] }), null);
  assert.equal(tileStart(null), null);
});

test("the tile's texts in every language", () => {
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const)
    for (const key of ["timerStart", "timerStarting", "timerStopping", "timerStartFailed", "timerStopFailed", "noRecentTimer"] as const) {
      const text = t(key, {}, lang);
      assert.ok(text && text !== key, `${lang} ${key}`);
    }
  for (const folder of ["values", "values-de", "values-fr", "values-b+zh+Hans", "values-b+zh+Hant", "values-es", "values-hi", "values-pl", "values-b+pt+PT", "values-b+pt+BR", "values-ru"])
    assert.match(read(`modules/flowplan-native/android/src/main/res/${folder}/strings.xml`), /<string name="flowplan_tile_timer">[^<]+<\/string>/, folder);
});

test("Android: the tile is a toggle, sends its tap to the widget task, which starts or stops with the instance", () => {
  const manifest = read("modules/flowplan-native/android/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:name="app\.flowplan\.nativeshell\.TimerTileService"[\s\S]*?BIND_QUICK_SETTINGS_TILE[\s\S]*?TOGGLEABLE_TILE" android:value="true"/);
  const kotlin = read("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/TimerTileService.kt");
  assert.match(kotlin, new RegExp(`CLICK = "${TIMER_TILE_CLICK}"`));
  assert.match(kotlin, /Intent\("\$\{context\.packageName\}\.WIDGET_CLICK"\)/);
  assert.match(kotlin, /putExtra\("clickAction", CLICK\)/);
  assert.match(kotlin, /putString\("action", action\)/);
  assert.match(kotlin, /if \(active\) "timer\.stop" else "timer\.start"/);
  // Only once unlocked.
  assert.match(kotlin, /if \(isLocked\) unlockAndRun \{ toggle\(\) \} else toggle\(\)/);
  const module = read("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/FlowplanNativeModule.kt");
  assert.match(module, /Function\("setTimerTile"\) \{ options: TimerTileOptions ->/);
  for (const field of ["active: Boolean", "subtitle: String", "starting: String", "stopping: String"]) assert.match(module, new RegExp(`@Field val ${field}`));
  const task = read("src/native/widget-task.ts");
  assert.match(task, /clickAction === TIMER_TILE_CLICK\)/);
  assert.ok(task.indexOf("TIMER_TILE_CLICK)") < task.indexOf("const kind = kindOfWidget"));
  const sync = read("src/native/sync.ts");
  assert.match(sync, /export async function toggleTimerFromTile\(action: TileAction\)/);
  assert.match(sync, /widgetAction\(target, "timer\.start", next\.start\)/);
  // Every look at the timer draws the tile too.
  assert.match(sync, /drawTile\(props, props \? "running" : "idle"\);/);
});
