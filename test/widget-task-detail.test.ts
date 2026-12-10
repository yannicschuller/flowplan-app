// flowplan#1033: the second line of a task in the task widgets – what it
// belongs to and up to two tags, shortened so the tags stay – and the
// widget's "Show tags and relations" switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clipText, DETAIL_CHARS, taskDetail } from "../src/widgets/task-detail";
import { normalizeConfig, serverConfig, serverRequest } from "../src/widgets/suite";
import { suiteView } from "../src/widgets/present";

const root = join(__dirname, "..");

test("without context and tags: the page, as before", () => {
  assert.equal(taskDetail({ page: "Tasks" }), "Tasks");
  assert.equal(taskDetail({ page: "Tasks", context: null, tags: [] }), "Tasks");
  assert.equal(taskDetail({}), "");
  // Junk from an instance is ignored.
  assert.equal(taskDetail({ page: "Tasks", context: "x", tags: "y" }), "Tasks");
  assert.equal(taskDetail({ page: "Tasks", tags: [1, null, " ", "#"] }), "Tasks");
});

test("the record with its database, then up to two tags", () => {
  assert.equal(taskDetail({ page: "Tasks", context: { title: "Relaunch", database: "Projects" } }), "Projects › Relaunch");
  assert.equal(taskDetail({ page: "Tasks", context: { title: "Relaunch", database: "Projects" }, tags: ["Web", "#Urgent", "Later"] }), "Projects › Relaunch · #Web #Urgent");
  // Tags without context follow the page.
  assert.equal(taskDetail({ page: "Notes", tags: ["Ideas"] }), "Notes · #Ideas");
  // A context without a database name: the title alone.
  assert.equal(taskDetail({ page: "Tasks", context: { title: "Relaunch" } }), "Relaunch");
});

test("too long: the database goes first, then the title gets shorter so the tags stay", () => {
  // Without the database it fits.
  const noDatabase = taskDetail({ context: { title: "Website relaunch 2027", database: "Customer projects" }, tags: ["Web", "Urgent"] });
  assert.equal(noDatabase, "Website relaunch 2027 · #Web #Urgent");
  // The title shortened, both tags whole.
  const shortened = taskDetail({ context: { title: "A very long project name that never fits on a phone", database: "Projects" }, tags: ["Web", "Urgent"] });
  assert.ok(shortened.endsWith(" · #Web #Urgent"), shortened);
  assert.ok(shortened.startsWith("A very long"), shortened);
  assert.ok(shortened.includes("…"));
  assert.ok(Array.from(shortened).length <= DETAIL_CHARS);
  // Long tags: shortened each, and only one when two leave no room.
  const longTags = taskDetail({ context: { title: "Website relaunch for the new brand", database: "Projects" }, tags: ["Marketing department", "Customer communication"] });
  assert.ok(Array.from(longTags).length <= DETAIL_CHARS, longTags);
  assert.match(longTags, / · #Marketing depar…$/);
  // Narrow: the title alone.
  assert.equal(taskDetail({ context: { title: "Relaunch" }, tags: ["Web"] }, 10), "Relaunch");
});

test("characters as people see them: an emoji counts once", () => {
  assert.equal(clipText("🚀🚀🚀🚀", 3), "🚀🚀…");
  assert.equal(clipText("abc", 3), "abc");
  assert.equal(taskDetail({ context: { title: "🚀 Launch", database: "Projects" }, tags: ["🔥"] }), "Projects › 🚀 Launch · #🔥");
});

test("the switch: on unless false, kept only when off, sent to the instance", () => {
  assert.equal(normalizeConfig("tasks", {}).details, undefined);
  assert.equal(normalizeConfig("tasks", { details: true }).details, undefined);
  assert.equal(normalizeConfig("tasks", { details: false }).details, false);
  assert.equal(normalizeConfig("tasks", { details: "false" }).details, false);
  assert.equal(serverConfig("tasks", normalizeConfig("tasks", { details: false })).details, false);
  assert.ok(!("details" in serverRequest("tasks", normalizeConfig("tasks", {})).config));
});

test("the widget's rows carry the line", () => {
  const config = normalizeConfig("tasks", {});
  const view = suiteView(
    "tasks",
    config,
    {
      id: "x",
      kind: "tasks",
      ok: true,
      data: {
        title: "My tasks",
        total: 2,
        items: [
          { source: "row", pageId: "p", rowId: "r", text: "Write copy", due: null, page: "Tasks", url: "/", canEdit: false, context: { title: "Relaunch", database: "Projects" }, tags: ["Web"] },
          { source: "doc", pageId: "p", text: "Old instance", due: null, page: "Notes", url: "/", canEdit: false },
        ],
      },
    },
    { locale: "en", today: "2026-12-10", signedIn: true, now: Date.parse("2026-12-10T10:00:00Z") },
  );
  assert.equal(view.state, "tasks");
  if (view.state !== "tasks") return;
  assert.deepEqual(
    view.items.map((row) => row.detail),
    ["Projects › Relaunch · #Web", "Notes"],
  );
});

test("iOS draws the same line and offers the same switch", () => {
  const views = readFileSync(join(root, "plugins/widget-suite/ios/SuiteViews.swift"), "utf8");
  assert.match(views, /enum FPTaskDetail/);
  assert.match(views, new RegExp(`static let chars = ${DETAIL_CHARS}\\b`));
  const intents = readFileSync(join(root, "plugins/widget-suite/ios/SuiteIntents.swift"), "utf8");
  assert.match(intents, /@Parameter\(title: "Show tags and relations", default: true\)/);
  assert.match(intents, /if !details \{ config\["details"\] = false \}/);
});
