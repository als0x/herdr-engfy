import { test } from "node:test";
import assert from "node:assert/strict";
import { MrTabs } from "../mod/mrtabs.js";

const REF = { project: 7, kind: "merge_requests", iid: 12, note: null };
const FILE = (path, diff = "@@ -1 +1 @@\n-x\n+y\n") => ({ old_path: path, new_path: path, a_mode: "100644", b_mode: "100644", diff, new_file: false, renamed_file: false, deleted_file: false, too_large: false, collapsed: false, generated_file: false });
const JOB = (id, name, stage, status, extra = {}) => ({ id, name, stage, status, duration: 3, allow_failure: false, web_url: "https://g.example/j/" + id, ...extra });

/** A world: `routes` answer by API path; `state.pipeline` and `state.jobs` can change between calls. */
function world() {
  const state = {
    files: [FILE("a.js", "@@ -18,3 +18,3 @@\n a\n-b\n+c\n d\n"), FILE("b.js")],
    pipeline: { id: 55, status: "running" },
    jobs: [JOB(1, "build", "build", "success"), JOB(2, "unit", "test", "failed"), JOB(3, "lint", "test", "failed", { allow_failure: true })],
    calls: [],
  };
  const exec = async (cmd, args) => {
    const path = cmd === "bash" ? args[5] : args[1];
    state.calls.push(path);
    const ok = (x) => ({ code: 0, stdout: typeof x === "string" ? x : JSON.stringify(x), stderr: "" });
    if (path.includes("/diffs")) return ok(state.files);
    if (path === "projects/7/merge_requests/12") return ok({ web_url: "https://g.example/mr/12", head_pipeline: { id: 55, project_id: 9, status: state.pipeline.status } });
    if (path === "projects/9/pipelines/55") return ok({ id: 55, status: state.pipeline.status, ref: "x", sha: "abcdef123", duration: 5, web_url: "https://g.example/p/55" });
    if (path.includes("/jobs?")) return ok(state.jobs);
    if (path.includes("/bridges")) return ok([]);
    if (path.endsWith("/trace")) return ok("line one\nERROR: boom\n");
    return { code: 1, stdout: "", stderr: "404 " + path };
  };
  return { exec, state };
}

function harness() {
  const w = world();
  const tabs = new MrTabs({ run: w.exec, config: async () => ({ gitlab: { host: "" } }), ref: REF, scrolls: { chat: "s0", changes: "s1", ci: "s2" } });
  const timers = [];
  const cx = {
    notify() {},
    spawn(fn) { const p = fn(cx); return { cancel() {}, p }; },
    timer: { every(ms, handler) { const t = { ms, handler, cancelled: false, cancel() { t.cancelled = true; } }; timers.push(t); return t; } },
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { tabs, cx, timers, settle, ...w };
}
const count = (calls, part) => calls.filter((c) => c.includes(part)).length;

test("the Changes tab is fetched once, on first use, and selects the first file", async () => {
  const h = harness();
  assert.equal(h.state.calls.length, 0);
  h.tabs.setTab("changes", h.cx);
  assert.equal(h.tabs.changes.state, "loading");
  await h.settle();
  assert.equal(h.tabs.changes.state, "ok");
  assert.equal(h.tabs.selected, "a.js");
  h.tabs.setTab("chat", h.cx);
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/diffs"), 1);
});

test("the Pipeline tab fetches, keeps a 10 s refresh while it is shown and an unfinished pipeline lasts, and stops on leaving", async () => {
  const h = harness();
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  assert.equal(h.tabs.ci.state, "ok");
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, 10_000);
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "merge_requests/12"), 2, "a tick refetched");
  h.state.pipeline.status = "success";
  h.timers[0].handler(h.cx);
  await h.settle();
  h.timers[0].handler(h.cx); // settled: this one stops the timer
  assert.equal(h.timers[0].cancelled, true);
  const calls = h.state.calls.length;
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(h.state.calls.length, calls);
});

test("leaving the tab and closing stop the timer; a late answer after close changes nothing", async () => {
  const h = harness();
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  h.tabs.setTab("chat", h.cx);
  assert.equal(h.timers[0].cancelled, true);
  const h2 = harness();
  h2.tabs.setTab("ci", h2.cx); // the fetch is in flight
  h2.tabs.close();
  await h2.settle();
  assert.equal(h2.tabs.ci.state, "loading");
  assert.equal(h2.timers.length === 0 || h2.timers[0].cancelled, true);
});

test("a tick does not stack a fetch on one in flight, and keeps the old data when a refresh fails", async () => {
  const h = harness();
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  const before = h.state.calls.length;
  h.tabs.inFlight = true;
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(h.state.calls.length, before);
  h.tabs.inFlight = false;
  const keep = h.tabs.ci.pipeline;
  const real = h.state.jobs;
  h.state.jobs = "not json";
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(h.tabs.ci.state, "ok");
  assert.equal(h.tabs.ci.pipeline, keep);
  assert.ok(h.tabs.ci.refreshError);
  h.state.jobs = real;
});

test("the first failed job opens by itself once; its log is read, and the job allowed to fail stays closed", async () => {
  const h = harness();
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  assert.equal(h.tabs.openJobs.get(2), true);
  assert.equal(h.tabs.openJobs.has(3), false);
  assert.equal(h.tabs.traces.get(2).state, "ok");
  assert.deepEqual(h.tabs.traces.get(2).lines, ["line one", "ERROR: boom"]);
  assert.equal(count(h.state.calls, "/jobs/2/trace"), 1);
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/2/trace"), 1, "a refresh does not read a finished job's log again");
  assert.equal(h.tabs.openJobs.has(3), false, "and does not open another failed job");
});

test("a job is opened and closed by hand; its log is fetched at the first open only; a waiting job has no log", async () => {
  const h = harness();
  h.state.jobs.push(JOB(4, "deploy", "deploy", "manual"));
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  const job = (id) => h.tabs.ci.stages.flatMap((s) => s.jobs).find((j) => j.id === id);
  h.tabs.toggleJob(job(1), h.cx);
  await h.settle();
  h.tabs.toggleJob(job(1), h.cx);
  h.tabs.toggleJob(job(1), h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/1/trace"), 1);
  h.tabs.toggleJob(job(4), h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/4/trace"), 0);
});

const AT = (over = {}) => ({ path: "a.js", line: 19, side: "new", sha: "h1", ...over });

test("a chip jumps to the diff: it fetches the Changes first, then selects the file, raises the row limit and marks the row", async () => {
  const h = harness();
  h.tabs.jump(AT(), "h1", h.cx);
  assert.equal(h.tabs.tab, "changes");
  assert.equal(h.tabs.selected, null);
  await h.settle();
  assert.equal(h.tabs.selected, "a.js");
  assert.deepEqual(h.tabs.mark, { path: "a.js", index: 3 }); // header, context 18, deleted 19, added 19: new line 19 is the added row
  assert.equal(h.tabs.limit("a.js"), 300);
  h.tabs.selectFile("b.js");
  assert.equal(h.tabs.mark, null);
});

test("a jump to a row beyond the shown ones raises the limit to the page that holds it", async () => {
  const h = harness();
  const body = Array.from({ length: 700 }, (_, i) => "+l" + i).join("\n");
  h.state.files = [FILE("big.js", "@@ -0,0 +1,700 @@\n" + body + "\n")];
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  h.tabs.jump(AT({ path: "big.js", line: 650 }), null, h.cx);
  assert.equal(h.tabs.limit("big.js"), 900); // row index 650 is in the third page of 300
  assert.equal(h.tabs.mark.index, 650);
});

test("chip states: outdated needs no fetch, a row that is not in the diff is missing, otherwise ok", async () => {
  const h = harness();
  const line = (at) => ({ id: "1", at });
  assert.deepEqual(h.tabs.chip(line(AT({ sha: "old" })), "h1"), { label: "a.js:19", state: "outdated" });
  assert.deepEqual(h.tabs.chip(line(AT()), "h1"), { label: "a.js:19", state: "ok" }, "not loaded yet: assume it is there");
  assert.equal(h.tabs.chip({ id: "2" }, "h1"), null);
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  assert.equal(h.tabs.chip(line(AT({ line: 999 })), "h1").state, "missing");
  assert.equal(h.tabs.chip(line(AT({ line: null })), "h1").label, "a.js");
  assert.equal(h.tabs.chip(line(AT({ path: "src/deep/x.js", line: 2 })), "h1").label, "x.js:2");
});

test("comments are put under their row with their replies; an outdated one is left out", async () => {
  const h = harness();
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  const lines = [
    { id: "1", at: AT(), depth: 0, md: "top" }, { id: "2", depth: 1, md: "reply" },
    { id: "3", at: AT({ sha: "old" }), depth: 0, md: "outdated" }, { id: "4", depth: 0, md: "plain" },
  ];
  const map = h.tabs.commentIndex(lines, "h1");
  assert.deepEqual(map.get("a.js\u00003").map((l) => l.id), ["1", "2"]);
  assert.equal(map.size, 1);
});

test("view assembles what the screens draw: counts, the strip, the selected file's rows with its comments, stages with logs", async () => {
  const h = harness();
  h.tabs.setTab("changes", h.cx);
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  const lines = [{ id: "r", root: true }, { id: "1", at: AT(), depth: 0, md: "top" }];
  const v = h.tabs.view(lines, { webUrl: "https://g.example/mr/12", headSha: "h1", pipeline: { status: "failed", webUrl: null } });
  assert.deepEqual([v.commentCount, v.fileCount, v.dot, v.strip.text], [1, 2, "run", "Pipeline running"]);
  assert.deepEqual(v.changes.summary, { files: 2, adds: 2, dels: 2 });
  assert.equal(v.changes.current.path, "a.js");
  assert.equal(v.changes.current.comments(3).length, 1);
  assert.equal(v.changes.current.comments(1).length, 0);
  assert.equal(v.changes.diffsUrl, "https://g.example/mr/12/diffs");
  assert.deepEqual(v.ci.stages.map((s) => s.name), ["build", "test"]);
  const unit = v.ci.stages[1].jobs.find((j) => j.name === "unit");
  assert.deepEqual([unit.kind, unit.open, unit.log.lines.at(-1)], ["fail", true, { text: "ERROR: boom", tone: "err" }]);
  assert.equal(h.tabs.view([], null).changes.diffsUrl, "https://g.example/mr/12/diffs"); // from the loaded pipeline's merge request
});

// ---- found by the code review ----
const viewJob = (h, name) => h.tabs.view([], null).ci.stages.flatMap((s) => s.jobs).find((j) => j.name === name);

test("review 1: opening a job through what the view hands the screen loads its log", async () => {
  const h = harness();
  h.state.jobs.push(JOB(5, "e2e", "test", "success"));
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  const v = h.tabs.view([], null);
  v.toggleJob(viewJob(h, "e2e"), h.cx); // the view's job has no status field: the real one must be looked up
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/5/trace"), 1);
  assert.equal(viewJob(h, "e2e").log.state, "ok");
});

test("review 2: a job that has not started is not clickable and never shows a spinner", async () => {
  const h = harness();
  h.state.jobs.push(JOB(4, "deploy", "deploy", "manual"));
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  assert.equal(viewJob(h, "deploy").logged, false);
  assert.equal(viewJob(h, "unit").logged, true);
  h.tabs.view([], null).toggleJob(viewJob(h, "deploy"), h.cx);
  assert.equal(viewJob(h, "deploy").open, false);
});

test("review 3: the log of a job that finished since the last refresh is read once more", async () => {
  const h = harness();
  h.state.jobs = [JOB(1, "build", "build", "running")];
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  h.tabs.view([], null).toggleJob(viewJob(h, "build"), h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/1/trace"), 1);
  h.state.jobs = [JOB(1, "build", "build", "failed")];
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/1/trace"), 2, "it was running when read, it is failed now");
  h.timers[0].handler(h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/1/trace"), 2, "and once is enough");
});

test("review 4: a refresh that fails keeps the lines already read, and a log is not fetched twice at once", async () => {
  const h = harness();
  h.state.jobs = [JOB(1, "build", "build", "running")];
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  h.tabs.view([], null).toggleJob(viewJob(h, "build"), h.cx);
  await h.settle();
  const raw = h.tabs.ci.stages[0].jobs[0];
  h.tabs.loadTrace(raw, h.cx, true);
  h.tabs.loadTrace(raw, h.cx, true);
  await h.settle();
  assert.equal(count(h.state.calls, "/jobs/1/trace"), 2, "the second of two at once was dropped");
  const real = h.exec;
  h.tabs.d.run = async (cmd, args) => (args.some((a) => String(a).endsWith("/trace")) ? { code: 1, stdout: "", stderr: "boom" } : real(cmd, args));
  h.tabs.loadTrace(raw, h.cx, true);
  await h.settle();
  assert.equal(viewJob(h, "build").log.state, "ok");
  assert.deepEqual(viewJob(h, "build").log.lines.at(-1).text, "ERROR: boom");
});

test("review 5: a tab that failed loads again when entered, and the pipeline is refreshed at once on entering", async () => {
  const h = harness();
  h.state.files = "not json";
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  assert.equal(h.tabs.changes.state, "error");
  h.state.files = [FILE("a.js")];
  h.tabs.setTab("chat", h.cx);
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  assert.equal(h.tabs.changes.state, "ok");
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  h.tabs.setTab("chat", h.cx);
  const before = count(h.state.calls, "merge_requests/12");
  h.tabs.setTab("ci", h.cx);
  await h.settle();
  assert.equal(count(h.state.calls, "merge_requests/12"), before + 1, "no waiting for the first tick");
});

test("review 6: a comment on a generated file's row is found, its rows being shown", async () => {
  const h = harness();
  h.state.files = [{ ...FILE("yarn.lock", "@@ -1 +1 @@\n-a\n+b\n"), generated_file: true }];
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  assert.equal(h.tabs.changes.files[0].state, "generated");
  assert.equal(h.tabs.chip({ at: AT({ path: "yarn.lock", line: 1 }) }, "h1").state, "ok");
});

test("review 9 and 10: the comment count counts comments, and a jump that finds nothing clears the old mark", async () => {
  const h = harness();
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  const lines = [{ id: "1", at: AT(), depth: 0, md: "a" }, { id: "2", at: AT(), depth: 0, md: "b" }, { id: "3", depth: 1, md: "reply" }];
  assert.equal(h.tabs.view(lines, { headSha: "h1" }).changes.current.commentCount, 2);
  h.tabs.jump(AT(), "h1", h.cx);
  assert.ok(h.tabs.mark);
  h.tabs.jump(AT({ line: 999 }), "h1", h.cx);
  assert.equal(h.tabs.mark, null);
});

test("review 8: a jump asks the diff to scroll to the row (counting the comment blocks above it); choosing a file asks for the top; each request is made twice", async () => {
  const h = harness();
  h.tabs.setTab("changes", h.cx);
  await h.settle();
  const lines = [{ id: "1", at: AT({ line: 18 }), depth: 0, md: "above" }]; // on the context row 1, above the row of line 19
  h.tabs.jump(AT(), "h1", h.cx);
  assert.equal(h.tabs.takeScroll(), null, "nothing until a view was built with the comments");
  h.tabs.view(lines, { headSha: "h1" });
  assert.equal(h.tabs.takeScroll(), 4); // rows 0..3, one comment block after row 1: 3 + 1
  assert.equal(h.tabs.takeScroll(), 4);
  assert.equal(h.tabs.takeScroll(), null);
  h.tabs.selectFile("b.js");
  h.tabs.view([], null);
  assert.equal(h.tabs.takeScroll(), 0);
});
