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

async function glabJson(exec, config, path, paginate = false) {
  const args = ["api", path, ...(paginate ? ["--paginate"] : [])];
  if (config.gitlab?.host) args.push("--hostname", config.gitlab.host);
  let r;
  try {
    r = await exec("glab", args);
  } catch (e) {
    return { error: "glab gagal dijalankan: " + (e?.message ?? e) };
  }
  if (r.code !== 0) return { error: (r.stderr || "").trim() || "glab keluar dengan kode " + r.code };
  try {
    return { json: paginate ? parseArrays(r.stdout) : JSON.parse(r.stdout) }; // --paginate prints one array per page
  } catch (_) {
    return { error: "keluaran glab bukan JSON" };
  }
}

async function timed(trace, name, fn) {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    trace?.push([name, Date.now() - t]);
  }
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
  if (!plain) return { error: "rujukan note tidak valid" };
  const base = `projects/${ref.project}/${ref.kind}/${ref.iid}`;
  const [head, list] = await Promise.all([
    timed(opts.trace, "item", () => glabJson(exec, config, base)),
    timed(opts.trace, "discussions", () => glabJson(exec, config, base + "/discussions", true)),
  ]);
  if (list.error) return { error: list.error };
  if (!Array.isArray(list.json)) return { error: "keluaran glab bukan daftar diskusi" };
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
      md: noteText(head.json.description, "") || "_(tanpa deskripsi)_",
    });
  }
  threads.forEach((notes, i) => {
    if (!keep.has(i)) return;
    notes.forEach((n, j) => lines.push({
      id: String(n.id), who: author(n), time: at(n), md: noteText(n.body, ""), depth: j === 0 ? 0 : 1,
      ...(n.id === ref.note ? { hl: true } : {}),
    }));
  });
  return { lines, thread: true };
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
    return { items: [], error: "glab gagal dijalankan: " + (e?.message ?? e) };
  }
  if (r.code !== 0) return { items: [], error: (r.stderr || "").trim() || "glab keluar dengan kode " + r.code };
  if (r.stdout.trim() === "") return { items: [], error: "glab tidak mengeluarkan apa-apa" }; // real empty data is "[]"
  let todos;
  try {
    todos = parseArrays(r.stdout);
  } catch (_) {
    return { items: [], error: "keluaran glab bukan JSON" };
  }
  if (!Array.isArray(todos)) {
    const msg = todos.notList?.message;
    return { items: [], error: msg ? String(msg) : "keluaran glab bukan daftar todo" };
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
