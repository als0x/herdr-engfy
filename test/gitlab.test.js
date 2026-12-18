// NOTE: fixtures/todos.json follows the GitLab Todos API docs; its shape has NOT been verified against a live host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, parseConfig } from "../mod/config.js";
import { parseTodos, fetchTodos, fetchDiscussion, gitlabSource } from "../mod/gitlab.js";

const todos = JSON.parse(readFileSync(new URL("./fixtures/todos.json", import.meta.url), "utf8"));
const cfg = (obj) => parseConfig(JSON.stringify(obj)).config;
const ok = (stdout) => async () => ({ code: 0, stdout, stderr: "" });

test("parseTodos maps action names to levels and fields", () => {
  const items = parseTodos(todos, DEFAULTS);
  assert.deepEqual(items.map((i) => i.level), ["notify", "notify", "list", "list", "list"]);
  const first = items[0];
  assert.equal(first.id, "gl:101");
  assert.equal(first.source, "gitlab");
  assert.equal(first.kind, "review_requested");
  assert.equal(first.title, "Reconcile ledger on retry");
  assert.equal(first.url, "https://git.example.com/grp/billing-api/-/merge_requests/482");
  assert.equal(first.time, Date.parse("2026-12-16T02:10:00.000Z"));
  assert.equal(first.project, "grp/billing-api");
});

test("parseTodos keeps an unknown action as list with its own kind", () => {
  const item = parseTodos(todos, DEFAULTS).find((i) => i.id === "gl:104");
  assert.equal(item.kind, "directly_addressed");
  assert.equal(item.level, "list");
});

test("parseTodos handles a todo without a project", () => {
  const item = parseTodos(todos, DEFAULTS).find((i) => i.id === "gl:105");
  assert.equal(item.project, null);
});

test("parseTodos drops projects outside gitlab_projects and kinds set to off", () => {
  const onlyBilling = parseTodos(todos, cfg({ filters: { gitlab_projects: ["billing-api"] } }));
  assert.deepEqual(onlyBilling.map((i) => i.id), ["gl:101", "gl:102"]);
  const noBuild = parseTodos(todos, cfg({ sources: { gitlab: { build_failed: "off" } } }));
  assert.ok(!noBuild.some((i) => i.kind === "build_failed"));
});

test("fetchTodos returns items from fixture stdout and passes host and paginate to glab", async () => {
  let call;
  const exec = async (cmd, args) => { call = { cmd, args }; return { code: 0, stdout: JSON.stringify(todos), stderr: "" }; };
  const r = await fetchTodos(exec, cfg({ gitlab: { host: "git.example.com" } }));
  assert.equal(r.items.length, 5);
  assert.equal(r.error, undefined);
  assert.equal(call.cmd, "glab");
  assert.deepEqual(call.args, ["api", "todos?state=pending", "--paginate", "--hostname", "git.example.com"]);
});

test("fetchTodos omits --hostname when no host is configured", async () => {
  let args;
  await fetchTodos(async (_c, a) => { args = a; return { code: 0, stdout: "[]", stderr: "" }; }, DEFAULTS);
  assert.ok(!args.includes("--hostname"));
});

test("fetchTodos joins the concatenated arrays that --paginate prints", async () => {
  const text = JSON.stringify(todos.slice(0, 2)) + JSON.stringify(todos.slice(2));
  const r = await fetchTodos(ok(text), DEFAULTS);
  assert.equal(r.items.length, 5);
});

test("fetchTodos reports a non-zero exit with stderr", async () => {
  const r = await fetchTodos(async () => ({ code: 1, stdout: "", stderr: "401 Unauthorized" }), DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.match(r.error, /401 Unauthorized/);
});

test("fetchTodos reports non-JSON stdout", async () => {
  const r = await fetchTodos(ok("<html>login</html>"), DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.match(r.error, /not JSON/);
});

test("fetchTodos reports JSON that is not a list", async () => {
  const r = await fetchTodos(ok('{"message":"401 Unauthorized"}'), DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.ok(r.error);
});

test("fetchTodos survives an exec that throws", async () => {
  const r = await fetchTodos(async () => { throw new Error("glab not installed"); }, DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.match(r.error, /glab not installed/);
});

test("gitlabSource is a snapshot source enabled unless every gitlab kind is off", () => {
  const src = gitlabSource(ok("[]"));
  assert.equal(src.key, "gitlab");
  assert.equal(src.mode, "snapshot");
  assert.equal(src.enabled(DEFAULTS), true);
  const allOff = cfg({ sources: { gitlab: { review_requested: "off", build_failed: "off", approval_required: "off", mentioned: "off", assigned: "off" } } });
  assert.equal(src.enabled(allOff), false);
});

test("gitlabSource.fetch passes the current config", async () => {
  const src = gitlabSource(ok(JSON.stringify(todos)));
  const r = await src.fetch(0, cfg({ filters: { gitlab_projects: ["billing-api"] } }));
  assert.equal(r.items.length, 2);
});

test("fetchTodos treats empty stdout with exit 0 as an error, not as zero todos", async () => {
  const r = await fetchTodos(ok(""), DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.ok(r.error);
  assert.deepEqual((await fetchTodos(ok("[]"), DEFAULTS)).items, []);
  assert.equal((await fetchTodos(ok("[]"), DEFAULTS)).error, undefined);
});

test("the gitlab fingerprint changes with levels, project filter and host, not with the interval", () => {
  const src = gitlabSource(ok("[]"));
  const base = src.fingerprint(DEFAULTS);
  assert.notEqual(src.fingerprint(cfg({ sources: { gitlab: { mentioned: "notify" } } })), base);
  assert.notEqual(src.fingerprint(cfg({ filters: { gitlab_projects: ["x"] } })), base);
  assert.notEqual(src.fingerprint(cfg({ gitlab: { host: "h" } })), base);
  assert.equal(src.fingerprint(cfg({ interval_seconds: 90 })), base);
});

test("parseTodos stores a reference to the note, never its text", () => {
  const items = parseTodos(todos, DEFAULTS);
  assert.deepEqual(items.find((i) => i.id === "gl:103").ref, { project: 2, kind: "merge_requests", iid: 471, note: 9 });
  assert.deepEqual(items.find((i) => i.id === "gl:104").ref, { project: 2, kind: "issues", iid: 12, note: 3 });
  assert.deepEqual(items.find((i) => i.id === "gl:101").ref, { project: 1, kind: "merge_requests", iid: 482, note: null }); // the MR itself is the trigger
  assert.equal(items.find((i) => i.id === "gl:105").ref, undefined); // an epic
  for (const i of items) assert.equal(i.detail, undefined);
});

const REF = { project: 2, kind: "merge_requests", iid: 471, note: 9 };
const CFG = { gitlab: { host: "" } };
const ITEM = { title: "Timeout on export", description: "Export is old.\r\n\r\n\r\nPlease check.", author: { name: "Dimas" }, created_at: "2026-12-16T01:00:00Z" };
const note = (id, body, at, extra = {}) => ({ id, body, created_at: at, author: { name: "User" + id }, system: false, ...extra });
const disc = (id, ...notes) => ({ id: "d" + id, individual_note: notes.length === 1, notes });
const hour = (h, m = 0) => `2026-12-16T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;
// glab answers by path: the item itself, or every discussion of it
const world = (discussions, { item = ITEM } = {}) => {
  const calls = [];
  const exec = async (c, a) => {
    calls.push([c, ...a]);
    if (a[1].endsWith("/discussions")) return { code: 0, stdout: JSON.stringify(discussions), stderr: "" };
    return item ? { code: 0, stdout: JSON.stringify(item), stderr: "" } : { code: 1, stdout: "", stderr: "404 Not Found" };
  };
  return { exec, calls };
};
const shape = (r) => r.lines.map((l) => [l.id, l.depth ?? null, Boolean(l.hl)]);

test("fetchDiscussion: the MR first, then every discussion oldest first, each reply under its comment, the trigger marked", async () => {
  const { exec, calls } = world([
    disc(3, note(11, "new", hour(3))),
    disc(2, note(9, "cc about timeout", hour(2)), note(10, "ready", hour(2, 10)), note(12, "done", hour(2, 20))),
    disc(1, note(8, "old", hour(1, 30))),
  ]);
  const r = await fetchDiscussion(exec, { gitlab: { host: "git.example.com" } }, REF);
  assert.equal(r.thread, true);
  assert.deepEqual(shape(r), [["mr", null, false], ["8", 0, false], ["9", 0, true], ["10", 1, false], ["12", 1, false], ["11", 0, false]]);
  assert.deepEqual(r.lines.slice(0, 3).map((l) => [l.who, l.md]), [["Dimas", "Export is old.\n\nPlease check."], ["User8", "old"], ["User9", "cc about timeout"]]);
  assert.equal(r.lines[0].root, true);
  assert.equal(typeof r.lines[1].time, "number");
  assert.deepEqual(calls.map((c) => c[2]).sort(), ["projects/2/merge_requests/471", "projects/2/merge_requests/471/discussions"]);
  assert.ok(calls.every((c) => c.slice(-2).join(" ") === "--hostname git.example.com"));
  assert.ok(calls.find((c) => c[2].endsWith("/discussions")).includes("--paginate"));
});

test("fetchDiscussion: a reply can be the trigger", async () => {
  const { exec } = world([disc(2, note(9, "parent", hour(2)), note(10, "reply", hour(3)))]);
  assert.deepEqual(shape(await fetchDiscussion(exec, CFG, { ...REF, note: 10 })), [["mr", null, false], ["9", 0, false], ["10", 1, true]]);
});

test("fetchDiscussion: system notes and empty bodies are dropped; the first comment left in a discussion is its top", async () => {
  const { exec } = world([
    disc(4, note(4, "added 1 commit", hour(4), { system: true })),
    disc(3, note(3, "<!-- mrr:x -->", hour(3)), note(5, "reply", hour(3, 5))),
    disc(2, note(2, "<!-- mrr:y -->\n## Verdict\n\nOK", hour(2))),
  ]);
  const r = await fetchDiscussion(exec, CFG, REF);
  assert.deepEqual(shape(r), [["mr", null, false], ["2", 0, false], ["5", 0, false]]);
  assert.equal(r.lines[1].md, "## Verdict\n\nOK");
});

test("fetchDiscussion: a todo with no note marks the MR itself", async () => {
  const { exec } = world([disc(2, note(2, "x", hour(2)))]);
  assert.deepEqual(shape(await fetchDiscussion(exec, CFG, { ...REF, note: null })), [["mr", null, true], ["2", 0, false]]);
});

test("fetchDiscussion: a long discussion keeps the MR and about the newest 19 comments, whole discussions only", async () => {
  const ds = Array.from({ length: 10 }, (_, i) => disc(i + 1, note(i * 10 + 1, "c", hour(i)), note(i * 10 + 2, "r", hour(i, 30))));
  const { exec } = world(ds);
  const r = await fetchDiscussion(exec, CFG, { ...REF, note: 92 });
  assert.equal(r.lines.length, 19); // the MR and 9 discussions of two
  assert.equal(r.lines[0].id, "mr");
  assert.equal(r.lines[1].depth, 0); // no reply left without its comment
  assert.equal(r.lines.at(-1).id, "92");
});

test("fetchDiscussion: an old trigger outside the newest discussions is kept in its place", async () => {
  const ds = Array.from({ length: 30 }, (_, i) => disc(i + 1, note(i + 1, "c", hour(Math.floor(i / 2), (i % 2) * 30))));
  const { exec } = world(ds);
  const r = await fetchDiscussion(exec, CFG, { ...REF, note: 2 });
  assert.ok(r.lines.length <= 21);
  assert.equal(r.lines.filter((l) => l.hl).length, 1);
  assert.equal(r.lines[1].id, "2");
});

test("fetchDiscussion: if the MR cannot be read the comments still show; if the discussions cannot be read it is an error", async () => {
  const noItem = world([disc(2, note(2, "x", hour(2)))], { item: null });
  assert.deepEqual((await fetchDiscussion(noItem.exec, CFG, REF)).lines.map((l) => l.id), ["2"]);
  const fail = async (c, a) => (a[1].endsWith("/discussions") ? { code: 1, stdout: "", stderr: "401 Unauthorized" } : { code: 0, stdout: JSON.stringify(ITEM), stderr: "" });
  assert.deepEqual(await fetchDiscussion(fail, CFG, REF), { error: "401 Unauthorized" });
});

test("fetchDiscussion reads several pages printed back to back, and records the time of each step when asked", async () => {
  const exec = async (c, a) => ({ code: 0, stdout: a[1].endsWith("/discussions") ? JSON.stringify([disc(1, note(1, "a", hour(1)))]) + JSON.stringify([disc(2, note(2, "b", hour(2)))]) : JSON.stringify(ITEM), stderr: "" });
  const trace = [];
  const r = await fetchDiscussion(exec, CFG, { ...REF, note: null }, { trace });
  assert.deepEqual(r.lines.map((l) => l.id), ["mr", "1", "2"]);
  assert.deepEqual(trace.map((x) => x[0]).sort(), ["discussions", "item"]);
});

test("fetchDiscussion refuses a reference that is not plain ids", async () => {
  let called = false;
  const spy = async () => { called = true; return { code: 0, stdout: "{}", stderr: "" }; };
  for (const bad of [{ ...REF, kind: "../users" }, { ...REF, iid: "1/../2" }, { ...REF, project: "a b" }, { ...REF, note: "9/../1" }, null]) {
    assert.match((await fetchDiscussion(spy, CFG, bad)).error, /reference/i);
  }
  assert.equal(called, false);
});

const pos = (over = {}) => ({ position_type: "text", new_path: "src/a.js", old_path: "src/a.js", new_line: 21, old_line: null, head_sha: "h1", ...over });

test("fetchDiscussion: a top-level diff comment says where in the diff it is; replies and plain notes do not", async () => {
  const { exec } = world([
    disc(1, note(1, "plain", hour(1))),
    disc(2, note(2, "on a line", hour(2), { position: pos() }), note(3, "reply", hour(2, 5), { position: pos() })),
    disc(3, note(4, "on an old line", hour(3), { position: pos({ new_line: null, old_line: 7 }) })),
    disc(4, note(5, "on the file", hour(4), { position: pos({ new_line: null, old_line: null }) })),
  ]);
  const r = await fetchDiscussion(exec, CFG, REF);
  const at = (id) => r.lines.find((l) => l.id === String(id)).at;
  assert.equal("at" in r.lines.find((l) => l.id === "1"), false);
  assert.deepEqual(at(2), { path: "src/a.js", line: 21, side: "new", sha: "h1" });
  assert.equal("at" in r.lines.find((l) => l.id === "3"), false);
  assert.deepEqual(at(4), { path: "src/a.js", line: 7, side: "old", sha: "h1" });
  assert.deepEqual(at(5), { path: "src/a.js", line: null, side: "new", sha: "h1" });
});

test("fetchDiscussion returns what the Conversation tab needs of the merge request: its page, newest commit and pipeline", async () => {
  const mr = { ...ITEM, web_url: "https://gl.example/g/p/-/merge_requests/471", diff_refs: { head_sha: "h1" }, head_pipeline: { id: 5, project_id: 2, status: "failed", web_url: "https://gl.example/g/p/-/pipelines/5" } };
  const r = await fetchDiscussion(world([], { item: mr }).exec, CFG, REF);
  assert.deepEqual(r.mr, { webUrl: "https://gl.example/g/p/-/merge_requests/471", headSha: "h1", pipeline: { status: "failed", webUrl: "https://gl.example/g/p/-/pipelines/5" } });
  const bare = await fetchDiscussion(world([], { item: ITEM }).exec, CFG, REF);
  assert.deepEqual(bare.mr, { webUrl: null, headSha: null, pipeline: null });
  const issue = await fetchDiscussion(world([], { item: ITEM }).exec, CFG, { ...REF, kind: "issues" });
  assert.equal("mr" in issue, false);
});
