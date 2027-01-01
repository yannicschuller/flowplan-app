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
const login = `${SERVER}/login`;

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

test("Android: ended in the background, the next profile gets a web view of its own too", async () => {
  const shell = openWindow("android");
  await shell.arrives(page);
  device.go("background");
  await shell.processEnds();
  const before = shell.web()!.key;
  // A notification of the other profile, tapped before the app is active again.
  await shell.give({ server: "https://other.example", profile: "p2" });
  device.go("active");
  await shell.settle();
  assert.notEqual(shell.web()!.key, before, "a new web view");
  assert.ok(shell.web()!.source.uri!.startsWith("https://other.example"));
});

test("iPhone: the page that was open loads again, not the one the window started with", async () => {
  const shell = openWindow("ios");
  await shell.arrives(`${SERVER}/`);
  await shell.moves(page);
  const before = shell.web()!;
  assert.equal(before.source.uri, SERVER);
  await shell.processEnds();
  assert.notEqual(shell.web()!.key, before.key);
  assert.equal(shell.web()!.source.uri, page);
  // reload() in a web view whose process has ended loads its `source`.
  assert.deepEqual(shell.reloads, []);
  // Where the window started there: also.
  await shell.arrives(page);
  const { key } = shell.web()!;
  mock.timers.tick(ENDS_WITHIN_MS);
  await shell.processEnds();
  assert.notEqual(shell.web()!.key, key);
  assert.equal(shell.web()!.source.uri, page);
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

test("a sign-in from the browser is redeemed once the page is back, not in the one that is gone", async () => {
  for (const [os, away] of [["android", true], ["ios", true], ["ios", false]] as const) {
    const shell = openWindow(os);
    await shell.arrives(login);
    await shell.says({ type: "signIn", via: "sso" });
    mock.timers.tick(2000);
    await shell.settle();
    if (away) device.go("background");
    await shell.processEnds();
    shell.ran.length = 0;
    // Android hands the link over before the app is active again.
    shell.signedIn("once");
    await shell.settle();
    assert.deepEqual(shell.ran.filter((script) => script.includes("desktop-redeem")), [], `${os} ${away}`);
    if (away) device.go("active");
    await shell.settle();
    await shell.arrives(login);
    assert.equal(shell.ran.filter((script) => script.includes('"code":"once"')).length, 1, `${os} ${away}`);
  }
});

test("Android: ended again before the page came back, it can still be opened", async () => {
  const shell = openWindow("android");
  await shell.arrives(page);
  await shell.processEnds();
  await shell.processEnds();
  assert.equal(shell.web()!.source.uri, SERVER);
  await shell.answer("Open again");
  assert.equal(shell.web()!.source.uri, page);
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
  // A tap on a notification opens its page from there.
  shell.navigate("/#inbox");
  await shell.settle();
  assert.equal(shell.web()!.source.uri, `${SERVER}/#inbox`);
});

test("iPhone: a page asked for while the one before is on its way back is not lost", async () => {
  const shell = openWindow("ios");
  await shell.arrives(page);
  await shell.processEnds();
  const before = shell.web()!.key;
  shell.ran.length = 0;
  shell.navigate("/#inbox");
  await shell.settle();
  assert.equal(shell.web()!.source.uri, `${SERVER}/#inbox`);
  assert.notEqual(shell.web()!.key, before, "also where the web view had this address before");
  assert.deepEqual(shell.ran.filter((script) => script.includes("location")), [], "no script into a page that is not there");
  // There again: the page itself goes on.
  await shell.arrives(`${SERVER}/#inbox`);
  await shell.says({ type: "haptic" });
  const there = shell.web()!.key;
  shell.navigate("/#page/2");
  await shell.settle();
  assert.equal(shell.web()!.key, there);
  assert.match(shell.ran.at(-1)!, /location\.assign\("https:\/\/plan\.example\/#page\/2"\)/);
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
    const loads = () => [shell.web()!.source.uri, shell.web()!.key];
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
  const loads = new Set([shell.web()!.key]);
  const loaded = () => loads.add(shell.web()!.key).size - 1;
  await shell.processEnds();
  assert.equal(loaded(), 0);
  device.call = "ringing";
  for (const each of [...device.callsChanged]) each();
  await shell.settle();
  assert.equal(loaded(), 1);
  // The system takes the memory again and again: no page that loads without
  // an end behind the call.
  for (let i = 0; i < 5; i++) {
    await shell.arrives(page);
    await shell.processEnds();
    for (const each of [...device.callsChanged]) each();
    mock.timers.tick(5000);
  }
  await shell.settle();
  assert.equal(loaded(), 1);
  mock.timers.tick(ENDS_WITHIN_MS);
  for (const each of [...device.callsChanged]) each();
  await shell.settle();
  assert.equal(loaded(), 2);
});
