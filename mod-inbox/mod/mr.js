// A merge request's diff and pipeline, read live from GitLab for the popup. Nothing here is stored.
// The pure functions come first; the fetchers (which run `glab`) are below them.

import { glabJson, glabText } from "./gitlab.js";

const ROW_TEXT = 400;
const LOG_LINE = 300;

/**
 * @typedef {{t: "h" | "c" | "a" | "d", o: number | null, n: number | null, text: string}} Row
 *   h = hunk header, c = context, a = added, d = deleted; `o` and `n` are the old and the new line number.
 */

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * The rows of one file's diff, as GitLab's `diff` field gives it (hunks only, no file header). Each hunk is read by the
 * counts in its `@@` header, so a trailing newline or a stray header line never becomes a row. `adds` and `dels` count
 * the whole diff; at most `maxRows` rows are kept and `cut` is how many were left out.
 * @returns {{rows: Row[], adds: number, dels: number, cut: number}}
 */
export function parseDiff(diff, maxRows = 2000) {
  const rows = [];
  let adds = 0, dels = 0, cut = 0;
  let o = 0, n = 0, left = 0, right = 0;
  const keep = (row) => { if (rows.length < maxRows) rows.push(row); else cut++; };
  const text = (s) => s.slice(0, ROW_TEXT);
  for (const line of String(diff ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const h = HUNK.exec(line);
    if (h) {
      o = Number(h[1]); n = Number(h[3]);
      left = h[2] === undefined ? 1 : Number(h[2]);
      right = h[4] === undefined ? 1 : Number(h[4]);
      keep({ t: "h", o: null, n: null, text: text(line) });
      continue;
    }
    if (left <= 0 && right <= 0) continue; // outside a hunk: a header, "Binary files differ", the trailing newline
    const c = line[0];
    if (c === "\\") continue; // "\ No newline at end of file"
    if (c === "+" && right > 0) { adds++; right--; keep({ t: "a", o: null, n: n++, text: text(line.slice(1)) }); }
    else if (c === "-" && left > 0) { dels++; left--; keep({ t: "d", o: o++, n: null, text: text(line.slice(1)) }); }
    else if ((c === " " || line === "") && left > 0 && right > 0) { left--; right--; keep({ t: "c", o: o++, n: n++, text: text(line.slice(1)) }); }
  }
  return { rows, adds, dels, cut };
}

const CHAR_PX = 7.3; // one column of Menlo at 12 px, rounded up so the end of a line is never cut
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}]/u;

/** The width in pixels the widest row of a diff needs, so its pane can scroll sideways to the end of a long line. */
export function codeWidth(rows) {
  let cols = 0;
  for (const r of rows) {
    let n = 0;
    for (const ch of String(r.text ?? "")) n += ch === "\t" ? 4 : WIDE.test(ch) ? 2 : 1;
    if (n > cols) cols = n;
  }
  return Math.ceil(cols * CHAR_PX);
}

const WAITING = new Set(["pending", "created", "waiting_for_resource", "preparing", "scheduled"]);

/**
 * What a job or pipeline status looks like in the popup. A failed job that is allowed to fail is a warning, as on GitLab.
 * @returns {"ok" | "warn" | "fail" | "run" | "wait" | "manual" | "skip"}
 */
export function statusKind(status, allowFailure = false) {
  if (status === "success") return "ok";
  if (status === "failed") return allowFailure ? "warn" : "fail";
  if (status === "running" || status === "canceling") return "run";
  if (status === "manual") return "manual";
  if (status === "skipped" || status === "canceled") return "skip";
  return "wait"; // pending, created, waiting_for_resource, preparing, scheduled, anything new
}

/** The word for a status: "passed", "failed", "running", "waiting" (not started yet), "manual", "skipped", "canceled". */
export function statusWord(status, allowFailure = false) {
  const k = statusKind(status, allowFailure);
  if (k === "ok") return "passed";
  if (k === "warn") return "failed (allowed)";
  if (k === "fail") return "failed";
  if (k === "run") return "running";
  if (k === "manual") return "manual";
  if (k === "skip") return status === "canceled" ? "canceled" : "skipped";
  return "waiting";
}

const httpUrl = (u) => (typeof u === "string" && /^https?:\/\//.test(u) ? u : null);

/**
 * @typedef {{id: number, name: string, stage: string, status: string, duration: number | null, allowFailure: boolean, webUrl: string | null, bridge: boolean}} Job
 */

/**
 * Jobs (and trigger jobs, "bridges") grouped by stage. A stage sits where its first attempt was created, even when only a
 * retry of it is shown; of the attempts of one job only the newest is shown. Job and bridge ids share one sequence.
 * @returns {{name: string, jobs: Job[]}[]}
 */
export function groupStages(jobs, bridges = []) {
  const all = [
    ...jobs.map((j) => ({ id: j.id, name: j.name, stage: j.stage, status: j.status, duration: j.duration ?? null, allowFailure: Boolean(j.allow_failure), webUrl: httpUrl(j.web_url), bridge: false })),
    ...bridges.map((b) => ({
      id: b.id, name: b.name, stage: b.stage, status: b.downstream_pipeline?.status ?? b.status, duration: b.duration ?? null,
      allowFailure: Boolean(b.allow_failure), webUrl: httpUrl(b.downstream_pipeline?.web_url ?? b.web_url), bridge: true,
    })),
  ];
  const first = new Map(); // stage -> lowest id of any attempt
  const newest = new Map(); // stage + name -> newest attempt
  for (const j of all) {
    first.set(j.stage, Math.min(first.get(j.stage) ?? Infinity, j.id));
    const key = j.stage + "\0" + j.name;
    if (!newest.has(key) || newest.get(key).id < j.id) newest.set(key, j);
  }
  return [...first.keys()]
    .sort((a, b) => first.get(a) - first.get(b))
    .map((name) => ({ name, jobs: [...newest.values()].filter((j) => j.stage === name).sort((a, b) => a.id - b.id) }));
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

// Each line of a trace may start with "2026-12-15T08:14:30.635524Z 00O+" (time, stream, continuation).
const PREFIX = /^\d{4}-\d\d-\d\dT[\d:.]+Z \d\d[OE][+ ]?/;
const MARKER_ONLY = /^section_(start|end):\d+:\S*\s*$/;

/**
 * The last `n` lines of a job log, readable: colour codes stripped, a line rewritten with `\r` shows its last version,
 * GitLab's section markers dropped. `cutStart` says the text begins mid-line, so its first line is not shown.
 * @returns {string[]}
 */
export function tailLog(text, n = 12, cutStart = false) {
  const lines = String(text ?? "").replace(ANSI, "").split("\n").map((l) => {
    const parts = l.split("\r");
    for (let i = parts.length - 1; i >= 0; i--) if (parts[i].trim()) return parts[i];
    return "";
  }).map((l) => l.replace(PREFIX, ""));
  if (cutStart) lines.shift();
  const shown = lines.filter((l) => !/^section_(start|end):\d+:/.test(l) && !MARKER_ONLY.test(l));
  while (shown.length && shown[shown.length - 1].trim() === "") shown.pop();
  return shown.slice(-n).map((l) => l.slice(0, LOG_LINE));
}

/** How a log line is coloured. A command line is always dim; an error wins over a success word on the same line. */
export function logTone(line) {
  if (line.startsWith("$ ")) return "dim";
  if (/\b(error|failed|fatal)\b|✖|✗/i.test(line)) return "err";
  if (/✔|✓|succeeded|passed/i.test(line)) return "ok";
  return "plain";
}

/** "41 s", "1m 05s", "1h 01m"; "—" when GitLab has no duration yet. */
export function fmtDuration(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.round(seconds);
  if (s < 60) return s + " s";
  const pad = (x) => String(x).padStart(2, "0");
  if (s < 3600) return Math.floor(s / 60) + "m " + pad(s % 60) + "s";
  return Math.floor(s / 3600) + "h " + pad(Math.floor((s % 3600) / 60)) + "m";
}

/**
 * Where a diff comment lands among the rows that were loaded.
 * @param {{path: string, state: string, rows: Row[]}[]} files
 * @param {{path: string, line: number | null, side: "new" | "old", sha: string | null} | null} at
 * @param {string | null} headSha the merge request's newest commit; a comment made on another commit is outdated
 * @returns {{path: string, index: number} | {reason: "outdated" | "missing"} | {reason: "file", path: string}}
 */
export function findRow(files, at, headSha) {
  if (!at || typeof at.path !== "string") return { reason: "missing" };
  if (at.line == null) return { reason: "file", path: at.path };
  if (at.sha && headSha && at.sha !== headSha) return { reason: "outdated" };
  const file = files.find((f) => f.path === at.path);
  if (!file || file.state === "large") return { reason: "missing" }; // a generated file's rows are shown too
  const index = file.rows.findIndex((r) => (at.side === "old" ? r.o === at.line && r.t !== "a" : r.n === at.line && r.t !== "d"));
  return index < 0 ? { reason: "missing" } : { path: at.path, index };
}

const UNFINISHED = new Set(["running", "pending", "created", "waiting_for_resource", "preparing", "scheduled"]);
const REFRESH_FOR_MS = 30 * 60_000;

/** Whether the pipeline tab should fetch again: only while it is shown, the pipeline is unfinished, and not for ever. */
export function refreshWanted(ci, tab, sinceMs) {
  return tab === "ci" && UNFINISHED.has(ci?.pipeline?.status) && sinceMs < REFRESH_FOR_MS;
}

/** The id of the first failed job that is not allowed to fail and has not been opened yet; its log opens by itself. */
export function autoOpen(stages, seen) {
  for (const s of stages) for (const j of s.jobs) if (!j.bridge && statusKind(j.status, j.allowFailure) === "fail" && !seen.has(j.id)) return j.id;
  return null;
}

// ---- fetchers ----

const MAX_FILES = 30;
const isId = (x) => Number.isInteger(x) && x > 0;
const plainMr = (ref) => Boolean(ref) && ref.kind === "merge_requests" && isId(ref.project) && isId(ref.iid);

/**
 * @typedef {{path: string, oldPath: string, kind: "M" | "A" | "D" | "R", mode: boolean, adds: number, dels: number,
 *   state: "ok" | "large" | "generated", rows: Row[], cut: number}} File
 */

/**
 * The files a merge request changes, with their rows. A file GitLab marked too large or collapsed has no rows. At most
 * 30 files are kept; `more` says GitLab has others. Read live, never stored.
 * @returns {Promise<{files: File[], more: boolean} | {error: string}>}
 */
export async function fetchChanges(exec, config, ref) {
  if (!plainMr(ref)) return { error: "invalid merge request reference" };
  const r = await glabJson(exec, config, `projects/${ref.project}/merge_requests/${ref.iid}/diffs?per_page=${MAX_FILES + 1}`);
  if (r.error) {
    if (/404/.test(r.error)) return { error: "This GitLab does not offer merge request diffs (it needs 15.7 or later)." };
    if (r.error === "glab output is not JSON") return { error: "The diff is too large to load here. Open it on GitLab." };
    return { error: r.error };
  }
  if (!Array.isArray(r.json)) return { error: "glab output is not a list of files" };
  const files = r.json.slice(0, MAX_FILES).map((f) => {
    const path = String(f.new_path ?? f.old_path ?? "").slice(0, 300);
    const state = f.too_large || f.collapsed ? "large" : f.generated_file ? "generated" : "ok";
    const d = state === "large" ? { rows: [], adds: 0, dels: 0, cut: 0 } : parseDiff(f.diff);
    return {
      path, oldPath: String(f.old_path ?? path).slice(0, 300),
      kind: f.new_file ? "A" : f.deleted_file ? "D" : f.renamed_file ? "R" : "M",
      mode: f.a_mode !== f.b_mode, adds: d.adds, dels: d.dels, state, rows: d.rows, cut: d.cut,
    };
  });
  return { files, more: r.json.length > MAX_FILES };
}

/**
 * @typedef {{id: number, status: string, ref: string, sha7: string, duration: number | null, webUrl: string | null, at: number | null}} Pipeline
 */

/**
 * The merge request's head pipeline (the one GitLab shows on its page, also for a fork) with its stages and jobs: every
 * attempt of every job, so a retried stage keeps its place, and the trigger jobs. Trigger jobs that cannot be read are
 * left out; they do not fail the whole view.
 * @returns {Promise<{pipeline: Pipeline | null, stages: ReturnType<typeof groupStages>, webUrl: string | null, projectId?: number} | {error: string}>}
 */
export async function fetchPipeline(exec, config, ref) {
  if (!plainMr(ref)) return { error: "invalid merge request reference" };
  const mr = await glabJson(exec, config, `projects/${ref.project}/merge_requests/${ref.iid}`);
  if (mr.error) return { error: mr.error };
  const webUrl = httpUrl(mr.json?.web_url);
  const hp = mr.json?.head_pipeline;
  if (!hp) return { pipeline: null, stages: [], webUrl };
  if (!isId(hp.id) || !isId(hp.project_id)) return { error: "unexpected pipeline data from GitLab" };
  const base = `projects/${hp.project_id}/pipelines/${hp.id}`;
  const [info, jobs, bridges] = await Promise.all([
    glabJson(exec, config, base),
    glabJson(exec, config, base + "/jobs?per_page=100&include_retried=true", true),
    glabJson(exec, config, base + "/bridges?per_page=100"),
  ]);
  if (info.error) return { error: info.error };
  if (jobs.error) return { error: jobs.error };
  if (!Array.isArray(jobs.json)) return { error: "glab output is not a list of jobs" };
  const p = info.json ?? {};
  const at = Date.parse(p.finished_at ?? p.started_at ?? p.created_at);
  return {
    pipeline: {
      id: p.id, status: String(p.status ?? hp.status ?? ""), ref: String(p.ref ?? ""), sha7: String(p.sha ?? "").slice(0, 7),
      duration: typeof p.duration === "number" ? p.duration : null, webUrl: httpUrl(p.web_url), at: Number.isFinite(at) ? at : null,
    },
    stages: groupStages(jobs.json, !bridges.error && Array.isArray(bridges.json) ? bridges.json : []),
    webUrl,
    projectId: hp.project_id,
  };
}

/**
 * The readable end of one job's log. `projectId` is the pipeline's project (a fork's, for a fork's merge request).
 * @returns {Promise<{lines: string[]} | {error: string}>}
 */
export async function fetchTrace(exec, config, projectId, jobId) {
  if (!isId(projectId) || !isId(jobId)) return { error: "invalid job reference" };
  const r = await glabText(exec, config, `projects/${projectId}/jobs/${jobId}/trace`);
  if (r.error) return { error: r.error };
  return { lines: tailLog(r.text, 12, r.cutStart) };
}
