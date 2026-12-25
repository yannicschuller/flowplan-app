import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ErrorBoundary, errorMessage } from "../src/error-boundary";
import { strings } from "../src/i18n";

// flowplan#1241: a render error in the settings sheet closed the whole app.
// An error boundary around the sheet's content and around the app shows the
// error instead.
const root = join(import.meta.dirname, "..");

test("errorMessage: whatever was thrown, as one readable text", () => {
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(errorMessage(new TypeError("undefined is not a function")), "TypeError: undefined is not a function");
  assert.equal(errorMessage("plain"), "plain");
  assert.equal(errorMessage({ code: 7 }), '{"code":7}');
  assert.equal(errorMessage(undefined), "undefined");
  assert.equal(errorMessage(new Error("")), "Error");
  assert.equal(errorMessage(""), "Unknown error");
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(errorMessage(circular), "[object Object]");
  const long = errorMessage("x".repeat(5000));
  assert.equal(long.length, 2001);
  assert.ok(long.endsWith("…"));
});

test("ErrorBoundary: shows the fallback after an error, the children again after reset", () => {
  assert.deepEqual(ErrorBoundary.getDerivedStateFromError(new RangeError("bad")), { message: "RangeError: bad" });
  const children = "children";
  const seen: string[] = [];
  const boundary = new ErrorBoundary({ name: "test", children, fallback: (message) => (seen.push(message), "fallback") });
  assert.equal(boundary.render(), children);
  boundary.state = ErrorBoundary.getDerivedStateFromError(new Error("broken"));
  assert.equal(boundary.render(), "fallback");
  assert.deepEqual(seen, ["broken"]);
  // reset goes through setState; React is not mounted here.
  let next: unknown;
  boundary.setState = (update) => {
    next = update;
  };
  boundary.reset();
  assert.deepEqual(next, { message: null });
});

test("componentDidCatch only logs (no network)", (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const boundary = new ErrorBoundary({ name: "settings", fallback: () => null });
  boundary.componentDidCatch(new Error("x"), { componentStack: "\n    in Settings" });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0].arguments[0]), /settings/);
  const source = readFileSync(join(root, "src/error-boundary.ts"), "utf8");
  assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|sendBeacon/);
});

test("the settings sheet and the app root are wrapped", () => {
  const settings = readFileSync(join(root, "src/screens/Settings.tsx"), "utf8");
  assert.match(settings, /<Modal[^>]*>\s*<ErrorBoundary\s+name="settings"[\s\S]*?<SettingsContent \{\.\.\.props\}[^>]* \/>\s*<\/ErrorBoundary>\s*<\/Modal>/);
  const app = readFileSync(join(root, "src/App.tsx"), "utf8");
  assert.match(app, /<ErrorBoundary name="app"[\s\S]*?<Root [\s\S]*?<PageWindow [\s\S]*?<\/ErrorBoundary>/);
});

test("the error screen's texts exist in every language", () => {
  for (const [lang, s] of Object.entries(strings)) for (const key of ["crashTitle", "crashText", "close", "retry"] as const) assert.ok(s[key].trim(), `${lang}: ${key}`);
});
