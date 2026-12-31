// The Apple TV app's pictures (tvos/App/Media.swift). The Swift is compiled
// only by Xcode; here its source is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const media = readFileSync(join(import.meta.dirname, "../tvos/App/Media.swift"), "utf8");

test("a picture that did not load is asked for again as long as it is shown", () => {
  const task = media.slice(media.indexOf(".task(id:"), media.indexOf(".aspectRatio(aspect", media.indexOf(".task(id:")));
  const loop = task.slice(task.indexOf("while !Task.isCancelled {"));
  assert.match(loop, /let loaded = await images\.image\(path, width: pixels\)/);
  // Ends with the picture, or when another one takes its place.
  assert.match(loop, /if Task\.isCancelled \{ return \}\s*image = loaded\s*if loaded != nil \{ return \}/);
  // Not before the store asks again: until then it answers "failed" without a request.
  assert.match(loop, /try\? await Task\.sleep\(for: \.seconds\(ImageStore\.retryAfter\)\)\s*\}/);
  assert.match(media, /if let failed = failedAt\[key\], Date\(\)\.timeIntervalSince\(failed\) < ImageStore\.retryAfter \{ return nil \}/);
  assert.ok(Number(/static let retryAfter: TimeInterval = (\d+)/.exec(media)?.[1]) >= 30);
});
