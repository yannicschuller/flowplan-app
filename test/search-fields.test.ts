import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { searchNeedsHeading } from "../src/safe-areas";

// Android in landscape covers the whole screen with the keyboard's own text
// field unless a field says no: the hits below a search were hidden until
// "Done" (round 4, F-11).
test("every search with hits below it keeps Android's full-screen keyboard away", () => {
  for (const [file, label] of [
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

// Without the full-screen keyboard the sheet's heading and message took all
// the room above it (round 5, F-11): they give way, and the search moves up.
test("the capture sheet's searches get the heading's room on a phone in landscape", () => {
  const here = { platform: "android", height: 411, keyboard: 240, searching: true };
  assert.equal(searchNeedsHeading(here), true);
  for (const other of [{ platform: "ios" }, { height: 640 }, { keyboard: 0 }, { searching: false }]) assert.equal(searchNeedsHeading({ ...here, ...other }), false);
  const source = readFileSync(join(import.meta.dirname, "..", "src", "screens", "Capture.tsx"), "utf8");
  assert.match(source, /<Heading searching=\{searching\}>/);
  // "Save to" searches with the same field, which moves into view.
  assert.match(source, /<SearchField value=\{query\}/);
});
