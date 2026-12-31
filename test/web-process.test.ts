import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { device, openWindow, SERVER } from "./window";
import { BACK_IN_FRONT_MS, ENDS_WITHIN_MS, openPageOf, ProcessEnds } from "../src/web-process";

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  Object.assign(device, { answers: true, copy: null, call: "idle" });
});
afterEach(() => mock.timers.reset());

test("a page whose process ends comes back once, then the start page, then nothing by itself", () => {
  const ends = new ProcessEnds();
  assert.deepEqual([0, 5000, 10_000].map((at) => ends.ended(at)), ["again", "start", "stop"]);
  // A minute without one: from the beginning.
  assert.equal(ends.ended(10_000 + ENDS_WITHIN_MS), "again");
  ends.clear();
  assert.equal(ends.ended(10_001 + ENDS_WITHIN_MS), "again");
});

test("an end in the background does not count, nor one the system tells of on the way back", () => {
  const ends = new ProcessEnds();
  ends.front(false, 0);
  for (const at of [1, 2, 3]) assert.equal(ends.ended(at), "again");
  ends.front(true, 1000);
  // Already in front: "active" after "inactive" does not start it anew.
  ends.front(true, 1500);
  assert.equal(ends.ended(1000 + BACK_IN_FRONT_MS - 1), "again");
  assert.equal(ends.ended(1000 + BACK_IN_FRONT_MS), "again");
  assert.equal(ends.ended(1000 + BACK_IN_FRONT_MS + 1), "start");
});

test("only a page of the instance comes back, never an address of a sign-in", () => {
  assert.equal(openPageOf(`${SERVER}/#page/1`, SERVER), `${SERVER}/#page/1`);
  for (const url of ["", "about:blank", "https://id.example/login", `${SERVER}/api/auth/callback?code=1`]) assert.equal(openPageOf(url, SERVER), null, url);
});

const page = `${SERVER}/#page/1`;

test("Android: a dead web view is replaced by a new one with the page that was open", async () => {
  const shell = openWindow("android");
  await shell.arrives(`${SERVER}/`);
  await shell.moves(page);
  const before = shell.web()!.key;
  await shell.processEnds();
  assert.notEqual(shell.web()!.key, before, "a new web view");
  assert.equal(shell.web()!.source.uri, page);
  assert.deepEqual(shell.reloads, [], "the dead one is left alone");
});

test("Android: the page is still known when the instance does not answer right away", async () => {
  const shell = openWindow("android");
  await shell.arrives(page);
  device.answers = false;
  await shell.processEnds();
  mock.timers.tick(2000);
  await shell.settle();
  assert.equal(shell.web(), undefined, "the offline screen");
  await (shell.elements().find((each) => each.props.onRetry)!.props.onRetry as () => void)();
  await shell.settle();
  assert.equal(shell.web()!.source.uri, page);
});

test("iPhone: the live page loads again where it was, in the same web view", async () => {
  const shell = openWindow("ios");
  await shell.arrives(page);
  const before = shell.web()!.key;
  await shell.processEnds();
  assert.deepEqual([shell.reloads.length, shell.web()!.key], [1, before]);
});

test("iPhone without a connection: the stored copy comes back at the same place", async () => {
  Object.assign(device, { answers: false, copy: "<html>copy</html>" });
  const shell = openWindow("ios");
  await shell.settle();
  const before = shell.web()!;
  assert.ok(before.source.html);
  await shell.moves(page);
  await shell.processEnds();
  assert.notEqual(shell.web()!.key, before.key, "the same text in the same web view loads nothing");
  assert.deepEqual(shell.web()!.source, { html: device.copy, baseUrl: page });
  assert.deepEqual(shell.reloads, []);
});

for (const os of ["ios", "android"] as const)
  test(`${os}: a page that ends its process again gives way to the start page, and one can open it again`, async () => {
    const shell = openWindow(os);
    await shell.arrives(page);
    await shell.processEnds();
    await shell.arrives(page);
    assert.equal(shell.asked(), null);
    mock.timers.tick(5000);
    const before = shell.web()!.key;
    await shell.processEnds();
    assert.equal(shell.web()!.source.uri, SERVER);
    assert.notEqual(shell.web()!.key, before);
    assert.equal(shell.asked(), "This page needs too much memory on this device");
    await shell.answer("Open again");
    assert.equal(shell.web()!.source.uri, page);
    // Asked for: it counts from the beginning.
    await shell.arrives(page);
    await shell.processEnds();
    assert.equal(shell.asked(), null);
  });

test("a start page that ends its process too: no more loads, a screen with two ways on", async () => {
  const shell = openWindow("android");
  for (let i = 0; i < 2; i++) {
    await shell.arrives(`${SERVER}/`);
    await shell.processEnds();
  }
  await shell.answer("Close");
  await shell.arrives(`${SERVER}/`);
  await shell.processEnds();
  assert.equal(shell.web(), undefined);
  assert.equal(shell.elements().find((each) => each.props.onRetry)!.props.reason, "tooHeavy");
});

test("the notice waits while something lies over the window", async () => {
  const shell = openWindow("ios");
  await shell.arrives(page);
  await shell.processEnds();
  await shell.give({ active: false });
  await shell.processEnds();
  assert.equal(shell.asked(), null);
  await shell.give({ active: true });
  assert.equal(shell.asked(), "This page needs too much memory on this device");
  await shell.answer("Close");
});

for (const os of ["ios", "android"] as const)
  test(`${os}: ended in the background, the page waits for the app – and a tap on a notification is not lost`, async () => {
    const shell = openWindow(os);
    await shell.arrives(page);
    const loads = () => [shell.reloads.length, shell.web()!.key];
    const before = loads();
    device.go("background");
    // As often as the system likes.
    for (let i = 0; i < 5; i++) await shell.processEnds();
    assert.deepEqual(loads(), before);
    shell.navigate("/#inbox");
    device.go("active");
    await shell.settle();
    assert.notDeepEqual(loads(), before);
    assert.equal(shell.web()!.source.uri, `${SERVER}/#inbox`);
    assert.equal(shell.asked(), null);
  });

test("during a call the page comes back in the background too", async () => {
  const shell = openWindow("ios");
  await shell.arrives(page);
  device.go("background");
  await shell.processEnds();
  assert.equal(shell.reloads.length, 0);
  device.call = "ringing";
  for (const each of [...device.callsChanged]) each();
  await shell.settle();
  assert.equal(shell.reloads.length, 1);
});
