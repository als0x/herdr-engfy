import { test } from "node:test";
import assert from "node:assert/strict";
import { agentRows, freshChoices, filterDests, defaultDest, sendLabel, parseSettings, shortPath, pickLink, linkOfMessage } from "../mod/logic.js";

const ag = (address, status, over = {}) => ({ address, pane_name: address, status, program: { name: "Claude Code", key: "claude" }, space_name: "DEV", tab_name: "t-" + address, ...over });

test("agents that are free come first, then blocked, then working; the order inside a group is kept", () => {
  const rows = agentRows([ag("a", "working"), ag("b", "idle"), ag("c", "blocked"), ag("d", "done"), ag("e", "idle")]);
  assert.deepEqual(rows.map((r) => r.address), ["b", "d", "e", "c", "a"]);
  assert.deepEqual(rows.map((r) => r.busy), [false, false, false, true, true]);
});

test("an agent row has what the list shows and what a send needs", () => {
  const [r] = agentRows([ag("x1", "idle", { pane_name: "Review MR" })]);
  assert.equal(r.key, "a:x1");
  assert.equal(r.type, "agent");
  assert.equal(r.name, "Review MR");
  assert.equal(r.address, "x1");
  assert.match(r.where, /Claude Code/);
});

test("an agent is called by its pane name, else by its terminal title without the glyph a program puts in front", () => {
  const name = (over) => agentRows([ag("x", "idle", { pane_name: null, tab_name: "1", ...over })])[0].name;
  assert.equal(name({ pane_name: "Review MR", title: "ignored" }), "Review MR");
  assert.equal(name({ title: "\u2733 Journey merchant AVBO" }), "Journey merchant AVBO");
  assert.equal(name({ title: "\u2802 Layout QA" }), "Layout QA");
  assert.equal(name({ title: "" }), "1");
  assert.equal(name({ title: "   ", tab_name: "" }), "x");
});

test("where an agent is names its program and space, and its tab only when the tab has a real name", () => {
  const where = (tab_name) => agentRows([ag("x", "idle", { tab_name })])[0].where;
  assert.equal(where("3"), "Claude Code \u00b7 DEV");
  assert.equal(where("api"), "Claude Code \u00b7 DEV \u00b7 tab api");
  assert.equal(where(""), "Claude Code \u00b7 DEV");
});

test("a new agent can be opened only if installed and with a command to start it", () => {
  const out = freshChoices([
    { key: "claude", name: "Claude Code", installed: true, run: ["claude"] },
    { key: "codex", name: "Codex", installed: false, run: ["codex"] },
    { key: "amp", name: "Amp", installed: true, run: [] },
    { key: "aider", name: "Aider", installed: true },
  ]);
  assert.deepEqual(out.map((o) => [o.key, o.type, o.name, o.run]), [["n:claude", "new", "Claude Code", ["claude"]]]);
});

test("the search matches the name and where an agent is, ignoring case and spaces around the words", () => {
  const rows = agentRows([ag("a", "idle", { pane_name: "Review MR" }), ag("b", "idle", { pane_name: "Scratch", program: { name: "Codex" } })]);
  assert.deepEqual(filterDests(rows, "  review ").map((r) => r.address), ["a"]);
  assert.deepEqual(filterDests(rows, "codex").map((r) => r.address), ["b"]);
  assert.equal(filterDests(rows, "").length, 2);
  assert.equal(filterDests(rows, "zzz").length, 0);
});

test("the first choice is the first agent that is free, else the first new agent, else the first agent", () => {
  const rows = agentRows([ag("w", "working"), ag("f", "idle")]);
  const fresh = freshChoices([{ key: "claude", name: "Claude Code", installed: true, run: ["claude"] }]);
  assert.equal(defaultDest(rows, fresh).address, "f");
  assert.equal(defaultDest(agentRows([ag("w", "working")]), fresh).key, "n:claude");
  assert.equal(defaultDest(agentRows([ag("w", "working")]), []).address, "w");
  assert.equal(defaultDest([], []), null);
});

test("the send button names where the message goes", () => {
  assert.equal(sendLabel({ type: "agent", name: "Review MR" }), "Send to Review MR");
  assert.equal(sendLabel({ type: "new", name: "Codex" }), "Open Codex and send");
  assert.equal(sendLabel(null), "Choose a destination");
});

test("settings: no file means the home folder", () => {
  assert.deepEqual(parseSettings(null, "/Users/me"), { folder: "/Users/me", warning: null });
});

test("settings: folder takes a path, ~ stands for home", () => {
  assert.equal(parseSettings('{"folder":"/work/project"}', "/Users/me").folder, "/work/project");
  assert.equal(parseSettings('{"folder":"~/Development/work"}', "/Users/me").folder, "/Users/me/Development/work");
  assert.equal(parseSettings('{"folder":"~"}', "/Users/me").folder, "/Users/me");
  assert.equal(parseSettings('{"folder":"/work/project/"}', "/Users/me").folder, "/work/project");
});

test("settings: anything unusable falls back to home with a reason", () => {
  for (const text of ["not json", "[]", '{"folder":5}', '{"folder":""}', '{"folder":"relative/dir"}', '{"folder":"/a\\nb"}', '{"folder":"~other/x"}']) {
    const r = parseSettings(text, "/Users/me");
    assert.equal(r.folder, "/Users/me", text);
    assert.ok(r.warning, text);
  }
  assert.equal(parseSettings("{}", "/Users/me").warning, null); // no folder key is fine
});

test("a path is shown with ~ for the home folder", () => {
  assert.equal(shortPath("/Users/me/Development/work", "/Users/me"), "~/Development/work");
  assert.equal(shortPath("/Users/me", "/Users/me"), "~");
  assert.equal(shortPath("/work/project", "/Users/me"), "/work/project");
});

test("a link is used only when it is https on one line", () => {
  assert.equal(pickLink({ messageLink: "https://a.example/m/1", itemUrl: "https://b.example" }), "https://a.example/m/1");
  assert.equal(pickLink({ messageLink: "javascript:alert(1)", itemUrl: "https://b.example" }), "https://b.example");
  assert.equal(pickLink({ messageLink: "https://a b", itemUrl: "x" }), null);
  const out = JSON.stringify({ data: { messages: [{ message_id: "om_1", message_app_link: "https://l.example/om_1" }] } });
  assert.equal(linkOfMessage(out, "om_1"), "https://l.example/om_1");
  assert.equal(linkOfMessage(out, "om_2"), null);
});
