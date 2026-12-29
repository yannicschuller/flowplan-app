// The capture sheet reads quick capture's #tag, @person, !priority and
// >record like the desktop app (flowplan#1034): the sheet sends its target
// with POST /api/mobile/capture/parse, the instance answers with chips of
// those kinds as the target takes them, and the sheet shows them as 🏷️, 👤,
// ❗ and 🔗 chips after 📅, 🔁 and 🔔 – with words for screen readers in
// every language.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { captureParse, draftChips, parseDraft, type CaptureDraft } from "../src/capture-draft";
import { setClock } from "../src/i18n";

afterEach(() => setClock(null));
const connection = { server: "https://flowplan.example", token: "fpd_test", lang: "en" };
const today = "2026-12-10";
const TARGET = "0f3c8a3e-6c1b-4a8e-9d5f-2b7e1c4a9d10";
const answer = {
  title: "Offer",
  due: { date: "2026-12-11", time: null, fromRepeat: false },
  repeat: null,
  reminder: null,
  chips: [
    { kind: "date", raw: "tomorrow" },
    { kind: "tag", raw: "#Kunde", label: "Kunde", field: "Tags" },
    { kind: "person", raw: "@anna", label: "Anna Schmidt", field: "Assignee" },
    { kind: "priority", raw: "!high", label: "High", field: "Priority" },
    { kind: "relation", raw: ">Website", label: "Website relaunch", field: "Project" },
  ],
};

type Init = { method?: string; headers: Record<string, string>; body?: unknown };
const fake = (value: unknown, calls: { url: string; init: Init }[] = []) =>
  async (url: string, init: Init) => {
    calls.push({ url, init });
    return { status: 200, ok: true, json: async () => value };
  };

test("the sheet's target goes along; without one (or a strange id) the request is as before", async () => {
  const calls: { url: string; init: Init }[] = [];
  const result = await captureParse(connection, "Offer tomorrow #Kunde @anna !high >Website", today, fake(answer, calls), TARGET);
  assert.equal(result.ok, true);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const withZone = zone ? { zone } : {};
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { text: "Offer tomorrow #Kunde @anna !high >Website", today, locale: "en", ...withZone, targetId: TARGET });
  await captureParse(connection, "x", today, fake(answer, calls));
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { text: "x", today, locale: "en", ...withZone });
  await captureParse(connection, "x", today, fake(answer, calls), "inbox/../x");
  assert.equal("targetId" in JSON.parse(String(calls[2].init.body)), false);
});

test("the answer: the target's chips with their label and property, checked", () => {
  const draft = parseDraft(answer)!;
  assert.deepEqual(draft.chips, answer.chips);
  // A target chip without a label, an unknown kind or odd values are left out.
  const odd = parseDraft({ ...answer, chips: [{ kind: "tag", raw: "#a" }, { kind: "tag", raw: "#b", label: "  " }, { kind: "colour", raw: "~red", label: "Red" }, { kind: "person", raw: "@x", label: "X", field: 3 }] })!;
  assert.deepEqual(odd.chips, [{ kind: "person", raw: "@x", label: "X" }]);
  // Long values are cut.
  const long = parseDraft({ ...answer, chips: [{ kind: "relation", raw: ">a", label: "x".repeat(500), field: "y".repeat(500) }] })!;
  assert.deepEqual([("label" in long.chips[0] && long.chips[0].label.length) || 0, ("field" in long.chips[0] && long.chips[0].field?.length) || 0], [120, 100]);
});

test("the chips: 📅 first, then 🏷️ 👤 ❗ 🔗 as typed, with words for screen readers", () => {
  setClock(true);
  const chips = draftChips(parseDraft(answer) as CaptureDraft, today, "en");
  assert.deepEqual(
    chips.map((c) => c.label),
    ["📅 Tomorrow", "🏷️ Kunde", "👤 Anna Schmidt", "❗ High", "🔗 Project: Website relaunch"],
  );
  assert.deepEqual(
    chips.map((c) => c.spoken),
    [undefined, "Tag Kunde", "Assigned to Anna Schmidt", "Priority High", "Linked to Project: Website relaunch"],
  );
  // A document's task: the person without a property.
  const doc = draftChips({ ...(parseDraft(answer) as CaptureDraft), due: null, chips: [{ kind: "person", raw: "@anna", label: "Anna Schmidt" }] }, today, "de");
  assert.deepEqual(doc.map((c) => [c.label, c.spoken]), [["👤 Anna Schmidt", "Zuständig: Anna Schmidt"]]);
  // Every language has its words, with the value in them.
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const)
    for (const chip of draftChips(parseDraft(answer) as CaptureDraft, today, lang).slice(1)) {
      assert.ok(chip.spoken && !chip.spoken.startsWith("captureChip"), `${lang}: ${chip.kind}`);
      assert.ok(chip.spoken.includes(chip.label.split(" ").slice(1).join(" ")), `${lang}: ${chip.spoken}`);
    }
});
