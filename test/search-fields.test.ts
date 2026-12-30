import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Android in landscape covers the whole screen with the keyboard's own text
// field unless a field says no: the hits below a search were hidden until
// "Done" (round 4, F-11).
test("every search with hits below it keeps Android's full-screen keyboard away", () => {
  for (const [file, label] of [
    ["Capture", 't("scanSearch")'],
    ["CaptureProperties", "label"],
    ["ShareCapture", 't("shareSearch")'],
    ["Scan", 't("scanSearch")'],
  ]) {
    const source = readFileSync(join(import.meta.dirname, "..", "src", "screens", `${file}.tsx`), "utf8");
    const field = source.split("<TextInput").find((part) => part.slice(0, part.indexOf("/>")).includes(`accessibilityLabel={${label}}`));
    assert.ok(field, file);
    assert.match(field.slice(0, field.indexOf("/>")), /\n\s*disableFullscreenUI\n/, file);
  }
});
