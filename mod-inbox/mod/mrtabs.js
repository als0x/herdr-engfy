// The state behind the tabs of a merge request popup: what is loaded, what is open, the refresh of a running pipeline.
// No herdr import: the caller passes `run` (exec) and the `cx` of the moment, so this is tested with fakes.
// Nothing here is stored: it all lives in the memory of one popup and is dropped with it.
import { fetchChanges, fetchPipeline, fetchTrace, findRow, refreshWanted, autoOpen, statusKind, statusWord, fmtDuration, logTone } from "./mr.js";

const REFRESH_MS = 10_000;
const PAGE = 300; // rows of a file shown at first, and added by each "Show more"
const LOGGED = new Set(["ok", "warn", "fail", "run"]); // a job that has not started has no log

const baseName = (p) => String(p).slice(String(p).lastIndexOf("/") + 1);
const dirName = (p) => String(p).slice(0, String(p).lastIndexOf("/") + 1);

export class MrTabs {
  /**
   * @param {{run: Function, config: () => Promise<object>, ref: object, scrolls: {chat: any, changes: any, ci: any},
   *   openUrl?: (url: string) => void, itemUrl?: string | null}} d
   */
  constructor(d) {
    this.d = d;
    this.tab = "chat";
    this.changes = null; // {state: "loading" | "ok" | "error", files, more, error}
    this.selected = null; // the path of the file shown on the right
    this.limits = new Map(); // path -> rows shown
    this.mark = null; // {path, index}: the row a chip jumped to
    this.pending = null; // a jump waiting for the changes to load
    this.scrollReq = null; // {to: child index of the diff, left: requests still to make}: the first can land before the rows have a height
    this.ci = null; // {state, pipeline, stages, webUrl, projectId, error, refreshError}
    this.traces = new Map(); // job id -> {state, lines, error}
    this.openJobs = new Map(); // job id -> boolean
    this.seen = new Set(); // job ids whose log opened by itself
    this.inFlight = false;
    this.traceBusy = new Set(); // job ids whose log is being read
    this.since = 0;
    this.task = null;
    this.closed = false;
  }

  setTab(tab, cx) {
    this.tab = tab;
    if (tab === "changes" && (!this.changes || this.changes.state === "error")) this.loadChanges(cx);
    if (tab === "ci") {
      if (!this.ci || this.ci.state === "error") this.loadCi(cx, false);
      else if (!this.inFlight) { this.since = Date.now(); this.loadCi(cx, true); } // what was shown last time may be old
      this.task ??= cx.timer.every(REFRESH_MS, (cx) => this.tick(cx));
    } else this.stopTimer();
  }

  close() {
    this.closed = true;
    this.stopTimer();
  }

  stopTimer() {
    this.task?.cancel();
    this.task = null;
  }

  tick(cx) {
    if (this.closed || this.inFlight || this.ci?.state === "loading") return;
    if (!refreshWanted(this.ci, this.tab, Date.now() - this.since)) { this.stopTimer(); return; }
    this.loadCi(cx, true);
  }

  loadChanges(cx) {
    this.changes = { state: "loading" };
    cx.spawn(async (cx) => {
      let r;
      try {
        r = await fetchChanges(this.d.run, await this.d.config(), this.d.ref);
      } catch (e) {
        r = { error: String(e?.message ?? e) };
      }
      if (this.closed) return;
      this.changes = r.error ? { state: "error", error: r.error } : { state: "ok", files: r.files, more: r.more };
      if (!r.error) {
        this.selected ??= r.files[0]?.path ?? null;
        if (this.pending) this.applyJump();
      }
      cx.notify();
    });
  }

  loadCi(cx, refresh) {
    this.inFlight = true;
    if (!refresh) {
      this.ci = { state: "loading" };
      this.since = Date.now();
    }
    cx.spawn(async (cx) => {
      let r;
      try {
        r = await fetchPipeline(this.d.run, await this.d.config(), this.d.ref);
      } catch (e) {
        r = { error: String(e?.message ?? e) };
      }
      this.inFlight = false;
      if (this.closed) return;
      if (r.error) {
        this.ci = refresh && this.ci?.state === "ok" ? { ...this.ci, refreshError: r.error } : { state: "error", error: r.error };
      } else {
        this.ci = { state: "ok", ...r };
        if (this.seen.size === 0) {
          const id = autoOpen(r.stages, this.seen);
          if (id !== null) { this.seen.add(id); this.openJobs.set(id, true); }
        }
        for (const s of r.stages) for (const j of s.jobs) {
          if (!this.openJobs.get(j.id)) continue;
          const t = this.traces.get(j.id);
          if (!t) this.loadTrace(j, cx, false);
          // a running job's log grows; a job that finished since it was read has its last lines to show
          else if (statusKind(j.status, j.allowFailure) === "run" || t.status !== j.status) this.loadTrace(j, cx, true);
        }
      }
      cx.notify();
    });
  }

  loadTrace(job, cx, refresh) {
    if (job.bridge || !LOGGED.has(statusKind(job.status, job.allowFailure))) return;
    if (this.traceBusy.has(job.id)) return; // a big log takes a while: one read at a time
    this.traceBusy.add(job.id);
    if (!refresh) this.traces.set(job.id, { state: "loading" });
    cx.spawn(async (cx) => {
      let r;
      try {
        r = await fetchTrace(this.d.run, await this.d.config(), this.ci?.projectId, job.id);
      } catch (e) {
        r = { error: String(e?.message ?? e) };
      }
      this.traceBusy.delete(job.id);
      if (this.closed) return;
      const old = this.traces.get(job.id);
      if (r.error) this.traces.set(job.id, refresh && old?.state === "ok" ? { ...old, refreshError: r.error } : { state: "error", error: r.error });
      else this.traces.set(job.id, { state: "ok", lines: r.lines, status: job.status });
      cx.notify();
    });
  }

  /** `job` may be the screen's copy (no status): the real one is looked up by id. */
  toggleJob(job, cx) {
    const raw = this.ci?.stages?.flatMap((s) => s.jobs).find((x) => x.id === job.id);
    if (!raw || raw.bridge || !LOGGED.has(statusKind(raw.status, raw.allowFailure))) return; // nothing to read yet
    const open = !this.openJobs.get(raw.id);
    this.openJobs.set(raw.id, open);
    if (open && !this.traces.has(raw.id)) this.loadTrace(raw, cx, false);
  }

  selectFile(path) {
    this.selected = path;
    this.mark = null;
    this.scrollReq = { to: 0, left: 2, row: null }; // a new file starts at its top, not where the last one was
  }

  limit(path) {
    return this.limits.get(path) ?? PAGE;
  }

  showMore(path) {
    this.limits.set(path, this.limit(path) + PAGE);
  }

  /** A chip on a conversation line was pressed: show the diff there. The row is found once the changes are loaded. */
  jump(at, headSha, cx) {
    this.pending = { at, headSha };
    this.setTab("changes", cx);
    if (this.changes?.state === "ok") this.applyJump();
  }

  applyJump() {
    const { at, headSha } = this.pending;
    this.pending = null;
    this.mark = null;
    const r = findRow(this.changes.files, at, headSha);
    if (r.reason === "file") {
      if (this.changes.files.some((f) => f.path === r.path)) this.selectFile(r.path);
    } else if (r.index !== undefined) {
      this.selectFile(r.path);
      this.limits.set(r.path, Math.max(this.limit(r.path), Math.ceil((r.index + 1) / PAGE) * PAGE));
      this.mark = { path: r.path, index: r.index };
      this.scrollReq = { to: null, left: 2, row: r.index }; // the child index is found by view(), which knows the comments
    }
  }

  /** What the chip of a conversation line says, or null for a line that is not a diff comment. */
  chip(l, headSha) {
    const at = l?.at;
    if (!at) return null;
    const label = baseName(at.path) + (at.line == null ? "" : ":" + at.line);
    if (at.sha && headSha && at.sha !== headSha) return { label, state: "outdated" };
    if (this.changes?.state === "ok" && findRow(this.changes.files, at, headSha).reason === "missing") return { label, state: "missing" };
    return { label, state: "ok" };
  }

  /** The comments (each with its replies) by the row they sit on: "path\0row index" -> lines. */
  commentIndex(lines, headSha) {
    const map = new Map();
    if (this.changes?.state !== "ok") return map;
    let into = null;
    for (const l of lines) {
      if ((l.depth ?? 0) === 0) {
        into = null;
        if (l.at) {
          const r = findRow(this.changes.files, l.at, headSha);
          if (r.index !== undefined) {
            const key = r.path + "\0" + r.index;
            into = map.get(key) ?? [];
            map.set(key, into);
          }
        }
      }
      if (into) into.push(l);
    }
    return map;
  }

  /** The child of the diff to scroll to now, or null. Asked after each render; each request is handed out twice. */
  takeScroll() {
    const q = this.scrollReq;
    if (!q || q.to == null || q.left <= 0) return null;
    q.left--;
    return q.to;
  }

  /** Where in the diff's children a row is: the notices, then each row followed by the comment blocks under it. */
  childIndex(row, comments, path, notices) {
    let n = notices + row;
    for (let i = 0; i < row; i++) n += (comments.get(path + "\0" + i) ?? []).length;
    return n;
  }

  /** Everything mrview.js draws, as plain data. `facts` is what fetchDiscussion returned as `mr`; `lines` the conversation. */
  view(lines, facts) {
    const headSha = facts?.headSha ?? null;
    const own = this.changes?.state === "ok" ? this.changes : null;
    const pipe = this.ci?.state === "ok" ? this.ci.pipeline : facts?.pipeline ?? null;
    const kind = pipe ? statusKind(pipe.status) : null;
    const diffsUrl = (facts?.webUrl ?? this.ci?.webUrl) ? (facts?.webUrl ?? this.ci?.webUrl) + "/diffs" : (this.d.itemUrl ?? "").replace(/#.*$/, "") || null;
    const comments = this.commentIndex(lines ?? [], headSha);
    const q = this.scrollReq;
    if (q?.row != null && this.mark) q.to = this.childIndex(q.row, comments, this.mark.path, this.notices(this.mark.path));
    return {
      tab: this.tab,
      scroll: this.d.scrolls[this.tab],
      openUrl: (u) => this.d.openUrl?.(u),
      commentCount: (lines ?? []).filter((l) => !l.root).length,
      fileCount: own ? own.files.length : null,
      dot: kind,
      strip: pipe ? { kind, text: "Pipeline " + statusWord(pipe.status) } : null,
      chip: (l) => this.chip(l, headSha),
      jump: (l, cx) => this.jump(l.at, headSha, cx),
      setTab: (tab, cx) => this.setTab(tab, cx),
      selectFile: (path) => this.selectFile(path),
      showMore: (path) => this.showMore(path),
      toggleJob: (job, cx) => this.toggleJob(job, cx),
      takeScroll: () => this.takeScroll(),
      scrollDiff: (to) => this.d.scrolls.changes.scroll_to_item(to),
      changes: !this.changes ? null : !own ? { state: this.changes.state, error: this.changes.error ?? null, diffsUrl } : this.changesView(own, comments, diffsUrl),
      ci: this.ci ? this.ciView() : null,
    };
  }

  /** How many notice children the diff of a file has before its rows (see changesBody in mrview.js). */
  notices(path) {
    const f = this.changes?.files?.find((x) => x.path === path);
    if (!f) return 0;
    return (f.state === "large" ? 1 : 0) + (f.state !== "large" && f.rows.length === 0 ? 1 : 0) + (f.state === "generated" && f.rows.length > 0 ? 1 : 0);
  }

  changesView(own, comments, diffsUrl) {
    const files = own.files.map((f) => ({ path: f.path, dir: dirName(f.path), base: baseName(f.path), kind: f.kind, adds: f.adds, dels: f.dels, state: f.state, selected: f.path === this.selected }));
    const f = own.files.find((x) => x.path === this.selected) ?? null;
    const limit = f ? this.limit(f.path) : 0;
    return {
      state: "ok", diffsUrl, more: own.more,
      summary: { files: own.files.length, adds: own.files.reduce((n, x) => n + x.adds, 0), dels: own.files.reduce((n, x) => n + x.dels, 0) },
      files,
      current: !f ? null : {
        path: f.path, dir: dirName(f.path), base: baseName(f.path), oldPath: f.oldPath, kind: f.kind, state: f.state, mode: f.mode,
        rows: f.rows.slice(0, limit), hidden: Math.max(0, f.rows.length - limit), cut: f.cut,
        mark: this.mark?.path === f.path ? this.mark.index : -1,
        comments: (index) => comments.get(f.path + "\0" + index) ?? [],
        commentCount: [...comments].filter(([k]) => k.startsWith(f.path + "\0")).reduce((n, [, ls]) => n + ls.filter((l) => (l.depth ?? 0) === 0).length, 0),
      },
    };
  }

  ciView() {
    const c = this.ci;
    if (c.state !== "ok") return { state: c.state, error: c.error ?? null };
    const p = c.pipeline;
    return {
      state: "ok", refreshError: c.refreshError ?? null, url: p?.webUrl ?? null,
      pipeline: p && { ...p, kind: statusKind(p.status), word: statusWord(p.status), durationText: fmtDuration(p.duration) },
      stages: c.stages.map((s) => ({
        name: s.name,
        jobs: s.jobs.map((j) => {
          const t = this.traces.get(j.id);
          return {
            id: j.id, name: j.name, bridge: j.bridge, allow: j.allowFailure, webUrl: j.webUrl,
            kind: statusKind(j.status, j.allowFailure), word: statusWord(j.status, j.allowFailure), durationText: fmtDuration(j.duration),
            logged: !j.bridge && LOGGED.has(statusKind(j.status, j.allowFailure)),
            open: Boolean(this.openJobs.get(j.id)),
            log: !t ? null : t.state === "ok" ? { state: "ok", lines: t.lines.map((text) => ({ text, tone: logTone(text) })) } : { state: t.state, error: t.error ?? null },
          };
        }),
      })),
    };
  }
}
