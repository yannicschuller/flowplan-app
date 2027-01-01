// Sharing into a chat conversation (flowplan#955, src/chat-share.ts): the
// conversations the instance offers and the fields of a share – with the
// share token, never the web view's session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterChannels, isShareToken, shareConversations, shareFields } from "../src/chat-share";
import { load, stubs } from "./screen";

const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;

test("the conversations: checked, in the instance's order", () => {
  assert.deepEqual(shareConversations(null), []);
  assert.deepEqual(shareConversations({ conversations: "x" }), []);
  const list = shareConversations({
    conversations: [
      { id: id(1), kind: "direct", title: "Ben", workspaceId: id(9), workspace: "Team", lastMessageAt: 5 },
      { id: id(2), kind: "channel", title: "# Allgemein\u0007", workspaceId: id(9), workspace: "Team" },
      { id: "nope", kind: "channel", title: "x" },
      { id: id(3), kind: "group", title: "x" },
      { id: id(4), kind: "channel", title: "  " },
    ],
  });
  assert.deepEqual(
    list.map((c) => [c.id, c.kind, c.label, c.workspace]),
    [
      [id(1), "direct", "Ben", "Team"],
      [id(2), "channel", "# Allgemein", "Team"],
    ],
  );
  assert.deepEqual(filterChannels(list, "allg").map((c) => c.id), [id(2)]);
  assert.equal(filterChannels(list, "team").length, 2);
});

test("the fields of a share: title, text and an http(s) link only", () => {
  assert.deepEqual(shareFields(id(1), id(2), { title: " Artikel ", text: "Lesenswert", link: "https://example.org/a" }), {
    channelId: id(1),
    messageId: id(2),
    title: "Artikel",
    text: "Lesenswert",
    url: "https://example.org/a",
  });
  assert.deepEqual(shareFields(id(1), id(2), { link: "javascript:alert(1)" }), { channelId: id(1), messageId: id(2) });
  assert.equal(shareFields(id(1), id(2), { text: "x".repeat(9000) }).text.length, 8000);
  assert.ok(isShareToken(`fps_${"c".repeat(40)}`));
  assert.ok(!isShareToken("fpd_abc"));
});

test("in a network that swallows everything the conversations and the message end by themselves", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const before = globalThis.fetch;
  t.after(() => void (globalThis.fetch = before));
  globalThis.fetch = () => new Promise(() => {});
  stubs["expo-crypto"] = { randomUUID: () => id(5) };
  stubs["/store"] = { store: { shareToken: () => `fps_${"a".repeat(40)}` } };
  const { loadShareChannels, sendToChat } = load("../src/native/chat-share.ts") as typeof import("../src/native/chat-share");
  const connection = { server: "https://notes.example", token: "t", lang: "en" };
  const channel = { id: id(1), kind: "direct" as const, label: "Ben", workspace: "Team" };
  const send = (files: { uri: string; name: string; type: string }[]) => sendToChat(connection, channel as Parameters<typeof sendToChat>[1], { title: "", text: "Hi", url: "", files });
  for (const [ms, ask, answer] of [
    [20_000, () => loadShareChannels(connection), []],
    [20_000, () => send([]), { ok: false, error: "Can’t be reached right now" }],
    [120_000, () => send([{ uri: "file:///a.jpg", name: "a.jpg", type: "image/jpeg" }]), { ok: false, error: "Can’t be reached right now" }],
  ] as const) {
    let result: unknown;
    void ask().then((value) => (result = value));
    t.mock.timers.tick(ms - 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(result, undefined);
    t.mock.timers.tick(1);
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(result, answer);
  }
});
