// The window's token (Shell's switcherToken, made once per window): the
// bridge of the top frame puts it on every message it posts (bridge-script.ts
// post), and so do the app's own scripts, which run in the top frame too
// (postFromApp). A frame inside the page – an embed, a plugin, the viewer's
// preview with its scripts – can reach window.ReactNativeWebView (Android)
// or the message handler (iOS) as well, and both report the top document's
// address, but it never knows the token: the app takes no message without it.

// The script that posts `message` (a JavaScript object expression) with the
// window's token.
export function postFromApp(message: string, token?: string): string {
  return `window.ReactNativeWebView.postMessage(JSON.stringify(Object.assign(${message}, ${JSON.stringify(token ? { token: String(token) } : {})})))`;
}

// Whether a message of the page came from the top frame's bridge or the
// app's own scripts. The call layer's messages carry their own token (the
// call token, checked where they are handled: page-proxy.ts, Shell's
// callJoin), and so does the biometric unlock (its own per-window token,
// checked by biometric-unlock.ts biometricAllowed); staleCopy comes from the instance's own check
// (lib/stale-copy.ts in Flowplan), which posts without the bridge, and asks
// for no more than a reload.
const OWN_TOKEN = new Set(["callProxy", "callStream", "callJoin", "biometric"]);
export function fromBridge(message: { type: string; token?: unknown }, token: string): boolean {
  if (OWN_TOKEN.has(message.type) || message.type === "staleCopy") return true;
  return token.length >= 16 && message.token === token;
}
