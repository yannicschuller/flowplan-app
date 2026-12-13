// The capture sheets' text field (flowplan#1119, src/capture-text.ts):
// folded into "+ Text" until opened, remembered on the device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { captureTextShown, captureTextToggle } from "../src/capture-text";

const source = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

test("folded until opened; an empty open field folds again", () => {
  assert.equal(captureTextShown({ open: false, text: "" }), false);
  assert.equal(captureTextToggle({ open: false, text: "" }), "open");
  assert.equal(captureTextShown({ open: true, text: "" }), true);
  assert.equal(captureTextToggle({ open: true, text: "" }), "close");
});

test("a field with text stays open – shared text shows it at once", () => {
  assert.equal(captureTextShown({ open: true, text: "Notiz" }), true);
  assert.equal(captureTextToggle({ open: true, text: "Notiz" }), null);
  assert.equal(captureTextShown({ open: false, text: "https://example.org" }), true);
  assert.equal(captureTextToggle({ open: false, text: "https://example.org" }), null);
});

test("both capture sheets use the folding field, remembered per device", () => {
  for (const screen of ["src/screens/Capture.tsx", "src/screens/ShareCapture.tsx"]) {
    const code = source(screen);
    assert.match(code, /<CaptureText /, screen);
    assert.doesNotMatch(code, /placeholder=\{t\("captureTextField"\)\}/, screen);
  }
  const field = source("src/screens/CaptureText.tsx");
  assert.match(field, /store\.captureTextOpen\(\)/);
  assert.match(field, /store\.setCaptureTextOpen\(next\)/);
  assert.match(source("src/store.ts"), /captureTextOpen: "flowplan\.captureTextOpen"/);
});
