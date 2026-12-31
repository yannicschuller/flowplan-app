// What the app adds to the instance's pages (and only to those – the script
// checks the origin, the app checks it again for every message):
//
// - window.FlowplanApp: the page tells the app about changes (widgets, badge,
//   Live Activity), hands it files for the share sheet, asks for a haptic
//   tap or the app settings, lists its keyboard shortcuts and – on an iPad
//   or the inner display of iPhone Duo – opens a page in a new window
//   (openWindow is there only while the window can open one); on iPhone,
//   iPad and Android it opens the document scanner for the page
//   (screens/Scan.tsx; Android without Play services offers a file instead),
//   opens the app's own capture sheet for the page's quick capture
//   (quickCapture, flowplan#1042: the same sheet as the widgets'),
//   opens an address of the instance in the browser (a configuration
//   profile installs only from Safari) and has the app record a voice
//   note (src/voice-bridge.ts; lib/native-app.ts in Flowplan); where the
//   device can (iOS: Vision; Android: ML Kit Digital Ink Recognition) it
//   reads the handwriting of the page's ink (recognizeInk, src/ink-bridge.ts)
//   and answers with the event "flowplan:ink-recognized"; with the on-device
//   AI module (modules/flowplan-ai) window.FlowplanApp.ai – Apple's on-device
//   model on iOS, Gemini Nano on Android – for the page's light AI actions
//   (src/ai-bridge.ts), answering with the
//   event "flowplan:ai"; where the device recognises speech by itself
//   window.FlowplanApp.speech (src/speech-bridge.ts, flowplan#1481: live
//   captions, the page's voice notes and meeting recordings from the page's
//   own microphone), answering with the event "flowplan:speech"; and it opens the app's profiles (openProfiles: switch
//   to or add another instance, or – for a profile never signed in – change
//   its address; the sign-in pages' "Other server?", #69), with the page's
//   path to come back to, and the app's own sheet of the profiles
//   (openProfileSwitcher: "Instanz wechseln …" in Flowplan's workspace menu,
//   a long press on the own account row; profile-picker.ts) – it takes
//   nothing and answers nothing, and carries a token only this top frame's
//   bridge knows; it starts the sign-in with passkeys or SSO
//   (signIn, #109), answering with the event "flowplan:sign-in", and adds a
//   passkey there (addPasskey, passkey.ts), answering with the event
//   "flowplan:passkey"; it takes
//   what the swipe from the left edge does (edgeSwipe, #285: the page's
//   sidebar, or back – the app's back swipe on iOS, the system's gesture on
//   Android; src/back.ts) and whether the swipe from the right edge goes
//   forward in the page now (forwardState, flowplan#647: on Android a strip
//   of the right edge is then kept from the system's back gesture;
//   src/back.ts forwardExclusion); on iOS it takes whether a finger holds a
//   block handle at the left edge (edgeHold, flowplan#1315: the app's back
//   swipe leaves that finger alone meanwhile); and it
//   carries this device's key for the instance (deviceKey, app-device.ts),
//   which the password sign-in sends so it lasts as long as the app's; and
//   it prints the page's print copy with the system's print dialog (print,
//   #424: the web views ignore window.print(); src/print.ts); and it takes
//   the page's calls (calls.join, flowplan#955: the app runs them natively –
//   CallKit, the microphone in the background, picture in picture – with
//   the top frame's token; src/native/calls.ts), and makes the call layer's
//   requests for it where the app cannot (src/calls/page-proxy.ts); and it
//   carries the device's clock (hours24, flowplan#986: true for 24 hours,
//   false for 12, null unknown – Android's "Use 24-hour format", iOS's
//   "24-Hour Time"), which the page's "Time format: Automatic" follows;
//   a change (back in the foreground) comes as the event "flowplan:clock"
//   with the new value (clockScript) – an instance from before ignores both;
//   and it carries the system's text size (textScale, flowplan#1570: 1 to
//   1.5, src/text-scale.ts), which the text of pages follows; a change comes
//   as the event "flowplan:text-scale";
//   and it keeps the secrets of the page's locks behind Face ID, Touch ID
//   or the fingerprint (biometricUnlock, src/biometric-unlock.ts), with a
//   token only this top frame's bridge knows, answering with the event
//   "flowplan:biometric";
//   and, where the build has the mail socket (modules/flowplan-mail), it
//   takes the mail client's "Neue Mails im Hintergrund prüfen" (mailWatch:
//   one account's IMAP sign-in, handed over once and kept on this device
//   only, src/mail-watch.ts), answering with the event "flowplan:mail-watch";
// - on iOS the offline copy: window.FlowplanApp.offline, the caches the
//   page's offline module fills, kept by the app, and the loader that runs
//   the stored page without a connection (src/offline/loader.ts);
// - the colours at the page's top and bottom edge, so status bar and home
//   indicator / navigation bar run into the page's header and footer;
// - Android: the safe areas the web view reports, and whether the page keeps
//   clear of the system bars itself (src/safe-areas.ts; the attribute
//   data-app-safe-areas="page" on <html>) or the app does;
// - where offline use stands on this device (offlineStatus, lib/app-offline-offer.ts
//   in Flowplan): the app offers it once and shows it in its settings
//   (src/offline-offer.ts) – instances without the hook never call it;
// - the person's "Animations" (data-motion on <html>, #260): the app's own
//   screens follow it (src/motion.ts), reported when the workspace is there;
// - no zooming into form fields on iOS (it zooms into text below 16px).
import { offlineScript } from "./offline/loader";
import { proxyScript } from "./calls/page-proxy";
import { postFromApp } from "./bridge-token";
import type { DownloadMessage } from "./downloads";
import { PIECE } from "./voice-bridge";
import { textScaleOf } from "./text-scale";

export type PageMessage =
  // insets: what the web view reports as env(safe-area-inset-*); safeAreas:
  // who keeps the page clear of the system bars as the page has it now
  // (both Android only, src/safe-areas.ts).
  | { type: "edges"; top: string; bottom: string; scrolls: boolean; atTop: boolean; atBottom: boolean; background: string; cover?: boolean; insets?: unknown; safeAreas?: string }
  | { type: "refresh" }
  | { type: "saveFile"; name: string; base64: string; mime: string }
  | { type: "haptic"; kind: string }
  | { type: "openSettings" }
  // The app's profiles from the sign-in pages (#69): the path of the page
  // to come back to (profile-picker.ts profilesRequest checks it).
  | { type: "openProfiles"; path?: string }
  // The app's profile switcher (profile-picker.ts switcherRequest checks
  // the token of the top frame's bridge).
  | { type: "openProfileSwitcher"; token?: unknown }
  | { type: "registered"; status: number; body: unknown }
  // A file link the page fetches for the app (downloads.ts, downloadScript).
  | DownloadMessage
  | { type: "signedOut" }
  // Whether "back" would do something in the page (lib/app-back.ts in
  // Flowplan), and what the page did when asked (null: no answer, an
  // instance from before window.FlowplanNavigation).
  | { type: "backState"; canGoBack: boolean }
  // What the swipe from the left edge does (back.ts parseEdgeSwipeMode).
  | { type: "edgeSwipe"; mode: unknown; android?: unknown }
  // Whether the swipe from the right edge goes forward in the page now
  // (lib/forward-swipe.ts in Flowplan, back.ts forwardExclusion).
  | { type: "forwardState"; canGoForward: boolean }
  // A finger holds something at the left edge the page keeps from the edge
  // swipes (a block handle, flowplan#1315): iOS's back swipe leaves it alone
  // until the page says it let go (back.ts edgeHoldOf, FlowplanNativeModule
  // EdgeSwipeObserver.held).
  | { type: "edgeHold"; held: boolean }
  | { type: "back"; handled: boolean | null }
  // "Scan document" in the page: its page (and record), checked again by
  // the app (capture.ts pageScanRequest).
  | { type: "scanDocument"; pageId: string; rowId?: string }
  // Quick capture in the page (⌘⇧N, the palette, the start page, #capture):
  // the app's own capture sheet instead of the page's dialog (flowplan#1042,
  // screens/Capture.tsx; lib/native-app.ts nativeQuickCapture in Flowplan).
  | { type: "quickCapture" }
  | { type: "openInBrowser"; url: string }
  // "Mit Passkey anmelden" / "Mit SSO anmelden" (#109): the sign-in through
  // the system's sheet, without the detour of a navigation the app has to
  // catch; the answer is the event "flowplan:sign-in" (sign-in.ts).
  | { type: "signIn"; via?: string | null }
  // "Passkey hinzufügen": the one-time link of the instance for the system's
  // sign-in sheet (passkey.ts checks it); the answer is the event
  // "flowplan:passkey".
  | { type: "addPasskey"; url: string }
  | { type: "voiceNote"; id: string; summarize: boolean; serverTranscription: boolean }
  // The page's keyboard shortcuts for the key commands (ipad.ts checks the
  // list), and a page of the instance for a new window (iPad, iPhone Duo).
  | { type: "shortcuts"; list: unknown }
  | { type: "openWindow"; url: string }
  // Handwriting to read (ink-bridge.ts inkRequest checks it again).
  | { type: "recognizeInk"; id: string; width: number; height: number; strokes: unknown }
  // A call of the on-device AI (ai-bridge.ts aiCall checks it).
  | { type: "ai"; op: string; id: string; request?: unknown }
  // Speech recognition on the device (speech-bridge.ts speechCall checks it).
  | { type: "speech"; op: unknown; call?: unknown; id?: unknown; request?: unknown; base64?: unknown; language?: unknown }
  // A call to the offline copy (src/offline/messages.ts checks it), and the
  // stored page that may give way to the live one (returnScript).
  | { type: "offline"; id: number; op: string; cache?: string | null; key?: string; entry?: unknown }
  | { type: "offlineReturn" }
  // The page's files did not load: a copy of an older build (src/offline/stale.ts).
  | { type: "staleCopy"; build?: unknown; clear?: unknown; copy?: unknown }
  // Where offline use stands here (src/offline-offer.ts parseOfflineStatus
  // checks it), and the person's "Animations" (src/motion.ts parseMotion).
  | { type: "offlineStatus"; status: unknown }
  | { type: "motion"; value: unknown }

  // "Print / PDF" (#424): the page's lean print copy as one HTML document,
  // for the system's print dialog (print.ts printRequest checks it).
  | { type: "print"; html: unknown; title?: unknown; paper?: unknown }
  // Calls (flowplan#955): the page hands its call to the app (with the top
  // frame's token), and the call layer's requests through the page answer
  // (page-proxy.ts checks the token again).
  // callToken: the instance's call token for the app (flowplan#955), not the bridge's token.
  | { type: "callJoin"; kind: unknown; id: unknown; token: unknown; callToken?: unknown }
  | { type: "callProxy"; id: unknown; status: unknown; body: unknown; token: unknown }
  | { type: "callStream"; id: unknown; event: unknown; data?: unknown; token: unknown }
  // "Mit Face ID entsperren" (biometric-unlock.ts checks it): the page's
  // call of window.FlowplanApp.biometricUnlock with the top frame's token.
  | { type: "biometric"; id: unknown; op: unknown; slot?: unknown; secret?: unknown; token: unknown }
  // The mail client's background check (src/mail-watch.ts parseMailWatchCall
  // checks it; Shell.tsx takes it only from the live page).
  | { type: "mailWatch"; id?: unknown; op?: unknown; account?: unknown; accountId?: unknown; quiet?: unknown };

export function parsePageMessage(data: string): PageMessage | null {
  try {
    const message = JSON.parse(data) as PageMessage;
    if (!message || typeof message !== "object" || typeof message.type !== "string") return null;
    // Without an id there is no one to answer (ink-bridge.ts checks the rest).
    if ((message.type === "recognizeInk" || message.type === "ai") && typeof (message as { id?: unknown }).id !== "string") return null;
    return message;
  } catch {
    return null;
  }
}

export function bridgeScript(options: {
  server: string;
  platform: "ios" | "android";
  version: string;
  scanner?: boolean;
  windows?: boolean;
  inkRecognition?: boolean;
  // The on-device model (modules/flowplan-ai: Apple's on iOS, Gemini Nano on
  // Android; availability() says whether it runs on this device).
  ai?: boolean;
  // Speech recognition on the device (src/speech-bridge.ts): the module
  // can recognise the page's sound on this device at all.
  speech?: boolean;
  // iOS: the app keeps the offline copy (src/offline/loader.ts).
  offline?: boolean;
  // This device's key for the instance (app-device.ts): the sign-in form
  // sends it with the password, so the sign-in lasts as long as the app's.
  deviceKey?: { id: string; secret: string } | null;
  // The profile switcher's token (profile-picker.ts switcherRequest): made
  // once per window, known only to this frame's bridge.
  switcherToken?: string;
  // Calls in the app (flowplan#955): the token of calls.join and the page
  // proxy; none in builds without the native call module.
  callToken?: string;
  // The device's clock (flowplan#986): true 24 hours, false 12, null unknown.
  hours24?: boolean | null;
  // The system's text size (flowplan#1570, text-scale.ts): 1 to 1.5.
  textScale?: number;
  // Unlocking with Face ID, Touch ID or the fingerprint (biometric-unlock.ts):
  // the token of window.FlowplanApp.biometricUnlock, made once per window;
  // none where the device has no biometrics.
  biometricToken?: string;
  // The mail socket is in this build (modules/flowplan-mail).
  mailWatch?: boolean;
}) {
  return `(() => {
  // The document's own origin as well: one the instance serves with a
  // sandbox policy (an uploaded file's preview) keeps the instance's address
  // but has the opaque origin "null", and gets no bridge.
  if (window.top !== window || location.origin !== ${JSON.stringify(options.server)} || window.origin !== ${JSON.stringify(options.server)} || window.FlowplanApp) return;${options.switcherToken ? `\n  const switcherToken = ${JSON.stringify(String(options.switcherToken))};` : ""}
  // Every message carries the window's token (switcherToken), which only
  // this top frame's bridge knows: the app takes no message without it
  // (fromBridge), also not from a frame inside the page.
  const post = (message) => {${options.switcherToken ? `\n    if (!("token" in message)) message.token = switcherToken;` : ""}
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  };
  // The device's clock (flowplan#986); clockScript brings a change.
  let hours24 = ${typeof options.hours24 === "boolean" ? String(options.hours24) : "null"};
  try {
    addEventListener("flowplan:clock", (event) => { hours24 = typeof event.detail === "boolean" ? event.detail : null; }, true);
  } catch (e) {}
  // The system's text size (flowplan#1570); textScaleScript brings a change.
  let textScale = ${textScaleOf(options.textScale)};
  try {
    addEventListener("flowplan:text-scale", (event) => { if (typeof event.detail === "number") textScale = event.detail; }, true);
  } catch (e) {}${
    options.callToken
      ? `\n  const callToken = ${JSON.stringify(String(options.callToken))};\n  ${proxyScript(options.callToken)}`
      : ""
  }${options.biometricToken ? biometricScriptPart(options.biometricToken) : ""}${options.speech ? speechScriptPart : ""}${options.offline ? offlineScript(options.switcherToken) : ""}${
    options.windows
      ? `
  // Whether this window can open another one now (windowsScript: the app
  // tells after loading and after every resize – iPhone Duo can on the inner
  // display only). The page asks for FlowplanApp.openWindow when it shows
  // its menu, and finds it only then.
  let windowsOpen = false;
  addEventListener("flowplan:windows", (event) => { windowsOpen = event.detail === true; });
  const openWindow = (url) => post({ type: "openWindow", url: String(url) });`
      : ""
  }${
    options.inkRecognition
      ? `
  // Handwriting to read: { id, width, height, strokes: [{ points: [[x, y]] }] }
  // in points, origin top left. Only finite points, at most 5000 strokes and
  // 200000 points, two decimals; the answer is the event
  // "flowplan:ink-recognized" with { id, text, lines } (or error).
  const recognizeInk = (request) => {
    const source = request && Array.isArray(request.strokes) ? request.strokes : [];
    const strokes = [];
    let count = 0;
    for (const stroke of source) {
      if (strokes.length >= 5000 || count >= 200000) break;
      const points = [];
      for (const point of (stroke && Array.isArray(stroke.points) ? stroke.points : [])) {
        if (count >= 200000) break;
        const x = point && point[0], y = point && point[1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
        count++;
      }
      if (points.length) strokes.push({ points });
    }
    post({ type: "recognizeInk", id: String((request && request.id) || "").slice(0, 200), width: request ? Number(request.width ?? NaN) : NaN, height: request ? Number(request.height ?? NaN) : NaN, strokes });
  };`
      : ""
  }${
    options.ai
      ? `
  // On-device AI (src/ai-bridge.ts): the contract of lib/ai/device.ts in
  // Flowplan, the same as window.FlowplanDesktop.ai. Calls wait for the
  // event "flowplan:ai" { id, kind: "done" | "chunk" | "error", … }; one
  // call per id at a time.
  const aiPending = new Map();
  let aiCount = 0;
  const aiError = (code, message) => Object.assign(new Error(String(message || code)), { code: String(code) });
  addEventListener("flowplan:ai", (event) => {
    const detail = event.detail || {};
    const entry = aiPending.get(detail.id);
    if (!entry) return;
    if (detail.kind === "chunk") {
      if (entry.onChunk && typeof detail.text === "string") try { entry.onChunk(detail.text); } catch (e) {}
      return;
    }
    aiPending.delete(detail.id);
    if (detail.kind === "error") entry.reject(aiError(detail.code || "error", detail.message));
    else entry.resolve(detail.result);
  });
  const aiCall = (op, id, request, onChunk) => new Promise((resolve, reject) => {
    if (!id || aiPending.has(id)) return reject(aiError(id ? "busy" : "error", id ? "busy" : "id"));
    aiPending.set(id, { resolve, reject, onChunk: typeof onChunk === "function" ? onChunk : null });
    post({ type: "ai", op, id, request });
  });
  const aiId = (request) => String((request && request.id) || "").slice(0, 100);
  const ai = Object.freeze({
    version: 1,
    availability: () => aiCall("availability", "#a" + ++aiCount, undefined),
    generate: (request) => aiCall("generate", aiId(request), request),
    stream: (request, onChunk) => aiCall("stream", aiId(request), request && { ...request, schema: undefined }, onChunk),
    cancel: (id) => post({ type: "ai", op: "cancel", id: String(id || "").slice(0, 100) }),
  });`
      : ""
  }
${
    options.mailWatch
      ? `
  // The mail client's background check (src/mail-watch.ts): each call waits
  // for the event "flowplan:mail-watch" { id, ok, … } (a minute at most).
  const mailPending = new Map();
  let mailCount = 0;
  addEventListener("flowplan:mail-watch", (event) => {
    const detail = event.detail || {};
    const done = mailPending.get(detail.id);
    if (!done) return;
    mailPending.delete(detail.id);
    done(detail);
  });
  const mailCall = (op, extra) => new Promise((resolve) => {
    const id = "m" + ++mailCount;
    mailPending.set(id, resolve);
    setTimeout(() => { if (mailPending.delete(id)) resolve({ id, ok: false, error: "timeout" }); }, 60000);
    post(Object.assign({ type: "mailWatch", id, op }, extra));
  });
  const mailCopy = (value) => { try { return JSON.parse(JSON.stringify(value)); } catch (e) { return null; } };
  const mailWatch = Object.freeze({
    version: 1,
    status: () => mailCall("status", {}),
    watch: (account) => mailCall("watch", { account: account && typeof account === "object" ? mailCopy(account) : null }),
    unwatch: (accountId) => mailCall("unwatch", { accountId: String(accountId || "") }),
    unwatchAll: () => mailCall("unwatchAll", {}),
    quiet: (quiet) => mailCall("quiet", { quiet: quiet && typeof quiet === "object" ? mailCopy(quiet) : null }),
  });`
      : ""
  }
  window.FlowplanApp = Object.freeze({
    platform: ${JSON.stringify(options.platform)},
    version: ${JSON.stringify(options.version)},
    refresh: () => post({ type: "refresh" }),
    saveFile: (name, base64, mime) => post({ type: "saveFile", name: String(name), base64: String(base64), mime: String(mime || "") }),
    haptic: (kind) => post({ type: "haptic", kind: String(kind || "light") }),
    openSettings: () => post({ type: "openSettings" }),
    openProfiles: () => post({ type: "openProfiles", path: String(location.pathname || "") + String(location.search || "") + String(location.hash || "") }),${
      options.switcherToken ? `\n    openProfileSwitcher: () => { post({ type: "openProfileSwitcher", token: switcherToken }); },` : ""
    }
    backState: (canGoBack) => post({ type: "backState", canGoBack: canGoBack === true }),
    edgeSwipe: (mode, options) => post({ type: "edgeSwipe", mode: mode === "drawer" ? "drawer" : "back", android: !!(options && options.android === true) }),
    forwardState: (canGoForward) => post({ type: "forwardState", canGoForward: canGoForward === true }),${
      options.platform === "ios" ? `\n    edgeHold: (held) => post({ type: "edgeHold", held: held === true }),` : ""
    }
    get hours24() { return hours24; },
    get textScale() { return textScale; },${
      options.callToken
        ? `\n    calls: Object.freeze({ join: (context) => { if (!context || typeof context.kind !== "string" || typeof context.id !== "string") return false; post({ type: "callJoin", kind: context.kind, id: context.id, token: callToken, callToken: typeof context.token === "string" ? context.token.slice(0, 100) : undefined }); return true; } }),`
        : ""
    }${
      options.scanner
        ? `
    scanDocument: (target) => post({ type: "scanDocument", pageId: String((target && target.pageId) || ""), rowId: target && target.rowId ? String(target.rowId) : undefined }),`
        : ""
    }${options.inkRecognition ? `\n    recognizeInk,` : ""}${options.ai ? `\n    ai,` : ""}${options.speech ? `\n    speech,` : ""}${options.biometricToken ? `\n    biometricUnlock,` : ""}${options.mailWatch ? `\n    mailWatch,` : ""}
    quickCapture: () => post({ type: "quickCapture" }),
    openInBrowser: (url) => post({ type: "openInBrowser", url: String(url) }),
    signIn: (via) => post({ type: "signIn", via: via === "sso" ? "sso" : null }),
    addPasskey: (url) => post({ type: "addPasskey", url: String(url) }),
    recordVoiceNote: (request) => post({ type: "voiceNote", id: String(request && request.id), summarize: !!(request && request.summarize), serverTranscription: !!(request && request.serverTranscription) }),
    shortcuts: (list) => post({ type: "shortcuts", list: Array.isArray(list) ? list.slice(0, 40) : [] }),
    offlineStatus: (status) => post({ type: "offlineStatus", status: status && typeof status === "object" ? status : null }),
    print: (request) => post({ type: "print", html: request && typeof request.html === "string" ? request.html : "", title: request && typeof request.title === "string" ? request.title : "", paper: request && (request.paper === "a4" || request.paper === "letter") ? request.paper : null }),${
      options.deviceKey ? `\n    deviceKey: Object.freeze(${JSON.stringify({ id: String(options.deviceKey.id), secret: String(options.deviceKey.secret) })}),` : ""
    }${options.offline ? `\n    offline,` : ""}${
      options.windows ? `\n    get openWindow() { return windowsOpen ? openWindow : undefined; },` : ""
    }
  });
  // Vibrations of the page become haptic taps.
  try {
    navigator.vibrate = () => { post({ type: "haptic", kind: "light" }); return true; };
  } catch (e) {}
  ${
    options.platform === "ios"
      ? `const style = document.createElement("style");
  style.textContent = "input:not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea{font-size:max(16px,1em)!important}";
  const addStyle = () => (document.head || document.documentElement).append(style);
  document.documentElement ? addStyle() : addEventListener("DOMContentLoaded", addStyle);`
      : ""
  }
  const opaque = (color) => color && color !== "transparent" && !color.replace(/ /g, "").endsWith(",0)") ? color : "";
  const background = (el) => {
    for (; el && el.nodeType === 1; el = el.parentElement) {
      const color = opaque(getComputedStyle(el).backgroundColor);
      if (color) return color;
    }
    return "";
  };
  // The colour most of a row of points has (icons and text do not count).
  const row = (y) => {
    const counts = new Map();
    for (const share of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
      const color = background(document.elementFromPoint(innerWidth * share, y));
      if (color) counts.set(color, (counts.get(color) || 0) + 1);
    }
    let best = "", most = 0;
    for (const [color, count] of counts) if (count > most) { best = color; most = count; }
    return best;
  };
${options.platform === "android" ? androidSafeAreas : ""}
  // The person's "Animations" (#260): data-motion on <html> (none for
  // "normal"), the workspace's root carries it from the first paint. Only
  // where the workspace is (.app-shell) – the sign-in page knows no person.
  // Looked at with every report: a change of the attribute is one, and the
  // first touch or scroll after the workspace rendered.
  let lastMotion = "";
  const reportMotion = () => {
    try {
      const shell = document.querySelector(".app-shell");
      if (!shell) return;
      const value = (document.documentElement && document.documentElement.getAttribute("data-motion")) || shell.getAttribute("data-motion") || "normal";
      const motion = value === "reduced" || value === "off" ? value : "normal";
      if (motion === lastMotion) return;
      lastMotion = motion;
      post({ type: "motion", value: motion });
    } catch (e) {}
  };
  // Reported once per animation frame at most, and only when something
  // changed. What lies at the edges is the expensive part (elementFromPoint
  // ×14, the styles of every parent): while something scrolls it is looked at
  // every LOOK_MS at most, when the page reaches or leaves an end, and once
  // when it has come to rest.
  const LOOK_MS = 150;
  let frame = 0, last = "", edges = null, lookedAt = 0, rest = 0, look = true;${options.platform === "android" ? "\n  let insets = null, measure = true;" : ""}
  const report = () => {${options.platform === "android" ? "\n    showSafeAreas();" : ""}
    reportMotion();
    const page = document.scrollingElement || document.documentElement;
    const scrolls = page.scrollHeight > innerHeight + 2;
    const atTop = page.scrollTop <= 1;
    const atBottom = page.scrollTop + innerHeight >= page.scrollHeight - 2;
    if (look || Date.now() - lookedAt >= LOOK_MS || scrolls !== edges.scrolls || atTop !== edges.atTop || atBottom !== edges.atBottom) {
      const base = opaque(getComputedStyle(document.body || page).backgroundColor) || opaque(getComputedStyle(page).backgroundColor);
      edges = {
        top: row(1) || base,
        bottom: row(innerHeight - 2) || base,
        scrolls,
        atTop,
        atBottom,
        background: base,
        // The page keeps clear of the system bars itself (viewport-fit=cover):
        // the app shows it full screen.
        cover: /viewport-fit\s*=\s*cover/.test(document.querySelector('meta[name="viewport"]')?.content || ""),
      };
      lookedAt = Date.now();
      look = false;
    }${
      options.platform === "android" ? `
    if (measure || !insets) insets = safeInsets();
    measure = false;` : ""
    }
    const data = { type: "edges", ...edges${options.platform === "android" ? ", insets, safeAreas" : ""} };
    const message = JSON.stringify(data);
    if (message === last) return;
    last = message;
    post(data);
  };
  const changed = (event) => {
    const type = event && event.type;
    if (type === "scroll") {
      clearTimeout(rest);
      rest = setTimeout(changed, LOOK_MS);
      // A pane inside the page: the page itself stays where it is.
      if (event.target !== document && !look && Date.now() - lookedAt < LOOK_MS) return;
    } else {
      look = true;${options.platform === "android" ? `
      // The probe makes the page compute its styles again: not with every key.
      if (type !== "keyup") measure = true;` : ""}
    }
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; report(); });
  };
  for (const type of ["scroll", "resize", "hashchange", "popstate", "transitionend", "animationend", "click", "touchend", "keyup", "load", "pageshow"])
    addEventListener(type, changed, { capture: true, passive: true });
  const watch = () => {
    new MutationObserver(changed).observe(document.documentElement, { attributes: true });
    if (document.body) new MutationObserver(changed).observe(document.body, { attributes: true, childList: true });
  };
  document.body ? watch() : addEventListener("DOMContentLoaded", watch);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed);
  changed();
})();
true;`;
}

// window.FlowplanApp.biometricUnlock (biometric-unlock.ts): every call
// waits for the event "flowplan:biometric" { id, ok, result | code }; a
// failure rejects with an Error whose code is "cancelled", "unavailable",
// "missing", "busy", "refused" or "failed".
function biometricScriptPart(token: string) {
  return `
  const biometricToken = ${JSON.stringify(String(token))};
  const biometricPending = new Map();
  let biometricCount = 0;
  addEventListener("flowplan:biometric", (event) => {
    const detail = event.detail || {};
    const entry = biometricPending.get(detail.id);
    if (!entry) return;
    biometricPending.delete(detail.id);
    if (detail.ok === true) entry.resolve(detail.result);
    else entry.reject(Object.assign(new Error(String(detail.code || "failed")), { code: String(detail.code || "failed") }));
  }, true);
  const biometricCall = (op, slot, secret) => new Promise((resolve, reject) => {
    const id = "b" + ++biometricCount;
    biometricPending.set(id, { resolve, reject });
    post({ type: "biometric", id, op, slot: slot === undefined ? undefined : String(slot), secret: secret === undefined ? undefined : String(secret), token: biometricToken });
  });
  const biometricUnlock = Object.freeze({
    version: 1,
    status: () => biometricCall("status"),
    save: (slot, secret) => biometricCall("save", slot, secret).then(() => undefined),
    read: (slot) => biometricCall("read", slot).then((result) => result && result.secret),
    remove: (slot) => biometricCall("remove", slot).then(() => undefined),
  });`;
}

// window.FlowplanApp.speech (src/speech-bridge.ts; docs/specs/device-captions.md
// in Flowplan, version 1). availability, start, stop and download wait for
// the event "flowplan:speech" { call, ok, result | code }; a recognition's
// events come as { id, event }, "ask again" as { change: true }. A failure
// rejects with an Error whose code is the contract's. cancel() is at once:
// no event of the id reaches the page afterwards, and a start still waiting
// (a permission being asked) rejects.
const speechScriptPart = `
  const speechCalls = new Map();
  const speechListeners = new Map();
  const speechStarts = new Map();
  let speechCount = 0;
  let speechChange = null;
  const speechError = (code) => Object.assign(new Error(String(code)), { code: String(code) });
  const speechIdOf = (value) => (typeof value === "string" ? value.slice(0, 64) : "");
  addEventListener("flowplan:speech", (event) => {
    const detail = event.detail || {};
    if (detail.change === true) {
      if (speechChange) try { speechChange(); } catch (e) {}
      return;
    }
    if (typeof detail.call === "string") {
      const entry = speechCalls.get(detail.call);
      if (!entry) return;
      speechCalls.delete(detail.call);
      if (detail.ok === true) entry.resolve(detail.result);
      else entry.reject(speechError(detail.code || "error"));
      return;
    }
    const listener = typeof detail.id === "string" ? speechListeners.get(detail.id) : null;
    if (!listener || !detail.event || typeof detail.event !== "object") return;
    if (detail.event.type === "error") speechListeners.delete(detail.id);
    try { listener(detail.event); } catch (e) {}
  }, true);
  const speechAsk = (op, fields) => new Promise((resolve, reject) => {
    const call = "s" + ++speechCount;
    speechCalls.set(call, { resolve, reject });
    post(Object.assign({ type: "speech", op, call }, fields));
  });
  const speech = Object.freeze({
    version: 1,
    availability: () => speechAsk("availability", {}),
    start: (request, onEvent) => {
      const id = speechIdOf(request && request.id);
      if (!id || typeof onEvent !== "function" || speechListeners.has(id)) return Promise.reject(speechError("error"));
      speechListeners.set(id, onEvent);
      const call = "s" + ++speechCount;
      speechStarts.set(id, call);
      return new Promise((resolve, reject) => {
        speechCalls.set(call, {
          resolve: () => { speechStarts.delete(id); resolve(); },
          reject: (error) => { speechStarts.delete(id); speechListeners.delete(id); reject(error); },
        });
        post({ type: "speech", op: "start", call, request: { id, purpose: String(request.purpose), language: String(request.language || "").slice(0, 40), sampleRate: Number(request.sampleRate) } });
      });
    },
    stop: (id) => speechAsk("stop", { id: speechIdOf(id) }).then(() => { speechListeners.delete(id); }),
    cancel: (id) => {
      id = speechIdOf(id);
      speechListeners.delete(id);
      const call = speechStarts.get(id);
      const entry = call && speechCalls.get(call);
      if (entry) {
        speechCalls.delete(call);
        entry.reject(speechError("error"));
      }
      post({ type: "speech", op: "cancel", id });
    },
    audio: (id, base64) => post({ type: "speech", op: "audio", id: speechIdOf(id), base64: typeof base64 === "string" ? base64 : "" }),
    download: (language) => speechAsk("download", { language: String(language || "").slice(0, 40) }),
    onChange: (callback) => { speechChange = typeof callback === "function" ? callback : null; },
  });`;

// Android: who keeps the page clear of the system bars (src/safe-areas.ts).
// The page's own insets count only with data-app-safe-areas="page" on <html>
// (app/globals.css in Flowplan; an older instance ignores the attribute). The
// app's last word holds for the next pages of this web view as well, so they
// start the way the app shows them. The probe hangs at <html>, not in <body>,
// whose children are watched for changes (measuring would report again).
const androidSafeAreas = `
  const SAFE_AREAS = "flowplan-app-safe-areas";
  let safeAreas = "app";
  try { if (sessionStorage.getItem(SAFE_AREAS) === "page") safeAreas = "page"; } catch (e) {}
  // Again with every report: before the page's content the document may not
  // have its <html> yet, and the app says nothing new when its decision
  // stays the same.
  const showSafeAreas = () => {
    try {
      const root = document.documentElement;
      if (!root || root.hasAttribute("data-app-safe-areas") === (safeAreas === "page")) return;
      if (safeAreas === "page") root.setAttribute("data-app-safe-areas", "page");
      else root.removeAttribute("data-app-safe-areas");
    } catch (e) {}
  };
  showSafeAreas();
  addEventListener("flowplan:safe-areas", (event) => {
    safeAreas = event.detail === "page" ? "page" : "app";
    try { sessionStorage.setItem(SAFE_AREAS, safeAreas); } catch (e) {}
    showSafeAreas();
  });
  // Not before the page's viewport (viewport-fit=cover) is known.
  const safeInsets = () => {
    const root = document.documentElement;
    if (!root || document.readyState === "loading") return null;
    try {
      const probe = document.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
      root.appendChild(probe);
      const style = getComputedStyle(probe);
      const px = (value) => Math.round(parseFloat(value) || 0);
      const insets = { top: px(style.paddingTop), right: px(style.paddingRight), bottom: px(style.paddingBottom), left: px(style.paddingLeft) };
      probe.remove();
      return insets;
    } catch (e) {
      return null;
    }
  };`;

// Who keeps the page clear of the system bars from now on (Android).
export function safeAreasScript(mode: "app" | "page") {
  return `window.dispatchEvent(new CustomEvent("flowplan:safe-areas", { detail: ${JSON.stringify(mode === "page" ? "page" : "app")} })); true;`;
}

// Registers this installation for the page's session (lib/mobile-devices.ts
// in Flowplan); the answer comes back as a "registered" message. Instances
// without the endpoint answer 404 – the app then simply has no widgets data.
export function registerScript(body: Record<string, unknown>, token?: string) {
  return `(async () => {
  try {
    const response = await fetch("/api/mobile/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(${JSON.stringify(body)}),
    });
    const answer = await response.json().catch(() => null);
    ${postFromApp(`{ type: "registered", status: response.status, body: answer }`, token)};
  } catch (e) {
    ${postFromApp(`{ type: "registered", status: 0, body: null }`, token)};
  }
})();
true;`;
}

// Whether the window can open another one now (bridgeScript's openWindow).
export function windowsScript(available: boolean) {
  return `window.dispatchEvent(new CustomEvent("flowplan:windows", { detail: ${available === true} })); true;`;
}

// The device's clock changed (flowplan#986: back in the foreground): the
// bridge takes the new value first (its listener captures), then the page
// shows its times again. Instances without the setting ignore the event.
export function clockScript(hours24: boolean | null) {
  return `window.dispatchEvent(new CustomEvent("flowplan:clock", { detail: ${typeof hours24 === "boolean" ? String(hours24) : "null"} })); true;`;
}

// Apple Pencil double-tap or squeeze (iPad) for the whiteboard and the image
// markup (lib/stylus.ts in Flowplan).
export function pencilScript(action: { gesture: string; preferred: string }) {
  const detail = { gesture: action.gesture === "squeeze" ? "squeeze" : "tap", preferred: String(action.preferred) };
  return `window.dispatchEvent(new CustomEvent("flowplan:pencil", { detail: ${JSON.stringify(detail)} })); true;`;
}

// Signs the web view out of the instance (Settings → forget the server).
export function signOutScript(token?: string) {
  return `fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })
  .catch(() => {})
  .then(() => ${postFromApp(`{ type: "signedOut" }`, token)});
true;`;
}

export function unregisterScript(installationId: string) {
  return `fetch("/api/mobile/unregister", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(${JSON.stringify({ installationId })}) }).catch(() => {}); true;`;
}

// A download the web view cannot do itself: the page fetches it with its
// cookies and hands it to the app in pieces, each once the app has written
// the last one (the event "flowplan:download", downloads.ts), at least one a
// second as far as something has come.
export function downloadScript(url: string, token: string | undefined, id: string) {
  return `(async () => {
  const id = ${JSON.stringify(id)}, url = ${JSON.stringify(url)}, piece = ${(PIECE / 4) * 3};
  let name = "download", go = null;
  const post = (message) => ${postFromApp(`{ type: "download", id, ...message }`, token)};
  const stop = new AbortController();
  const heard = (event) => {
    const detail = event.detail || {};
    if (detail.id !== id) return;
    if (detail.ask === "ping") post({ step: "alive" });
    else if (detail.ask === "stop") { stop.abort(); if (go) go(); }
    else if (go) go();
  };
  addEventListener("flowplan:download", heard);
  const hand = async (message) => {
    if (stop.signal.aborted) throw new Error("stopped");
    const written = new Promise((resolve) => { go = resolve; });
    post(message);
    await written;
    if (stop.signal.aborted) throw new Error("stopped");
  };
  const base64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const handAll = async (blob) => {
    for (let at = 0; at < blob.size; at += piece) {
      const part = blob.slice(at, at + piece);
      await hand({ step: "piece", base64: await base64(part), bytes: part.size });
    }
  };
  try {
    try { name = decodeURIComponent(url.split("?")[0].split("/").pop()) || name; } catch (e) {}
    const response = await fetch(url, { credentials: "same-origin", signal: stop.signal });
    if (!response.ok) throw new Error(String(response.status));
    const header = (key) => response.headers.get(key) || "";
    const match = /filename\\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header("content-disposition"));
    if (match) try { name = decodeURIComponent(match[1] || match[2]); } catch (e) { name = match[1] || match[2]; }
    // Compressed on the way: the length says nothing about the file.
    const total = header("content-encoding") ? 0 : Number(header("content-length")) || 0;
    await hand({ step: "begin", name, mime: header("content-type").split(";")[0].trim(), total });
    if (response.body) {
      const reader = response.body.getReader();
      let parts = [], size = 0, last = Date.now();
      for (let done = false; !done; ) {
        const next = await reader.read();
        done = next.done;
        if (next.value) { parts.push(next.value); size += next.value.byteLength; }
        if (!done && size < piece && Date.now() - last < 1000) continue;
        const blob = new Blob(parts);
        parts = []; size = 0;
        await handAll(blob);
        last = Date.now();
      }
    } else await handAll(await response.blob());
    post({ step: "end" });
  } catch (e) {
    stop.abort();
    ${postFromApp(`{ type: "downloadFailed", id }`, token)};
  } finally {
    removeEventListener("flowplan:download", heard);
  }
})();
true;`;
}

// "Back" (iOS edge swipe, Android's back): the page goes one step back the
// way its interface is built and says whether it did (lib/app-back.ts in
// Flowplan). Instances without it answer null; the app then uses the web
// view's history.
export function backScript(token?: string) {
  return `(() => {
  const nav = window.FlowplanNavigation;
  let handled = null;
  if (nav && typeof nav.back === "function") {
    try { handled = nav.back() === true; } catch (e) { handled = false; }
  }
  try { ${postFromApp(`{ type: "back", handled }`, token)}; } catch (e) {}
})();
true;`;
}

// The predictive back gesture's progress for the page (Android; src/back.ts
// parseBackProgress has checked it). Instances without backProgress ignore it.
export function backProgressScript(event: { phase: string; progress: number; edge: string }) {
  return `(() => {
  const nav = window.FlowplanNavigation;
  if (nav && typeof nav.backProgress === "function") {
    try { nav.backProgress(${JSON.stringify(event.phase)}, ${Number(event.progress) || 0}, ${JSON.stringify(event.edge === "right" ? "right" : "left")}); } catch (e) {}
  }
})();
true;`;
}
