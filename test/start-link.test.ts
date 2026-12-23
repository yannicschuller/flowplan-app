import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startLink } from "../src/start-link";

const NOTE = "flowplan://capture?mode=note";
const setup = (link: string | null) => {
  const opened: string[] = [];
  let asked = 0;
  const take = startLink(async () => {
    asked++;
    return link;
  });
  const run = (ready: boolean, needs = true) => take({ ready, needsInstance: () => needs, open: (url) => void opened.push(url) });
  return { opened, run, asked: () => asked };
};

test("the link that started the app acts once, not again with another profile", async () => {
  const { opened, run, asked } = setup(NOTE);
  await run(true);
  await run(true);
  await run(false);
  await run(true);
  assert.deepEqual(opened, [NOTE]);
  assert.equal(asked(), 1);
});

test("two subscriptions before the system answered: still once", async () => {
  const { opened, run } = setup(NOTE);
  await Promise.all([run(true), run(true)]);
  assert.deepEqual(opened, [NOTE]);
});

test("without an instance it waits for the first one, then acts once", async () => {
  const { opened, run } = setup("flowplan://open?path=%2F%23inbox");
  await run(false);
  assert.deepEqual(opened, []);
  await run(true);
  await run(true);
  assert.equal(opened.length, 1);
});

test("a link that asks for an instance itself acts before the setup, and not again after it", async () => {
  const { opened, run } = setup("flowplan://open?url=https%3A%2F%2Fother.example.org%2F");
  await run(false, false);
  await run(true, false);
  assert.equal(opened.length, 1);
});

test("no link, or a system that cannot say: nothing happens", async () => {
  const { opened, run } = setup(null);
  await run(true);
  assert.equal(opened.length, 0);
  await startLink(() => Promise.reject(new Error("no")))({ ready: true, needsInstance: () => true, open: (url) => void opened.push(url) });
  assert.deepEqual(opened, []);
});

test("App.tsx takes the start link only this way; links while running go straight on", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "..", file), "utf8");
  const app = read("src/App.tsx");
  assert.equal(app.match(/getInitialURL/g)?.length, 1);
  assert.match(app, /useState\(\(\) => startLink\(\(\) => Linking\.getInitialURL\(\)\)\)/);
  assert.match(app, /Linking\.addEventListener\("url", \(\{ url \}\) => appLink\(url\)\)/);
  assert.match(read("src/native/actions.ts"), /if \(QuickActions\.initial && !initialTaken\) handle\(QuickActions\.initial\);/);
});
