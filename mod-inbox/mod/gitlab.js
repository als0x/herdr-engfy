// GitLab source: pending Todos via `glab api`. Pure parsing + an injected exec.
import { gitlabLevel, allowProject } from "./levels.js";

/** Parse one JSON value, or several top-level JSON arrays printed back to back (`glab --paginate`). */
function parseArrays(text) {
  try {
    const one = JSON.parse(text);
    return Array.isArray(one) ? one : { notList: one };
  } catch (_) {
    // fall through to the concatenated-arrays scan
  }
  const out = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[" || c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) {
        const chunk = JSON.parse(text.slice(start, i + 1));
        if (!Array.isArray(chunk)) throw new Error("not a list");
        out.push(...chunk);
      }
    }
  }
  if (depth !== 0 || out.length === 0 && text.trim() !== "") throw new Error("bad JSON");
  return out;
}

const MAX_DETAIL = 3000;

/** A note's text for the preview, with line breaks kept; "" when it is empty or just repeats the title. */
function noteText(body, title) {
  const text = String(body ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text || text === String(title ?? "").trim()) return "";
  const chars = [...text];
  return chars.length <= MAX_DETAIL ? text : chars.slice(0, MAX_DETAIL - 1).join("") + "…";
}

const KINDS = { MergeRequest: "merge_requests", Issue: "issues" };

/**
 * Where a todo's discussion lives, as ids only: its text is read live when the popup opens and never stored, because
 * the shared state is readable by every mod. `note` is the comment that made the todo, or null when the MR or issue
 * itself did (assigned, review requested, pipeline failed).
 */
function noteRef(t) {
  const kind = KINDS[t.target_type];
  const note = /#note_(\d+)$/.exec(String(t.target_url ?? ""))?.[1];
  const project = t.project?.id;
  const iid = t.target?.iid;
  if (!kind || !Number.isInteger(project) || !Number.isInteger(iid)) return undefined;
  return { project, kind, iid, note: note ? Number(note) : null };
}

const MAX_COMMENTS = 19; // plus the MR or issue itself: 20 entries, as for a Lark thread

export async function glabJson(exec, config, path, paginate = false) {
  const args = ["api", path, ...(paginate ? ["--paginate"] : [])];
  if (config.gitlab?.host) args.push("--hostname", config.gitlab.host);
  let r;
  try {
    r = await exec("glab", args);
  } catch (e) {
    return { error: "glab could not be run: " + (e?.message ?? e) };
  }
  if (r.code !== 0) return { error: (r.stderr || "").trim() || "glab exited with code " + r.code };
  try {
    return { json: paginate ? parseArrays(r.stdout) : JSON.parse(r.stdout) }; // --paginate prints one array per page
  } catch (_) {
    return { error: "glab output is not JSON" };
  }
}

/** Bytes of a string in UTF-8. The mod runtime has no TextEncoder. */
function utf8Length(s) {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * The raw text of an API answer that is not JSON (a job log), keeping only its last `maxBytes`: `exec` returns at most
 * 8 MiB and a log may be 100 MB. Run through `bash` (a bare name, so the login shell supplies the GitLab token);
 * `pipefail` keeps glab's own failure visible behind `tail`. `cutStart` says the text begins mid-line.
 * @returns {Promise<{text: string, cutStart: boolean} | {error: string}>}
 */
export async function glabText(exec, config, path, maxBytes = 262144) {
  const args = ["-o", "pipefail", "-c", `glab api "$1" "\${@:2}" | tail -c ${Math.floor(maxBytes)}`, "_", path];
  if (config.gitlab?.host) args.push("--hostname", config.gitlab.host);
  let r;
  try {
    r = await exec("bash", args);
  } catch (e) {
    return { error: "glab could not be run: " + (e?.message ?? e) };
  }
  if (r.code !== 0) return { error: (r.stderr || "").trim() || "glab exited with code " + r.code };
  return { text: r.stdout, cutStart: utf8Length(r.stdout) >= maxBytes };
}

async function timed(trace, name, fn) {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    trace?.push([name, Date.now() - t]);
  }
}

const url = (u) => (typeof u === "string" && /^https?:\/\//.test(u) ? u : null);

/** Where a comment on the diff sits: `{at}` for a note with a position, else nothing. A file-level comment has no line. */
function diffAt(position) {
  const path = position?.new_path ?? position?.old_path;
  if (typeof path !== "string") return {};
  const isNew = Number.isInteger(position.new_line);
  const line = isNew ? position.new_line : Number.isInteger(position.old_line) ? position.old_line : null;
  return { at: { path, line, side: !isNew && line !== null ? "old" : "new", sha: typeof position.head_sha === "string" ? position.head_sha : null } };
}

/** What the Conversation tab shows of the merge request besides its comments. */
function mrFacts(mr) {
  const hp = mr?.head_pipeline;
  return {
    webUrl: url(mr?.web_url),
    headSha: typeof mr?.diff_refs?.head_sha === "string" ? mr.diff_refs.head_sha : null,
    pipeline: hp ? { status: String(hp.status ?? ""), webUrl: url(hp.web_url) } : null,
  };
}

/**
 * The popup's conversation for a todo, read live: the MR or issue first (its author and description), then its
 * discussions oldest first, each comment with its replies under it (`depth` 1), the comment that made the todo marked
 * `hl`. System notes such as "added 1 commit" and empty comments are left out. Texts are Markdown in `md`. Never stored.
 * @param {{trace?: Array<[string, number]>}} [opts]
 * @returns {Promise<{lines: any[], thread: true} | {error: string}>}
 */
export async function fetchDiscussion(exec, config, ref, opts = {}) {
  const plain = ref && Number.isInteger(ref.project) && Number.isInteger(ref.iid) && Object.values(KINDS).includes(ref.kind)
    && (ref.note === null || Number.isInteger(ref.note));
  if (!plain) return { error: "invalid note reference" };
  const base = `projects/${ref.project}/${ref.kind}/${ref.iid}`;
  const [head, list] = await Promise.all([
    timed(opts.trace, "item", () => glabJson(exec, config, base)),
    timed(opts.trace, "discussions", () => glabJson(exec, config, base + "/discussions", true)),
  ]);
  if (list.error) return { error: list.error };
  if (!Array.isArray(list.json)) return { error: "glab output is not a list of discussions" };
  const at = (n) => Date.parse(n.created_at);
  const author = (o) => o?.author?.name ?? o?.author?.username ?? "";
  // each discussion as its visible comments: the first is the top, the rest are its replies
  const threads = list.json
    .map((d) => (d.notes ?? []).filter((n) => !n.system && noteText(n.body, "")))
    .filter((notes) => notes.length > 0)
    .sort((a, b) => at(a[0]) - at(b[0]) || a[0].id - b[0].id);
  // newest discussions that fit in MAX_COMMENTS, never splitting one; the trigger's discussion is always kept
  const keep = new Set();
  let used = 0;
  for (let i = threads.length - 1; i >= 0; i--) {
    const holdsTrigger = threads[i].some((n) => n.id === ref.note);
    if (holdsTrigger || (used + threads[i].length <= MAX_COMMENTS && keep.size === threads.length - 1 - i)) {
      keep.add(i);
      used += threads[i].length;
    }
  }
  const lines = [];
  if (head.json && !head.error) {
    lines.push({
      id: "mr", who: author(head.json), time: at(head.json), root: true, hl: ref.note === null,
      md: noteText(head.json.description, "") || "_(no description)_",
    });
  }
  threads.forEach((notes, i) => {
    if (!keep.has(i)) return;
    notes.forEach((n, j) => lines.push({
      id: String(n.id), who: author(n), time: at(n), md: noteText(n.body, ""), depth: j === 0 ? 0 : 1,
      ...(n.id === ref.note ? { hl: true } : {}),
      ...(j === 0 ? diffAt(n.position) : {}), // only the top of a thread: its replies carry the same position
    }));
  });
  return { lines, thread: true, ...(ref.kind === "merge_requests" ? { mr: mrFacts(head.json) } : {}) };
}

/** @returns {import("./store.js").Item[]} items ordered as given; kinds set to off are dropped. */
export function parseTodos(todos, config) {
  const items = [];
  for (const t of todos) {
    const level = gitlabLevel(config, t.action_name);
    if (level === "off") continue;
    if (!allowProject(config, t.project)) continue;
    const path = t.project?.path_with_namespace ?? null;
    items.push({
      id: "gl:" + t.id,
      source: "gitlab",
      kind: t.action_name,
      title: t.target?.title ?? t.body ?? "",
      meta: [path ?? t.target_type, t.author?.name].filter(Boolean).join(" · "),
      url: t.target_url ?? null,
      time: Date.parse(t.created_at),
      level,
      project: path,
      ref: noteRef(t),
    });
  }
  return items;
}

/** @returns {Promise<{items: any[], error?: string}>} */
export async function fetchTodos(exec, config) {
  const args = ["api", "todos?state=pending", "--paginate"];
  if (config.gitlab.host) args.push("--hostname", config.gitlab.host);
  let r;
  try {
    r = await exec("glab", args);
  } catch (e) {
    return { items: [], error: "glab could not be run: " + (e?.message ?? e) };
  }
  if (r.code !== 0) return { items: [], error: (r.stderr || "").trim() || "glab exited with code " + r.code };
  if (r.stdout.trim() === "") return { items: [], error: "glab printed nothing" }; // real empty data is "[]"
  let todos;
  try {
    todos = parseArrays(r.stdout);
  } catch (_) {
    return { items: [], error: "glab output is not JSON" };
  }
  if (!Array.isArray(todos)) {
    const msg = todos.notList?.message;
    return { items: [], error: msg ? String(msg) : "glab output is not a list of todos" };
  }
  return { items: parseTodos(todos, config) };
}

/** @returns {import("./poll.js").SourceDef} */
export function gitlabSource(exec) {
  return {
    key: "gitlab",
    mode: "snapshot",
    fingerprint: (config) => JSON.stringify([config.sources.gitlab, config.filters.gitlab_projects, config.gitlab.host]),
    enabled: (config) => Object.values(config.sources.gitlab).some((l) => l !== "off"),
    fetch: (_since, config) => fetchTodos(exec, config),
  };
}

/**
 * The open merge requests of one project as popup-ready items (the shape the popup takes for a todo, plus `focus: true`:
 * these are a work list, not notifications, so they have no unread state and no Done or Snooze).
 * @param {any} list the answer of `projects/:path/merge_requests`
 */
export function parseMrs(list, path) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== "object" || m.state !== "opened") continue;
    if (!Number.isInteger(m.project_id) || !Number.isInteger(m.iid)) continue;
    const author = typeof m.author?.name === "string" ? m.author.name : "";
    const time = Date.parse(m.updated_at);
    out.push({
      id: "fm:" + m.project_id + ":" + m.iid,
      source: "gitlab",
      kind: "merge_request",
      title: typeof m.title === "string" ? m.title : "",
      meta: [path, author].filter(Boolean).join(" · "),
      author,
      url: typeof m.web_url === "string" ? m.web_url : null,
      time: Number.isFinite(time) ? time : 0,
      level: "list",
      project: path,
      ref: { project: m.project_id, kind: "merge_requests", iid: m.iid, note: null },
      focus: true,
      read: true,
      draft: m.draft === true,
      conflict: m.has_conflicts === true,
    });
  }
  return out;
}

/** The open merge requests of a project, newest update first (at most 100). A failure is an error, not an empty list. */
export async function fetchServiceMrs(exec, config, path) {
  const r = await glabJson(exec, config, "projects/" + encodeURIComponent(path) + "/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=100");
  if (r.error) return { error: r.error };
  if (!Array.isArray(r.json)) return { error: "GitLab did not answer with a list of merge requests" };
  return { mrs: parseMrs(r.json, path) };
}
