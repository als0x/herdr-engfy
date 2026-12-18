import { test } from "node:test";
import assert from "node:assert/strict";
import { mentionQuery, filterMembers, toChatText, toCommentElements, parseMembers } from "../mod/mention.js";

test("mentionQuery: an @ at the start or after a space, with what is typed after it up to the caret", () => {
  assert.deepEqual(mentionQuery("@ri", 3), { start: 0, query: "ri" });
  assert.deepEqual(mentionQuery("please @rina sa", 15), { start: 7, query: "rina sa" });
  assert.deepEqual(mentionQuery("okay @", 6), { start: 5, query: "" });
  assert.deepEqual(mentionQuery("okay @ri and more", 8), { start: 5, query: "ri" }, "only what is before the caret");
});

test("mentionQuery: not a mention when the @ is inside a word, a new line or an address, or too far back", () => {
  assert.equal(mentionQuery("send it to a@b.com", 18), null);
  assert.equal(mentionQuery("okay\n@ri", 4), null, "caret before the @");
  assert.equal(mentionQuery("@ri\nline two", 13), null);
  assert.equal(mentionQuery("@ri and @ ", 10), null, "a space right after the @ ends it");
  assert.equal(mentionQuery("@" + "a".repeat(30), 31), null);
  assert.equal(mentionQuery("plain", 5), null);
});

test("mentionQuery: an @ that is already a chip does not start a new one", () => {
  const tokens = [{ range: { start: 0, end: 5 }, token: { id: "ou_1", text: "@Rina" } }];
  assert.equal(mentionQuery("@Rina ", 3, tokens), null);
  assert.deepEqual(mentionQuery("@Rina @di", 9, tokens), { start: 6, query: "di" });
});

const M = [
  { id: "ou_1", name: "Rina Sari" }, { id: "ou_2", name: "Dimas Prakoso" }, { id: "ou_3", name: "Marina Dewi" },
  { id: "ou_4", name: "Rizki Ananda" }, { id: "ou_5", name: "Sari Rinaldi" },
];

test("filterMembers: names that start a word first, then names that merely contain it, case ignored, at most `limit`", () => {
  assert.deepEqual(filterMembers(M, "rin").map((m) => m.id), ["ou_1", "ou_5", "ou_3"]);
  assert.deepEqual(filterMembers(M, "RINA S").map((m) => m.id), ["ou_1"]);
  assert.deepEqual(filterMembers(M, "ri", 2).map((m) => m.id), ["ou_1", "ou_4"]);
  assert.deepEqual(filterMembers(M, "zzz"), []);
});

test("filterMembers: nothing typed yet lists the first members", () => {
  assert.deepEqual(filterMembers(M, "", 3).map((m) => m.id), ["ou_1", "ou_2", "ou_3"]);
});

const content = (text, ...tokens) => ({ text, tokens: tokens.map(([start, end, id, t]) => ({ range: { start, end }, token: { id, text: t } })) });

test("toChatText: a chip becomes an <at> tag with the person's id and name, the rest stays as typed", () => {
  const c = content("please @Rina Sari look, and @Dimas ok", [7, 17, "ou_1", "@Rina Sari"], [28, 34, "ou_2", "@Dimas"]);
  assert.equal(toChatText(c), 'please <at user_id="ou_1">Rina Sari</at> look, and <at user_id="ou_2">Dimas</at> ok');
});

test("toChatText: no chips is the text as it is; a name with markup characters is escaped; chips in any order", () => {
  assert.equal(toChatText(content("hello\nworld")), "hello\nworld");
  assert.equal(toChatText(content("@A<b> x", [0, 5, "ou_9", "@A<b>"])), '<at user_id="ou_9">A&lt;b&gt;</at> x');
  const unordered = { text: "@A @B", tokens: [{ range: { start: 3, end: 5 }, token: { id: "ou_b", text: "@B" } }, { range: { start: 0, end: 2 }, token: { id: "ou_a", text: "@A" } }] };
  assert.equal(toChatText(unordered), '<at user_id="ou_a">A</at> <at user_id="ou_b">B</at>');
});

test("toCommentElements: text and mention_user parts for a Base record comment, empty text parts left out", () => {
  const c = content("see @Rina ok", [4, 9, "ou_1", "@Rina"]);
  assert.deepEqual(toCommentElements(c), [
    { type: "text", text: "see " }, { type: "mention_user", mention_user: "ou_1" }, { type: "text", text: " ok" },
  ]);
  assert.deepEqual(toCommentElements(content("@Rina", [0, 5, "ou_1", "@Rina"])), [{ type: "mention_user", mention_user: "ou_1" }]);
  assert.deepEqual(toCommentElements(content("plain")), [{ type: "text", text: "plain" }]);
});

test("parseMembers: people with an id, without me, name trimmed, duplicates once, sorted by name", () => {
  const json = { data: { users: [
    { member_id: "ou_2", name: " Dimas " }, { member_id: "ou_me", name: "Aku" }, { member_id: "ou_1", name: "Rina" },
    { member_id: "ou_2", name: "Dimas" }, { member_id: "", name: "Hantu" }, { member_id: "ou_5" },
  ] } };
  assert.deepEqual(parseMembers(json, "ou_me"), [{ id: "ou_2", name: "Dimas" }, { id: "ou_1", name: "Rina" }].sort((a, b) => a.name.localeCompare(b.name)));
  assert.deepEqual(parseMembers({}, "ou_me"), []);
});
