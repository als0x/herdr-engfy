import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff, codeWidth, statusKind, statusWord, groupStages, tailLog, logTone, fmtDuration, findRow, refreshWanted, autoOpen } from "../mod/mr.js";

const D = (...lines) => lines.join("\n") + "\n";

test("parseDiff reads a hunk by the counts of its header", () => {
  const r = parseDiff(D("@@ -18,3 +18,4 @@ fn", " a", "-b", "+c", "+d", " e"));
  assert.deepEqual(r.rows, [
    { t: "h", o: null, n: null, text: "@@ -18,3 +18,4 @@ fn" },
    { t: "c", o: 18, n: 18, text: "a" },
    { t: "d", o: 19, n: null, text: "b" },
    { t: "a", o: null, n: 19, text: "c" },
    { t: "a", o: null, n: 20, text: "d" },
    { t: "c", o: 20, n: 21, text: "e" },
  ]);
  assert.equal(r.adds, 2);
  assert.equal(r.dels, 1);
  assert.equal(r.cut, 0);
});

test("parseDiff: a missing count is 1, and a trailing newline adds no row", () => {
  const r = parseDiff("@@ -1 +1 @@\n-x\n+y\n");
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.rows[2], { t: "a", o: null, n: 1, text: "y" });
});

test("parseDiff: an empty line inside a hunk is context, one past the counts is ignored", () => {
  const r = parseDiff("@@ -1,3 +1,3 @@\n a\n\n c\n\n\n");
  assert.deepEqual(r.rows.map((x) => [x.t, x.o, x.n, x.text]), [["h", null, null, "@@ -1,3 +1,3 @@"], ["c", 1, 1, "a"], ["c", 2, 2, ""], ["c", 3, 3, "c"]]);
});

test("parseDiff ignores what comes before the first hunk and a no-newline marker", () => {
  const r = parseDiff("--- a/x\n+++ b/x\nBinary files differ\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n");
  assert.deepEqual(r.rows.map((x) => x.t), ["h", "d", "a"]);
});

test("parseDiff: +++ and --- inside a hunk are content, CRLF is accepted", () => {
  const r = parseDiff("@@ -1 +1 @@\r\n--- gone\r\n+++ new\r\n");
  assert.deepEqual(r.rows.slice(1).map((x) => [x.t, x.text]), [["d", "-- gone"], ["a", "++ new"]]);
  assert.equal(r.adds, 1);
});

test("parseDiff: an empty diff, a deletion and a new file", () => {
  assert.deepEqual(parseDiff(""), { rows: [], adds: 0, dels: 0, cut: 0 });
  const del = parseDiff("@@ -1,2 +0,0 @@\n-a\n-b\n");
  assert.equal(del.dels, 2);
  assert.equal(del.rows[2].o, 2);
  const add = parseDiff("@@ -0,0 +1,2 @@\n+a\n+b\n");
  assert.equal(add.adds, 2);
});

test("parseDiff keeps maxRows rows, counts the rest, and cuts long text", () => {
  const body = Array.from({ length: 10 }, (_, i) => "+l" + i).join("\n");
  const r = parseDiff("@@ -0,0 +1,10 @@\n" + body + "\n", 4);
  assert.equal(r.rows.length, 4);
  assert.equal(r.cut, 7); // 11 rows in all
  assert.equal(r.adds, 10);
  assert.equal(parseDiff("@@ -0,0 +1 @@\n+" + "x".repeat(500) + "\n").rows[1].text.length, 400);
});

test("statusKind", () => {
  const k = (s, a) => statusKind(s, a);
  assert.equal(k("success"), "ok");
  assert.equal(k("failed"), "fail");
  assert.equal(k("failed", true), "warn");
  for (const s of ["running", "canceling"]) assert.equal(k(s), "run", s);
  for (const s of ["pending", "created", "waiting_for_resource", "preparing", "scheduled", "nonsense"]) assert.equal(k(s), "wait", s);
  assert.equal(k("manual"), "manual");
  for (const s of ["skipped", "canceled"]) assert.equal(k(s), "skip", s);
});

const J = (id, name, stage, status = "success", extra = {}) => ({ id, name, stage, status, duration: 10, allow_failure: false, web_url: "https://g.example/j/" + id, ...extra });

test("statusWord says a status the way GitLab does", () => {
  const w = (s, a) => statusWord(s, a);
  assert.deepEqual(["success", "failed", "running", "pending", "created", "manual", "skipped", "canceled", "whatever"].map((s) => w(s)),
    ["passed", "failed", "running", "waiting", "waiting", "manual", "skipped", "canceled", "waiting"]);
  assert.equal(w("failed", true), "failed (allowed)");
});

test("groupStages orders stages by their lowest job id and keeps the newest attempt of a job", () => {
  const stages = groupStages([J(9, "build", "build"), J(1, "build", "build", "failed"), J(5, "unit", "test"), J(6, "lint", "test", "failed", { allow_failure: true })]);
  assert.deepEqual(stages.map((s) => s.name), ["build", "test"]); // build's first attempt is id 1, though its shown job is 9
  assert.deepEqual(stages[0].jobs.map((j) => j.id), [9]);
  assert.deepEqual(stages[1].jobs.map((j) => [j.name, j.allowFailure]), [["unit", false], ["lint", true]]);
  assert.equal(stages[1].jobs[0].webUrl, "https://g.example/j/5");
});

test("groupStages: a url that is not http(s) is dropped, bridges are jobs with the downstream status", () => {
  const stages = groupStages([J(1, "a", "s1", "success", { web_url: "javascript:alert(1)" })], [{ id: 2, name: "child", stage: "s2", status: "success", downstream_pipeline: { status: "failed", web_url: "https://g.example/p/7" } }]);
  assert.equal(stages[0].jobs[0].webUrl, null);
  const b = stages[1].jobs[0];
  assert.deepEqual([b.bridge, b.status, b.webUrl], [true, "failed", "https://g.example/p/7"]);
});

test("tailLog strips colours, keeps the last line of a rewritten one, drops section markers and trailing blanks", () => {
  const raw = "section_start:1:prep\r\u001b[0K\u001b[36;1mPreparing\u001b[0;m\nprogress 10%\rprogress 100%\nsection_end:1:prep\r\u001b[0K\nok\n\n\n";
  assert.deepEqual(tailLog(raw), ["Preparing", "progress 100%", "ok"]);
});

test("tailLog keeps the last n lines, cuts long lines and can drop a first line that may be cut", () => {
  const raw = Array.from({ length: 30 }, (_, i) => "l" + i).join("\n");
  assert.equal(tailLog(raw).length, 12);
  assert.equal(tailLog(raw).at(-1), "l29");
  assert.equal(tailLog("x".repeat(500))[0].length, 300);
  assert.deepEqual(tailLog("half-li\nwhole\nline", 12, true), ["whole", "line"]);
  assert.deepEqual(tailLog(""), []);
});

test("logTone: dim before err, err before ok", () => {
  assert.equal(logTone("$ npm test"), "dim");
  assert.equal(logTone("$ echo error"), "dim");
  assert.equal(logTone("ERROR: Job failed: exit code 1"), "err");
  assert.equal(logTone("✖ rounds"), "err");
  assert.equal(logTone("✔ passed but failed"), "err");
  assert.equal(logTone("✔ applies"), "ok");
  assert.equal(logTone("Job succeeded"), "ok");
  assert.equal(logTone("plain text"), "plain");
});

test("fmtDuration", () => {
  assert.equal(fmtDuration(41), "41 s");
  assert.equal(fmtDuration(41.4), "41 s");
  assert.equal(fmtDuration(59.6), "1m 00s");
  assert.equal(fmtDuration(65), "1m 05s");
  assert.equal(fmtDuration(3700), "1h 01m");
  for (const v of [null, undefined, NaN, -1]) assert.equal(fmtDuration(v), "—");
});

const FILES = [{ path: "a.js", state: "ok", rows: [{ t: "h", o: null, n: null, text: "@@" }, { t: "d", o: 20, n: null, text: "x" }, { t: "a", o: null, n: 20, text: "y" }] }, { path: "big.sql", state: "large", rows: [] }];

test("findRow", () => {
  assert.deepEqual(findRow(FILES, { path: "a.js", line: 20, side: "new", sha: "h1" }, "h1"), { path: "a.js", index: 2 });
  assert.deepEqual(findRow(FILES, { path: "a.js", line: 20, side: "old", sha: "h1" }, "h1"), { path: "a.js", index: 1 });
  assert.deepEqual(findRow(FILES, { path: "a.js", line: 99, side: "new", sha: "h1" }, "h1"), { reason: "missing" });
  assert.deepEqual(findRow(FILES, { path: "zzz.js", line: 1, side: "new", sha: "h1" }, "h1"), { reason: "missing" });
  assert.deepEqual(findRow(FILES, { path: "big.sql", line: 1, side: "new", sha: "h1" }, "h1"), { reason: "missing" });
  assert.deepEqual(findRow(FILES, { path: "a.js", line: 20, side: "new", sha: "old1" }, "h1"), { reason: "outdated" });
  assert.deepEqual(findRow(FILES, { path: "a.js", line: 20, side: "new", sha: "old1" }, null), { path: "a.js", index: 2 });
  assert.deepEqual(findRow(FILES, { path: "a.js", line: null, side: "new", sha: "h1" }, "h1"), { reason: "file", path: "a.js" });
  assert.deepEqual(findRow(FILES, null, "h1"), { reason: "missing" });
});

test("refreshWanted only while the pipeline tab shows an unfinished pipeline, for at most 30 minutes", () => {
  const ci = (status) => ({ pipeline: { status } });
  for (const s of ["running", "pending", "created", "waiting_for_resource", "preparing", "scheduled"]) assert.equal(refreshWanted(ci(s), "ci", 1000), true, s);
  for (const s of ["success", "failed", "canceled", "skipped", "manual"]) assert.equal(refreshWanted(ci(s), "ci", 1000), false, s);
  assert.equal(refreshWanted(ci("running"), "chat", 1000), false);
  assert.equal(refreshWanted(ci("running"), "ci", 31 * 60_000), false);
  assert.equal(refreshWanted({ pipeline: null }, "ci", 0), false);
  assert.equal(refreshWanted(null, "ci", 0), false);
});

test("autoOpen picks the first failed job that may not fail, once", () => {
  const stages = groupStages([J(1, "a", "s1"), J(2, "b", "s1", "failed", { allow_failure: true }), J(3, "c", "s2", "failed"), J(4, "d", "s2", "failed")], [{ id: 5, name: "br", stage: "s3", status: "failed" }]);
  assert.equal(autoOpen(stages, new Set()), 3);
  assert.equal(autoOpen(stages, new Set([3])), 4);
  assert.equal(autoOpen(stages, new Set([3, 4])), null);
});

// ---- fetchers ----
import { fetchChanges, fetchPipeline, fetchTrace } from "../mod/mr.js";
import { glabText } from "../mod/gitlab.js";

const CFG = { gitlab: { host: "gl.example" } };
const REF = { project: 7, kind: "merge_requests", iid: 12, note: null };

/** A fake exec: routes by the API path; `glab api <path>` and `bash -c … _ <path>` are both understood. */
function fake(routes) {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    const path = cmd === "bash" ? args[5] : args[1];
    const hit = routes[path];
    if (hit instanceof Error) throw hit;
    if (hit === undefined) return { code: 1, stdout: "", stderr: "404 Not Found: " + path };
    if (typeof hit === "object" && hit !== null && "code" in hit) return hit;
    return { code: 0, stdout: typeof hit === "string" ? hit : JSON.stringify(hit), stderr: "" };
  };
  return { exec, calls };
}

const FILE = (over = {}) => ({ old_path: "a.js", new_path: "a.js", a_mode: "100644", b_mode: "100644", diff: "@@ -1 +1 @@\n-x\n+y\n", new_file: false, renamed_file: false, deleted_file: false, too_large: false, collapsed: false, generated_file: false, ...over });

test("fetchChanges: kinds, states and counts come from the flags and the diff", async () => {
  const { exec, calls } = fake({
    "projects/7/merge_requests/12/diffs?per_page=31": [
      FILE(), FILE({ new_path: "n.js", old_path: "n.js", new_file: true, diff: "@@ -0,0 +1 @@\n+a\n" }),
      FILE({ new_path: "d.js", old_path: "d.js", deleted_file: true, diff: "@@ -1 +0,0 @@\n-a\n" }),
      FILE({ new_path: "r2.js", old_path: "r1.js", renamed_file: true, diff: "" }),
      FILE({ new_path: "big.sql", old_path: "big.sql", too_large: true, diff: "" }),
      FILE({ new_path: "lock.json", old_path: "lock.json", generated_file: true }),
      FILE({ new_path: "x.sh", old_path: "x.sh", b_mode: "100755", diff: "" }),
    ],
  });
  const r = await fetchChanges(exec, CFG, REF);
  assert.deepEqual(calls[0], ["glab", "api", "projects/7/merge_requests/12/diffs?per_page=31", "--hostname", "gl.example"]);
  assert.deepEqual(r.files.map((f) => [f.path, f.kind, f.state, f.adds, f.dels, f.mode]), [
    ["a.js", "M", "ok", 1, 1, false], ["n.js", "A", "ok", 1, 0, false], ["d.js", "D", "ok", 0, 1, false],
    ["r2.js", "R", "ok", 0, 0, false], ["big.sql", "M", "large", 0, 0, false], ["lock.json", "M", "generated", 1, 1, false], ["x.sh", "M", "ok", 0, 0, true],
  ]);
  assert.equal(r.files[3].oldPath, "r1.js");
  assert.equal(r.files[4].rows.length, 0);
  assert.equal(r.files[0].rows.length, 3);
  assert.equal(r.more, false);
});

test("fetchChanges keeps 30 files and says there are more", async () => {
  const many = Array.from({ length: 31 }, (_, i) => FILE({ new_path: "f" + i, old_path: "f" + i }));
  const r = await fetchChanges(fake({ "projects/7/merge_requests/12/diffs?per_page=31": many }).exec, CFG, REF);
  assert.equal(r.files.length, 30);
  assert.equal(r.more, true);
});

test("fetchChanges explains the errors a reader can act on", async () => {
  const big = await fetchChanges(fake({ "projects/7/merge_requests/12/diffs?per_page=31": "[{\"diff\":\"cut off" }).exec, CFG, REF);
  assert.match(big.error, /too large to load here/);
  const old = await fetchChanges(fake({}).exec, CFG, REF);
  assert.match(old.error, /15\.7/);
  const down = await fetchChanges(fake({ "projects/7/merge_requests/12/diffs?per_page=31": { code: 1, stdout: "", stderr: "401 Unauthorized" } }).exec, CFG, REF);
  assert.equal(down.error, "401 Unauthorized");
  const thrown = await fetchChanges(fake({ "projects/7/merge_requests/12/diffs?per_page=31": new Error("boom") }).exec, CFG, REF);
  assert.match(thrown.error, /could not be run: boom/);
});

test("fetchChanges refuses a reference that is not a merge request of plain ids, before running anything", async () => {
  for (const bad of [null, { project: 7, kind: "issues", iid: 1 }, { project: "7", kind: "merge_requests", iid: 1 }, { project: 7, kind: "merge_requests", iid: 1.5 }, { project: 7, kind: "merge_requests", iid: "1/../x" }]) {
    const { exec, calls } = fake({});
    assert.match((await fetchChanges(exec, CFG, bad)).error, /invalid/i, JSON.stringify(bad));
    assert.equal(calls.length, 0);
  }
});

const MR = (hp) => ({ web_url: "https://gl.example/g/p/-/merge_requests/12", head_pipeline: hp });
const PIPE = { id: 55, status: "failed", ref: "fix/x", sha: "a3f9c21deadbeef", duration: 127, web_url: "https://gl.example/g/p/-/pipelines/55", finished_at: "2026-12-18T01:00:00Z", created_at: "2026-12-18T00:50:00Z" };

test("fetchPipeline reads the head pipeline of the MR, its jobs (all attempts, all pages) and its bridges", async () => {
  const { exec, calls } = fake({
    "projects/7/merge_requests/12": MR({ id: 55, project_id: 9, status: "failed", web_url: "x" }),
    "projects/9/pipelines/55": PIPE,
    "projects/9/pipelines/55/jobs?per_page=100&include_retried=true": [J(3, "unit", "test", "failed"), J(1, "build", "build")],
    "projects/9/pipelines/55/bridges?per_page=100": [{ id: 2, name: "child", stage: "build", status: "success", downstream_pipeline: { status: "success", web_url: "https://gl.example/c" } }],
  });
  const r = await fetchPipeline(exec, CFG, REF);
  const paths = calls.map((c) => c[2]);
  assert.deepEqual(paths.slice(0, 1), ["projects/7/merge_requests/12"]);
  assert.ok(paths.includes("projects/9/pipelines/55/jobs?per_page=100&include_retried=true"));
  assert.ok(calls.some((c) => c.includes("--paginate") && c[2].includes("/jobs")));
  assert.deepEqual([r.pipeline.id, r.pipeline.status, r.pipeline.sha7, r.pipeline.duration, r.pipeline.ref], [55, "failed", "a3f9c21", 127, "fix/x"]);
  assert.equal(r.pipeline.at, Date.parse("2026-12-18T01:00:00Z"));
  assert.deepEqual(r.stages.map((s) => [s.name, s.jobs.map((j) => j.name)]), [["build", ["build", "child"]], ["test", ["unit"]]]);
  assert.equal(r.webUrl, "https://gl.example/g/p/-/merge_requests/12");
  assert.equal(r.projectId, 9); // the pipeline's project: a fork's, for a fork's merge request; its jobs' logs live there
});

test("fetchPipeline: no head pipeline is not an error; a broken bridges call does not fail it; bad ids stop it", async () => {
  const none = await fetchPipeline(fake({ "projects/7/merge_requests/12": MR(null) }).exec, CFG, REF);
  assert.deepEqual([none.pipeline, none.stages], [null, []]);
  const noBridges = await fetchPipeline(fake({
    "projects/7/merge_requests/12": MR({ id: 55, project_id: 9 }),
    "projects/9/pipelines/55": PIPE,
    "projects/9/pipelines/55/jobs?per_page=100&include_retried=true": [J(1, "build", "build")],
  }).exec, CFG, REF);
  assert.equal(noBridges.stages.length, 1);
  for (const hp of [{ id: "55/../x", project_id: 9 }, { id: 55, project_id: "9" }, { id: -1, project_id: 9 }]) {
    const { exec, calls } = fake({ "projects/7/merge_requests/12": MR(hp) });
    assert.match((await fetchPipeline(exec, CFG, REF)).error, /unexpected/i);
    assert.equal(calls.length, 1);
  }
});

test("glabText runs glab through bash with pipefail and keeps only the end of a long log", async () => {
  const { exec, calls } = fake({ "projects/7/jobs/3/trace": "log text" });
  const r = await glabText(exec, CFG, "projects/7/jobs/3/trace", 1000);
  assert.deepEqual(r, { text: "log text", cutStart: false });
  assert.equal(calls[0][0], "bash");
  assert.deepEqual(calls[0].slice(1, 3), ["-o", "pipefail"]);
  assert.match(calls[0][4], /glab api "\$1".*tail -c 1000/);
  assert.deepEqual(calls[0].slice(5), ["_", "projects/7/jobs/3/trace", "--hostname", "gl.example"]);
  const full = await glabText(fake({ p: "x".repeat(1000) }).exec, {}, "p", 1000);
  assert.equal(full.cutStart, true);
  assert.deepEqual((await glabText(fake({ p: "" }).exec, {}, "p")), { text: "", cutStart: false });
  assert.match((await glabText(fake({ p: { code: 2, stdout: "", stderr: "403 Forbidden" } }).exec, {}, "p")).error, /403 Forbidden/);
  assert.match((await glabText(fake({ p: { code: 2, stdout: "", stderr: "" } }).exec, {}, "p")).error, /exited with code 2/);
  assert.match((await glabText(fake({ p: new Error("x") }).exec, {}, "p")).error, /could not be run: x/);
});

test("fetchTrace returns the readable end of a job log and refuses ids that are not plain", async () => {
  const raw = "start\n\u001b[32mok\u001b[0m\n";
  const r = await fetchTrace(fake({ "projects/9/jobs/3/trace": raw }).exec, CFG, 9, 3);
  assert.deepEqual(r, { lines: ["start", "ok"] });
  assert.deepEqual(await fetchTrace(fake({ "projects/9/jobs/3/trace": "" }).exec, CFG, 9, 3), { lines: [] });
  for (const [p, j] of [[9, "3/../x"], ["9", 3], [9, 0], [0, 3]]) {
    const { exec, calls } = fake({});
    assert.match((await fetchTrace(exec, CFG, p, j)).error, /invalid/i);
    assert.equal(calls.length, 0);
  }
});

test("glabText needs no TextEncoder (the mod runtime has none) and counts the bytes of multibyte text", async () => {
  const saved = globalThis.TextEncoder;
  globalThis.TextEncoder = undefined;
  try {
    const r = await glabText(fake({ p: "é".repeat(500) }).exec, {}, "p", 1000); // 500 characters, 1000 bytes: the tail -c limit was reached
    assert.deepEqual(r, { text: "é".repeat(500), cutStart: true });
    const short = await glabText(fake({ p: "é".repeat(499) }).exec, {}, "p", 1000);
    assert.equal(short.cutStart, false);
  } finally {
    globalThis.TextEncoder = saved;
  }
});

test("tailLog drops the timestamp and stream prefix GitLab puts on each line, and the section markers behind it", () => {
  const raw = [
    "2026-12-15T08:14:30.635524Z 00O+section_start:1797322470:archive_cache\r\u001b[0K\u001b[36;1mSaving cache\u001b[0;m",
    "2026-12-15T08:14:30.753414Z 01E Creating cache x...",
    "2026-12-15T08:14:32.159225Z 00O section_end:1797322472:archive_cache\r\u001b[0K",
    "2026-12-15T08:14:32.257377Z 00O Job succeeded",
    "plain line without a prefix",
  ].join("\n");
  assert.deepEqual(tailLog(raw), ["Saving cache", "Creating cache x...", "Job succeeded", "plain line without a prefix"]);
});

test("codeWidth is the width of the widest row, so a long line can be scrolled to", () => {
  const rows = [{ text: "short" }, { text: "x".repeat(100) }, { text: "mid".repeat(5) }];
  assert.equal(codeWidth(rows), Math.ceil(100 * 7.3));
});

test("codeWidth counts a wide character twice and a tab as four", () => {
  assert.equal(codeWidth([{ text: "日本語" }]), Math.ceil(6 * 7.3));
  assert.equal(codeWidth([{ text: "\ta" }]), Math.ceil(5 * 7.3));
});

test("codeWidth of no rows is 0", () => {
  assert.equal(codeWidth([]), 0);
});
