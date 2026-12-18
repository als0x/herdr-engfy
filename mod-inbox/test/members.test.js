import { test } from "node:test";
import assert from "node:assert/strict";
import { memberMode, fetchMembers, searchPeople, parseSearch } from "../mod/members.js";

const ok = (data) => ({ code: 0, stdout: JSON.stringify({ ok: true, data }), stderr: "" });

test("memberMode: a chat lists its members, a Base record searches people, anything else has none", () => {
  assert.equal(memberMode({ kind: "group", id: "lk:grp:oc_1" }), "list");
  assert.equal(memberMode({ kind: "dm", id: "lk:dm:oc_2" }), "list");
  assert.equal(memberMode({ kind: "base", id: "lk:base:oc_3" }), "search");
  assert.equal(memberMode({ kind: "review_requested", id: "gl:1" }), null);
});

test("fetchMembers: all pages of the chat's members, without me", async () => {
  const calls = [];
  const exec = async (_c, args) => { calls.push(args); return ok({ users: [{ member_id: "ou_1", name: "Rina" }, { member_id: "ou_me", name: "Aku" }] }); };
  const r = await fetchMembers(exec, { kind: "group", id: "lk:grp:oc_9" }, "ou_me");
  assert.deepEqual(r.members, [{ id: "ou_1", name: "Rina" }]);
  assert.deepEqual(calls[0].slice(0, 4), ["im", "+chat-members-list", "--chat-id", "oc_9"]);
  assert.ok(calls[0].includes("--page-all"));
  assert.ok(calls[0].includes("--as") && calls[0].includes("user"));
});

test("fetchMembers: a failing call is an error, an item that is not a chat is an error", async () => {
  const bad = await fetchMembers(async () => ({ code: 1, stdout: "", stderr: "no scope" }), { kind: "dm", id: "lk:dm:oc_1" }, "ou_me");
  assert.match(bad.error, /no scope/);
  assert.ok((await fetchMembers(async () => ok({}), { kind: "x", id: "gl:5" }, "ou_me")).error);
});

test("parseSearch: open_id and localized_name, without me, each once", () => {
  const json = { data: { users: [{ open_id: "ou_1", localized_name: "Rina" }, { open_id: "ou_me", localized_name: "Aku" }, { open_id: "ou_1", localized_name: "Rina" }, { open_id: "ou_2" }] } };
  assert.deepEqual(parseSearch(json, "ou_me"), [{ id: "ou_1", name: "Rina" }]);
});

test("searchPeople: asks Lark for the typed words; too short a query asks nothing", async () => {
  const calls = [];
  const exec = async (_c, args) => { calls.push(args); return ok({ users: [{ open_id: "ou_1", localized_name: "Rina" }] }); };
  assert.deepEqual((await searchPeople(exec, "r", "ou_me")).members, []);
  assert.equal(calls.length, 0);
  const r = await searchPeople(exec, "rin", "ou_me");
  assert.deepEqual(r.members, [{ id: "ou_1", name: "Rina" }]);
  assert.deepEqual(calls[0].slice(0, 4), ["contact", "+search-user", "--query", "rin"]);
  assert.match((await searchPeople(async () => ({ code: 1, stdout: "", stderr: "denied" }), "rin", "ou_me")).error, /denied/);
});
