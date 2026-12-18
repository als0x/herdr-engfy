import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuery, matchItem } from "../mod/search.js";

const gl = (project, title, meta = project + " · Alice") => ({ id: "gl:1", source: "gitlab", kind: "mentioned", title, meta, project });
const dm = (title) => ({ id: "lk:dm:1", source: "lark", kind: "dm", title, meta: "Lark · DM" });
const grp = (name, title) => ({ id: "lk:grp:1", source: "lark", kind: "group", title, meta: name + " · Lark" });
const base = (title) => ({ id: "lk:base:1", source: "lark", kind: "base", title, meta: "Lark Base" });
const hit = (raw, it) => matchItem(it, parseQuery(raw));

test("an empty query matches everything", () => {
  for (const raw of ["", "   ", null, undefined]) assert.equal(hit(raw, dm("hi")), true);
});

test("plain words match anywhere in the title, the meta or the project, any case, all words needed", () => {
  assert.equal(hit("deploy", gl("payments/payments", "Fix DEPLOY job")), true);
  assert.equal(hit("payments", gl("payments/payments", "Fix job")), true);
  assert.equal(hit("fix alice", gl("a/b", "Fix job")), true); // "alice" is in the meta
  assert.equal(hit("fix zebra", gl("a/b", "Fix job")), false);
  assert.equal(hit("carol", grp("Platform", "Carol: hello")), true);
});

test("gitlab:<service> keeps GitLab items whose project contains the service", () => {
  assert.equal(hit("gitlab:payments", gl("payments/payments", "x")), true);
  assert.equal(hit("gitlab:PAYMENTS", gl("payments/payments", "x")), true);
  assert.equal(hit("gitlab:billing", gl("payments/payments", "x")), false);
  assert.equal(hit("gitlab:payments", dm("payments")), false); // not a GitLab item, whatever it says
});

test("gitlab:<service>:<text> needs the service and the text", () => {
  assert.equal(hit("gitlab:payments:invoice exports", gl("payments/payments", "fix: past invoice exports")), true);
  assert.equal(hit("gitlab:payments:zebra", gl("payments/payments", "invoice exports")), false);
  assert.equal(hit("gitlab:billing:invoice", gl("payments/payments", "invoice exports")), false);
});

test("gitlab: alone, or with an empty service, only picks the source", () => {
  assert.equal(hit("gitlab:", gl("a/b", "x")), true);
  assert.equal(hit("gitlab:", dm("x")), false);
  assert.equal(hit("gitlab::fix", gl("a/b", "Fix it")), true);
  assert.equal(hit("gitlab::zebra", gl("a/b", "Fix it")), false);
});

test("a GitLab item with no project does not match a service", () => {
  assert.equal(hit("gitlab:payments", { source: "gitlab", title: "x", meta: "Issue", project: null }), false);
});

test("lark:chat covers direct messages and groups, not Base", () => {
  assert.equal(hit("lark:chat:", dm("Bob: ok")), true);
  assert.equal(hit("lark:chat:", grp("Platform", "Carol: hi")), true);
  assert.equal(hit("lark:chat:", base("record")), false);
  assert.equal(hit("lark:chat:", gl("a/b", "x")), false);
});

test("lark:chat:<text> matches the sender, the message or the group name", () => {
  assert.equal(hit("lark:chat:bob", dm("Bob: ok")), true);
  assert.equal(hit("lark:chat:platform", grp("Platform", "Carol: hi")), true);
  assert.equal(hit("lark:chat:zebra", grp("Platform", "Carol: hi")), false);
});

test("lark:dm, lark:group and lark:base each pick their own kind", () => {
  assert.equal(hit("lark:dm:", dm("x")), true);
  assert.equal(hit("lark:dm:", grp("g", "x")), false);
  assert.equal(hit("lark:group:", grp("g", "x")), true);
  assert.equal(hit("lark:group:", dm("x")), false);
  assert.equal(hit("lark:base:refund", base("Dave replied to Refund Policy")), true);
  assert.equal(hit("lark:base:refund", base("something else")), false);
  assert.equal(hit("lark:base:refund", dm("refund")), false);
});

test("lark:<word> with a word that is not a kind searches Lark items for that word", () => {
  assert.equal(hit("lark:bob", dm("Bob: ok")), true);
  assert.equal(hit("lark:bob", gl("a/b", "Bob")), false);
  assert.equal(hit("lark:bob:ok", dm("Bob: ok")), true); // everything after the first colon is the text
  assert.equal(hit("lark:bob:zebra", dm("Bob: ok")), false);
});

test("the text keeps its own colons, and a first part that is not a source is plain text", () => {
  assert.equal(hit("lark:chat:deploy: ok", dm("Bob: deploy: ok")), true);
  assert.equal(hit("fix: login", gl("a/b", "fix: login page")), true);
  assert.equal(hit("https://x", gl("a/b", "see https://x")), true);
});

test("the source word is case-insensitive and spaces around parts are ignored", () => {
  assert.equal(hit("GitLab:payments", gl("payments/payments", "x")), true);
  assert.equal(hit("  lark : chat : bob  ", dm("Bob: ok")), true);
});

test("parseQuery describes what it understood", () => {
  assert.deepEqual(parseQuery("gitlab:svc:fix it"), { source: "gitlab", scope: "svc", words: ["fix", "it"] });
  assert.deepEqual(parseQuery("lark:base:x"), { source: "lark", scope: "base", words: ["x"] });
  assert.deepEqual(parseQuery("lark:bob"), { source: "lark", scope: null, words: ["bob"] });
  assert.deepEqual(parseQuery("plain words"), { source: null, scope: null, words: ["plain", "words"] });
  assert.deepEqual(parseQuery(""), { source: null, scope: null, words: [] });
});
