// Push without Google and rings as VoIP pushes (flowplan#955): which push
// service the phone uses, the distributor's endpoint, and the registration
// with the relay (platform "unifiedpush", the iPhone's PushKit token) – with
// a fake network, as in push.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { choosePushService, distributorName, isPackageName, parseEndpointEvent, parsePushServiceSetting } from "../src/unifiedpush";
import {
  encodeBase64Url,
  isDeviceToken,
  isUnifiedPushEndpoint,
  needsRegistration,
  parseRecord,
  registrationBody,
  registrationFields,
  type DevicePush,
  type Http,
  type PushRecord,
  type RegistrationDeps,
} from "../src/push-relay";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const INSTANCE = "https://flowplan.example.com";
const RELAY = "https://push.example.org";
const ENDPOINT = "https://ntfy.sh/upAbCdEf0123456789?up=1";
const now = Date.UTC(2026, 11, 7, 12);

test("the push service: automatic follows Google services, else a distributor; the choices and their hints", () => {
  const ntfy = "io.heckel.ntfy";
  assert.deepEqual(choosePushService({ setting: "auto", googleServices: true, distributors: [ntfy], saved: null }), { use: "fcm" });
  assert.deepEqual(choosePushService({ setting: "auto", googleServices: false, distributors: [ntfy], saved: null }), { use: "unifiedpush", distributor: ntfy });
  assert.deepEqual(choosePushService({ setting: "auto", googleServices: false, distributors: [], saved: null }), { use: "none", hint: "installDistributor" });
  assert.deepEqual(choosePushService({ setting: "fcm", googleServices: false, distributors: [ntfy], saved: null }), { use: "none", hint: "noGoogle" });
  assert.deepEqual(choosePushService({ setting: "unifiedpush", googleServices: true, distributors: [ntfy, "org.unifiedpush.distributor.nextpush"], saved: "org.unifiedpush.distributor.nextpush" }), {
    use: "unifiedpush",
    distributor: "org.unifiedpush.distributor.nextpush",
  });
  assert.deepEqual(choosePushService({ setting: "unifiedpush", googleServices: true, distributors: [ntfy], saved: "gone.app" }), { use: "unifiedpush", distributor: ntfy }, "a distributor uninstalled meanwhile");
  assert.deepEqual(choosePushService({ setting: "unifiedpush", googleServices: true, distributors: ["not a package"], saved: null }), { use: "none", hint: "installDistributor" });
  assert.equal(parsePushServiceSetting("unifiedpush"), "unifiedpush");
  assert.equal(parsePushServiceSetting("apns"), "auto");
  assert.ok(isPackageName("io.heckel.ntfy") && !isPackageName("ntfy") && !isPackageName("io..x"));
  assert.equal(distributorName("io.heckel.ntfy"), "ntfy");
  assert.equal(distributorName("org.example.push"), "org.example.push");
});

test("the distributor's endpoint: only one the relay takes", () => {
  assert.ok(isUnifiedPushEndpoint(ENDPOINT));
  assert.ok(isUnifiedPushEndpoint("http://localhost:8080/up"));
  assert.ok(!isUnifiedPushEndpoint("http://ntfy.example.com/up"));
  assert.ok(!isUnifiedPushEndpoint("https://u:p@ntfy.sh/up"));
  assert.ok(!isUnifiedPushEndpoint("https://ntfy.sh/up#frag"));
  assert.ok(!isUnifiedPushEndpoint(`https://ntfy.sh/${"x".repeat(2100)}`));
  assert.ok(isDeviceToken("unifiedpush", ENDPOINT));
  assert.ok(!isDeviceToken("android", ENDPOINT), "an endpoint is no FCM token");
  assert.deepEqual(parseEndpointEvent({ endpoint: ENDPOINT }, isUnifiedPushEndpoint), { endpoint: ENDPOINT });
  assert.deepEqual(parseEndpointEvent({ endpoint: null, failed: true }, isUnifiedPushEndpoint), { endpoint: null, failed: true });
  assert.equal(parseEndpointEvent({ endpoint: "ftp://x" }, isUnifiedPushEndpoint), null);
});

test("the relay registration: UnifiedPush without environment, the iPhone's VoIP token only when valid", () => {
  assert.deepEqual(registrationBody({ platform: "unifiedpush", token: ENDPOINT, bundleId: "app.flowplan.mobile", instance: INSTANCE }), {
    platform: "unifiedpush",
    token: ENDPOINT,
    bundleId: "app.flowplan.mobile",
    instance: INSTANCE,
  });
  const voip = "cd".repeat(32);
  assert.equal(registrationBody({ platform: "ios", token: "ab".repeat(32), bundleId: "app.flowplan.mobile", instance: INSTANCE, voipToken: voip }).voipToken, voip);
  assert.equal(registrationBody({ platform: "ios", token: "ab".repeat(32), bundleId: "app.flowplan.mobile", instance: INSTANCE, voipToken: "zz" }).voipToken, undefined);
  assert.equal(registrationBody({ platform: "android", token: "a".repeat(40), bundleId: "app.flowplan.mobile", instance: INSTANCE, voipToken: voip }).voipToken, undefined);
});

const record = (fields: Partial<PushRecord> = {}): PushRecord => ({
  v: 1,
  relay: RELAY,
  instance: INSTANCE,
  platform: "android",
  environment: null,
  tokenHash: "a".repeat(64),
  relayToken: "R".repeat(30),
  expiresAt: "2027-06-01T00:00:00.000Z",
  registeredAt: now,
  publicKey: encodeBase64Url(new Uint8Array(32).fill(9)),
  voipHash: null,
  ...fields,
});

test("registered again for another push service or a new PushKit token; older records still read", () => {
  const want = { relay: RELAY, instance: INSTANCE, tokenHash: "a".repeat(64), publicKey: record().publicKey, environment: null };
  assert.ok(!needsRegistration(record(), { ...want, platform: "android" }, now));
  assert.ok(needsRegistration(record(), { ...want, platform: "unifiedpush" }, now), "FCM → UnifiedPush");
  assert.ok(needsRegistration(record({ platform: "ios", voipHash: null }), { ...want, platform: "ios", voipHash: "b".repeat(64) }, now), "a PushKit token came");
  assert.ok(!needsRegistration(record({ platform: "ios", voipHash: "b".repeat(64) }), { ...want, platform: "ios", voipHash: "b".repeat(64) }, now));
  const { voipHash: _gone, ...old } = record({ platform: "ios" });
  const parsed = parseRecord(JSON.stringify(old));
  assert.equal(parsed?.voipHash ?? null, null, "a record from before has none");
  assert.equal(parseRecord(JSON.stringify(record({ platform: "unifiedpush" })))?.platform, "unifiedpush");
});

function fakePhone(device: () => DevicePush | null) {
  const posts: Record<string, unknown>[] = [];
  const records = new Map<string, PushRecord | null>();
  let n = 0;
  const http: Http = async (url, init) => {
    if (url.endsWith("/.well-known/flowplan-push"))
      return { status: 200, ok: true, url, json: async () => ({ version: 1, keys: [{ id: "k1", alg: "Ed25519", publicKey: encodeBase64Url(new Uint8Array(32).fill(7)) }] }) };
    if (init.method === "POST") {
      posts.push(JSON.parse(init.body ?? "{}"));
      return { status: 201, ok: true, url, json: async () => ({ relayToken: `relay${++n}`.padEnd(30, "x"), expiresAt: "2027-06-01T00:00:00Z" }) };
    }
    return { status: 204, ok: true, url, json: async () => null };
  };
  const deps: RegistrationDeps = {
    relay: RELAY,
    bundleId: "app.flowplan.mobile",
    http,
    now: () => now,
    permission: async () => true,
    support: async () => "yes",
    keysAvailable: () => true,
    publicKey: async () => encodeBase64Url(new Uint8Array(32).fill(9)),
    deviceToken: async () => device(),
    environment: () => "production",
    sha256: async (value) => Buffer.from(value).toString("hex").padEnd(64, "0").slice(-64),
    expoToken: async () => null,
    record: (id) => records.get(id) ?? null,
    setRecord: (id, r) => void records.set(id, r),
    live: () => ({}),
    setLive: () => {},
    deleteKey: () => {},
    isActive: () => true,
  };
  return { deps, posts, records };
}

test("UnifiedPush registration: the endpoint goes to the relay; switching back to FCM registers anew", async () => {
  let device: DevicePush = { platform: "unifiedpush", token: ENDPOINT };
  const phone = fakePhone(() => device);
  const fields = await registrationFields({ id: "p1", server: INSTANCE }, { create: true }, phone.deps);
  assert.match(fields.relayToken ?? "", /^relay1/);
  assert.deepEqual(phone.posts[0], { platform: "unifiedpush", token: ENDPOINT, bundleId: "app.flowplan.mobile", instance: INSTANCE });
  assert.equal(phone.records.get("p1")?.platform, "unifiedpush");
  // Again: nothing new.
  await registrationFields({ id: "p1", server: INSTANCE }, { create: true }, phone.deps);
  assert.equal(phone.posts.length, 1);
  device = { platform: "android", token: "f".repeat(40) };
  const fcm = await registrationFields({ id: "p1", server: INSTANCE }, { create: true }, phone.deps);
  assert.match(fcm.relayToken ?? "", /^relay2/);
  assert.equal(phone.posts[1].platform, "android");
});

test("an iPhone registers its PushKit token with the device token, and again when it changes", async () => {
  let device: DevicePush = { platform: "ios", token: "ab".repeat(32), voipToken: "cd".repeat(32) };
  const phone = fakePhone(() => device);
  await registrationFields({ id: "p1", server: INSTANCE }, { create: true }, phone.deps);
  assert.equal(phone.posts[0].voipToken, "cd".repeat(32));
  assert.equal(phone.posts[0].environment, "production");
  assert.match(phone.records.get("p1")?.voipHash ?? "", /^[0-9a-f]{64}$/);
  device = { ...device, voipToken: "ef".repeat(32) };
  await registrationFields({ id: "p1", server: INSTANCE }, { create: true }, phone.deps);
  assert.equal(phone.posts.length, 2);
  assert.equal(phone.posts[1].voipToken, "ef".repeat(32));
});

test("the native parts are wired: PushKit and CallKit, the UnifiedPush service, rings to the call service", () => {
  const calls = read("modules/flowplan-calls/ios/FPCalls.swift");
  assert.match(calls, /PKPushRegistry/);
  assert.match(calls, /desiredPushTypes = \[\.voIP\]/);
  // Apple ends an app that does not report a call for every VoIP push: also one that does not decrypt.
  assert.match(calls, /reportNewIncomingCall\(with: id, update: update\)/);
  assert.match(calls, /FlowplanPushOpen\.ring/);
  assert.match(read("modules/flowplan-calls/expo-module.config.json"), /FlowplanCallsAppDelegate/, "PushKit registers at every launch");
  assert.match(read("modules/flowplan-calls/ios/FlowplanCalls.podspec"), /s\.dependency 'FlowplanPush'/);
  assert.match(read("modules/flowplan-push/ios/PushOpen.swift"), /public enum FlowplanPushOpen/);
  const manifest = read("modules/flowplan-push/android/src/main/AndroidManifest.xml");
  assert.match(manifest, /org\.unifiedpush\.android\.connector\.PUSH_EVENT/);
  assert.match(read("modules/flowplan-push/android/build.gradle"), /org\.unifiedpush\.android:connector/);
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/UnifiedPushService.kt"), /: PushService\(\)/);
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/FlowplanMessagingService.kt"), /PushRings\.handle/, "FCM rings go to the call service");
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/PushRings.kt"), /setPackage\(context\.packageName\)/, "rings only to this app");
  const callsManifest = read("modules/flowplan-calls/android/src/main/AndroidManifest.xml");
  for (const needed of ["MANAGE_OWN_CALLS", "USE_FULL_SCREEN_INTENT", "FOREGROUND_SERVICE_PHONE_CALL", "BIND_TELECOM_CONNECTION_SERVICE", "app.flowplan.calls.RING", 'foregroundServiceType="phoneCall|microphone|camera"'])
    assert.ok(callsManifest.includes(needed), needed);
  assert.match(callsManifest, /CallRingReceiver" android:exported="false"/);
  const module = read("modules/flowplan-calls/android/src/main/java/app/flowplan/calls/FlowplanCallsModule.kt");
  assert.match(module, /ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT/, "Android 14: the full-screen setting");
  assert.match(read("modules/flowplan-calls/android/src/main/java/app/flowplan/calls/CallNotifications.kt"), /canUseFullScreenIntent\(\)/);
});

test("the config plugin: iOS background modes for VoIP and audio, Android picture in picture without the lock screen", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const plugin = require("../plugins/with-calls.js");
  assert.deepEqual(plugin.withBackgroundModes({ UIBackgroundModes: ["remote-notification", "audio"] }).UIBackgroundModes, ["remote-notification", "audio", "voip"]);
  const manifest = { manifest: { application: [{ $: { "android:name": ".MainApplication" }, activity: [{ $: { "android:name": ".MainActivity", "android:configChanges": "keyboard|orientation" }, "intent-filter": [{ action: [{ $: { "android:name": "android.intent.action.MAIN" } }], category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }] }] }] }] } };
  const activity = plugin.withCallActivity(manifest).manifest.application[0].activity[0].$;
  assert.equal(activity["android:supportsPictureInPicture"], "true");
  assert.match(activity["android:configChanges"], /screenSize\|smallestScreenSize\|screenLayout/);
  assert.equal(activity["android:showWhenLocked"], undefined, "over the lock screen only while a call rings");
  const config = read("app.config.ts");
  assert.match(config, /"\.\/plugins\/with-calls"/);
  assert.match(config, /@livekit\/react-native-expo-plugin", \{ android: \{ audioType: "communication", enableScreenShareService: true \} \}/);
});
