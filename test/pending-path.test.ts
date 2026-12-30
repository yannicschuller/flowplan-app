import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterLoad, ofLeftInstance, pathFor, pendingFor } from "../src/pending-path";

const work = "https://flowplan.company.com";
const home = "https://notes.example";
const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("a waiting path belongs to its profile: another one's page does not take it", () => {
  const pending = pendingFor("p2", "/#page/1");
  assert.equal(pathFor(pending, "p2"), "/#page/1");
  assert.equal(pathFor(pending, "p1"), null);
  assert.deepEqual(afterLoad(pending, { profile: "p1", url: `${work}/`, loading: false }, work), { pending, open: null });
  assert.equal(pendingFor(null, "/#page/1"), null);
  assert.equal(pendingFor("p2", null), null);
});

test("taken once its page is there, opened again only when the page is elsewhere", () => {
  const pending = pendingFor("p2", "/#page/1");
  assert.deepEqual(afterLoad(pending, { profile: "p2", url: `${home}/#page/1`, loading: false }, home), { pending: null, open: null });
  assert.deepEqual(afterLoad(pending, { profile: "p2", url: `${home}/`, loading: false }, home), { pending: null, open: "/#page/1" });
  // Still loading: an address opened now would get lost.
  assert.deepEqual(afterLoad(pending, { profile: "p2", url: `${home}/`, loading: true }, home), { pending, open: null });
  assert.deepEqual(afterLoad(null, { profile: "p2", url: `${home}/`, loading: false }, home), { pending: null, open: null });
});

test("the instance being left: its late events are no foreign page for the browser", () => {
  assert.equal(ofLeftInstance(`${work}/#page/9`, home, [work, home], false), true);
  assert.equal(ofLeftInstance(`${home}/#page/9`, home, [work, home], true), false);
  // Its sign-in page while the next one has not started to load.
  assert.equal(ofLeftInstance("https://login.example/x", home, [work, home], true), true);
  assert.equal(ofLeftInstance("https://login.example/x", home, [work, home], false), false);
  // The new page is there: a link to the other instance opens as before.
  assert.equal(ofLeftInstance(`${work}/#page/9`, home, [null, home], false), false);
});

test("the window loads a switched profile at its path and ignores the page it leaves", () => {
  const app = read("src/App.tsx");
  assert.doesNotMatch(app, /pendingPath\.current = (?:path|target\.path|assistant\.path|request\.path|step\.path)/);
  assert.match(app, /switchTo\(target\.profileId\);\s*openLater\(target\.path\);/);
  assert.match(app, /entry=\{\(id\) => pathFor\(pendingPath\.current, id\)\}/);
  const shell = read("src/screens/Shell.tsx");
  assert.match(shell, /fading\.current = false;\s*setSource\(\{ uri: firstAddress\(\) \}\);/);
  assert.match(shell, /const route = [^\n]*\n\s*if \(left\(url\)\) return false;/);
  assert.match(shell, /const bounceForeign = [^\n]*\n\s*if \(left\(url\)\) return false;/);
  assert.match(shell, /const onNavigationStateChange = [^\n]*\n\s*if \(left\(state\.url\)\) return;/);
});
