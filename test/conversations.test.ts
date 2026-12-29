// Chat messages and mentions as conversations (flowplan#1468): Android's
// MessagingStyle with a Person, conversation shortcut and bubble
// (modules/flowplan-push Conversations.kt, FlowplanNotificationsService.kt,
// ConversationBubbleActivity.kt), iOS communication notifications
// (plugins/notification-service/Conversation.swift, an incoming
// INSendMessageIntent). Swift and Kotlin are not compiled by these tests:
// they check the wiring, the data contract with the instance
// (lib/push-conversation.ts: data.chat) and the privacy rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { notificationData, parsePlaintext } from "../src/push-relay";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const PUSH = "modules/flowplan-push/android/src/main/java/app/flowplan/push";
const kotlin = read(`${PUSH}/Conversations.kt`);
const service = read(`${PUSH}/FlowplanNotificationsService.kt`);
const bubble = read(`${PUSH}/ConversationBubbleActivity.kt`);
const swift = read("plugins/notification-service/Conversation.swift");
const EXPO = "node_modules/expo-notifications/android/src/main";
const INSTANCE = "https://flowplan.example.org";
const CHAT = "00000000-0000-4000-8000-00000000000a";
const MESSAGE = "00000000-0000-4000-8000-00000000000b";

test("the instance's data.chat reaches the notification's data on both platforms", () => {
  const now = Math.floor(Date.now() / 1000);
  const chat = { id: CHAT, message: MESSAGE, title: null, group: false, sender: "Ed", senderId: "u1", text: "Kommst du morgen?" };
  const plaintext = JSON.stringify({ title: "Flowplan", body: "Ed hat dir eine Nachricht geschrieben", url: `${INSTANCE}/#chat/${CHAT}/${MESSAGE}`, id: "n1", category: "flowplan.comment", data: { kind: "chat", chat }, sentAt: now });
  const message = parsePlaintext(plaintext, INSTANCE, now)!;
  assert.ok(message);
  assert.deepEqual(notificationData(message, INSTANCE).chat, chat);
  // Every field the instance sends is read natively, with the same limits.
  for (const field of ["id", "message", "title", "group", "sender", "senderId", "text"]) {
    assert.ok(kotlin.includes(`"${field}"`), `Kotlin ${field}`);
    assert.ok(swift.includes(`"${field}"`), `Swift ${field}`);
  }
  assert.match(kotlin, /NAME = 80/);
  assert.match(swift, /clean\(rawSender, max: 80\)/);
  // Ids are UUIDs (lib/notification-targets.ts chatMessageOf), checked before use.
  assert.match(kotlin, /UUID\.matches\(id\) \|\| !UUID\.matches\(message\)/);
  assert.match(swift, /isUUID\(id\)/);
});

test("Android: expo-notifications' receiver with the app's presentation, highest priority", () => {
  const manifest = read("modules/flowplan-push/android/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:name="app\.flowplan\.push\.FlowplanNotificationsService"[\s\S]*?<intent-filter android:priority="10">\s*<action android:name="expo\.modules\.notifications\.NOTIFICATION_EVENT" \/>/);
  // Expo's own has -1 and hands every event to the first receiver found.
  assert.match(read(`${EXPO}/AndroidManifest.xml`), /<intent-filter android:priority="-1">\s*<action android:name="expo\.modules\.notifications\.NOTIFICATION_EVENT" \/>/);
  const expoService = read(`${EXPO}/java/expo/modules/notifications/service/NotificationsService.kt`);
  assert.match(expoService, /queryBroadcastReceivers\(searchIntent, 0\)\.firstOrNull\(\)/);
  assert.match(expoService, /protected open fun getPresentationDelegate\(context: Context\): PresentationDelegate/);
  assert.match(read(`${EXPO}/java/expo/modules/notifications/service/delegates/ExpoPresentationDelegate.kt`), /protected open suspend fun createNotification\(notification: Notification, notificationBehavior: NotificationBehaviorRecord\?\): android\.app\.Notification/);
  assert.match(service, /class FlowplanNotificationsService : NotificationsService\(\)/);
  assert.match(service, /override fun getPresentationDelegate\(context: Context\): PresentationDelegate = FlowplanPresentationDelegate\(context\)/);
  assert.match(service, /Conversations\.decorate\(context, notification\.notificationRequest, built\)/);
});

test("Android: MessagingStyle with the sender, a conversation shortcut and a bubble, per profile", () => {
  assert.match(kotlin, /Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.R\) return built/);
  assert.match(kotlin, /Notification\.MessagingStyle\(me\)/);
  assert.match(kotlin, /\.setShortcutId\(shortcutId\)/);
  assert.match(kotlin, /\.setLongLived\(true\)/);
  assert.match(kotlin, /SHORTCUT_CATEGORY_CONVERSATION/);
  assert.match(kotlin, /pushDynamicShortcut\(info\)/);
  assert.doesNotMatch(kotlin, /setDynamicShortcuts/, "the launcher's own shortcuts stay");
  assert.match(kotlin, /setBubbleMetadata/);
  // Profiles stay apart: shortcut, locus and person keys and the link name the profile.
  assert.match(kotlin, /val profile = PushKeys\.profileOf\(context, origin\) \?: return built/);
  assert.match(kotlin, /"chat:\$profile:\$\{chat\.id\}"/);
  assert.match(kotlin, /val senderKey = "\$profile:"/);
  assert.match(kotlin, /&profile=\$profile/);
  // Whatever fails: the notification expo-notifications built.
  assert.match(kotlin, /catch \(e: Exception\) \{\s*Log\.e\("FlowplanPush", "Conversation not shown: \$\{e\.javaClass\.simpleName\}"\)\s*built/);
  assert.match(read(`${PUSH}/PushKeys.kt`), /fun profileOf\(context: Context, origin: String\): String\?/);
  for (const dir of ["values", "values-de", "values-es", "values-fr", "values-hi", "values-pl", "values-b+pt+PT", "values-b+pt+BR", "values-ru", "values-b+zh+Hans", "values-b+zh+Hant"])
    assert.match(read(`modules/flowplan-push/android/src/main/res/${dir}/strings.xml`), /<string name="flowplan_push_me">[^<]+<\/string>/, dir);
});

test("Android: the bubble loads only its instance's pages", () => {
  const manifest = read("modules/flowplan-push/android/src/main/AndroidManifest.xml");
  const activity = /<activity\s+android:name="app\.flowplan\.push\.ConversationBubbleActivity"[^>]*\/>/.exec(manifest)?.[0] ?? "";
  for (const attribute of ['android:exported="false"', 'android:allowEmbedded="true"', 'android:resizeableActivity="true"', 'android:documentLaunchMode="always"'])
    assert.ok(activity.includes(attribute), attribute);
  assert.match(bubble, /PushKeys\.profileOf\(this, origin\) == null/);
  assert.match(bubble, /PushContent\.safePath\(it\)/);
  assert.match(bubble, /if \(ownOrigin\(url, origin\)\) return false/);
  assert.match(bubble, /allowFileAccess = false/);
  assert.match(kotlin, /PendingIntent\.FLAG_MUTABLE/);
  // Desired height in dp (BubbleMetadata.Builder.setDesiredHeight), not pixels.
  assert.match(kotlin, /\.setDesiredHeight\(BUBBLE_HEIGHT_DP\)/);
  // Named as the app, so the page leaves the bars to it: it keeps clear of them and the keyboard.
  assert.match(bubble, /FlowplanMobile\/\$version/);
  assert.match(bubble, /FEATURE_NO_TITLE/);
  assert.match(bubble, /Type\.systemBars\(\) or WindowInsets\.Type\.displayCutout\(\) or WindowInsets\.Type\.ime\(\)/);
});

test("iOS: a communication notification from the decrypted data, per profile", () => {
  const extension = read("plugins/notification-service/NotificationService.swift");
  assert.match(extension, /return FPConversation\.communication\(content, data: message\.data, profile: opened\.key\.profile\)/);
  assert.match(swift, /INSendMessageIntent\(/);
  assert.match(swift, /interaction\.direction = \.incoming/);
  // A group shows its name only with two recipients or more.
  assert.match(swift, /recipients: chat\.group \? \[me, sender\] : nil/);
  // The message's text only together with the sender: a failure keeps the plain sentence.
  assert.match(swift, /if let text = chat\.text \{ spoken\.body = text \}\s*do \{\s*return try spoken\.updating\(from: intent\)\s*\} catch \{[\s\S]*?return content/);
  assert.match(swift, /let conversation = "chat:\\\(profile\):\\\(chat\.id\)"/);
  assert.match(swift, /let senderKey = "\\\(profile\):"/);
  const plugin = require("../plugins/with-notification-service") as { infoPlist: (group: string) => string; COMMUNICATION: string };
  assert.match(plugin.infoPlist("group.app.flowplan.mobile"), /<key>IntentsSupported<\/key>\s*<array>\s*<string>INSendMessageIntent<\/string>/);
  assert.equal(plugin.COMMUNICATION, "com.apple.developer.usernotifications.communication");
  const source = read("plugins/with-notification-service.js");
  assert.match(source, /config\.modResults\[COMMUNICATION\] = true/);
  assert.match(source, /NSUserActivityTypes = \[\.\.\.new Set\(\[\.\.\.\(config\.modResults\.NSUserActivityTypes \|\| \[\]\), SEND_MESSAGE\]\)\]/);
  // The App ID needs the capability; iOS setup adds it and checks the profile.
  const fastfile = read("fastlane/Fastfile");
  assert.match(fastfile, /target: "Flowplan", bundle_id: BUNDLE_ID, name: "Flowplan", capabilities: %w\[[^\]]*USERNOTIFICATIONS_COMMUNICATION/);
  assert.match(fastfile, /Communication Notifications missing/);
});

test("pictures only from the device: initials drawn there, nothing fetched", () => {
  for (const [name, source] of [["Conversations.kt", kotlin], ["Conversation.swift", swift]] as const) {
    assert.doesNotMatch(source, /URLSession|HttpURLConnection|OkHttp|URL\(string|openConnection|Data\(contentsOf/, name);
    assert.match(source, /initials\(/, name);
  }
  assert.doesNotMatch(swift, /%@|%\{public\}/);
});

test("the notifications' buttons: one category after the other", () => {
  // expo-notifications on iOS reads the categories, adds one and writes them back: at the same
  // time only the last one stays, and Reply and Mark as read are gone.
  const actions = read("src/native/notification-actions.ts");
  assert.match(actions, /for \(const category of categoryButtons\(texts\)\) await Notifications\.setNotificationCategoryAsync\(/);
  assert.doesNotMatch(actions, /Promise\.all(Settled)?\(categoryButtons/);
});
