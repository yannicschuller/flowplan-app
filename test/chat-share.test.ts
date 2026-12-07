// Sharing into a chat conversation (flowplan#955, src/chat-share.ts): which
// conversations are offered, the message and the command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatSendCommand, filterChannels, shareChannels, shareMessageText, uploadedFileId } from "../src/chat-share";

const W = { id: "99999999-9999-4999-8999-999999999999", name: "Team" };
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const labels = { general: "General", you: "Notes to yourself" };

test("only where chat is on: conversations the person may write in, never encrypted or archived ones", () => {
  assert.equal(shareChannels({ enabled: false, channels: [], direct: [] }, W, null, labels), null);
  assert.equal(shareChannels(null, W, null, labels), null);
  const list = shareChannels(
    {
      enabled: true,
      channels: [
        { id: id(1), kind: "channel", name: "Allgemein", general: true, mayPost: true },
        { id: id(2), kind: "channel", name: "geheim", mayPost: true, encrypted: true },
        { id: id(3), kind: "channel", name: "alt", mayPost: true, archived: true },
        { id: id(4), kind: "channel", name: "lesen", mayPost: false },
        { id: id(5), kind: "channel", name: null, nameCipher: "x", mayPost: true },
        { id: "nope", kind: "channel", name: "x", mayPost: true },
      ],
      direct: [
        { id: id(6), kind: "direct", mayPost: true, members: [{ id: "me", name: "Anna" }, { id: "b", name: "Ben" }] },
        { id: id(7), kind: "direct", mayPost: true, members: [{ id: "me", name: "Anna" }] },
      ],
    },
    W,
    "me",
    labels,
  );
  assert.deepEqual(
    list?.map((c) => [c.label, c.kind]),
    [
      ["Ben", "direct"],
      ["Notes to yourself", "direct"],
      ["# Allgemein", "channel"],
    ],
  );
  assert.equal(list?.[0].workspace, "Team");
  assert.deepEqual(filterChannels(list ?? [], "allg").map((c) => c.id), [id(1)]);
  assert.equal(filterChannels(list ?? [], "team").length, 3);
});

test("the message: title, text and link, a link already in the text once, at most 8000 characters", () => {
  assert.equal(shareMessageText({ title: "Artikel", text: "Lesenswert", link: "https://example.org/a" }), "Artikel\n\nLesenswert\n\nhttps://example.org/a");
  assert.equal(shareMessageText({ text: "Siehe https://example.org/a", link: "https://example.org/a" }), "Siehe https://example.org/a");
  assert.equal(shareMessageText({ text: "x".repeat(9000) }).length, 8000);
  assert.deepEqual(chatSendCommand(id(1), id(2), "Hallo", [id(3), "bad"]), { action: "chat.send", channelId: id(1), messageId: id(2), text: "Hallo", attachments: [id(3)] });
  assert.deepEqual(chatSendCommand(id(1), id(2), "", [id(3)]), { action: "chat.send", channelId: id(1), messageId: id(2), attachments: [id(3)] });
  assert.equal(uploadedFileId({ id: id(4), url: "/api/files/x" }), id(4));
  assert.equal(uploadedFileId({ id: "x" }), null);
});
