// Lark sources via `lark-cli` (user identity). Parsing is pure; exec is injected.
import { larkLevel, groupSelected } from "./levels.js";
import { cleanText, emojify } from "./text.js";
import { cardMd, parseMessage } from "./content.js";

// Search results are indexed by minute and can arrive late, so each poll looks a bit further back;
// the store dedupes by message id.
const OVERLAP_MS = 5 * 60_000;

const pad = (n) => String(n).padStart(2, "0");

/** ISO 8601 with the local offset, e.g. 2026-12-16T10:17:00+07:00. */
export function toLocalIso(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** lark-cli prints local "YYYY-MM-DD HH:MM". Falls back to now so a odd value never drops a message. */
export function parseLarkTime(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(String(text));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : Date.now();
}

/** Run lark-cli and return its parsed JSON, or {error}. */
export async function larkJson(exec, args, opts) {
  let r;
  try {
    r = await (opts ? exec("lark-cli", args, opts) : exec("lark-cli", args));
  } catch (e) {
    return { error: "lark-cli could not be run: " + (e?.message ?? e) };
  }
  if (r.code !== 0) {
    // lark-cli reports API errors as JSON on stdout (e.g. missing scope) and leaves stderr empty.
    let reported = null;
    try { reported = JSON.parse(r.stdout)?.error?.message ?? null; } catch (_) { /* not JSON */ }
    return { error: (r.stderr || "").trim() || reported || "lark-cli exited with code " + r.code };
  }
  let json;
  try {
    json = JSON.parse(r.stdout);
  } catch (_) {
    return { error: "lark-cli output is not JSON" };
  }
  if (json && json.ok === false) return { error: String(json.error?.message ?? json.error ?? "lark-cli ok:false") };
  return { json };
}

/** The user's own open_id, from `lark-cli auth status`. The caller memoizes it. */
export async function fetchSelfId(exec) {
  const { json, error } = await larkJson(exec, ["auth", "status"]);
  if (error) throw new Error(error);
  const id = json?.identities?.user?.openId;
  if (!id) throw new Error("lark-cli is not logged in as a user (lark-cli auth login)");
  return id;
}

// ---- Lark Base ---------------------------------------------------------------
// A Base's automation messages arrive as p2p DMs from an app sender named exactly like the Base
// (`lark-cli base +base-get` -> data.base.name). The user registers Bases in filters.lark_bases.

/** Token from a Base URL (".../base/<token>?...") or a bare token; null when it is neither. */
export function baseToken(entry) {
  const text = String(entry ?? "").trim();
  const m = /\/base\/([A-Za-z0-9]+)/.exec(text);
  if (m) return m[1];
  return /^[A-Za-z0-9]{6,}$/.test(text) ? text : null;
}

export function cardText(content) {
  return emojify(cardMd(content, false)).replace(/\s+/g, " ").trim();
}

/** The record's own URL, from the `url=` parameter of the card's first applink. */
export function cardRecordUrl(content) {
  const m = /[?&]url=([^&)\s]+)/.exec(String(content ?? ""));
  if (!m) return null;
  try {
    const url = decodeURIComponent(m[1]).split(/[?#]/)[0];
    return /^https:\/\//.test(url) ? url : null;
  } catch (_) {
    return null;
  }
}

/**
 * Names of the registered Bases. `cache` (token -> name) is owned by the caller.
 * @returns {Promise<{names: Set<string>, warnings: string[]}>}
 */
export async function resolveBaseNames(exec, entries, cache = new Map()) {
  const names = new Set();
  const warnings = [];
  for (const entry of entries) {
    const token = baseToken(entry);
    if (!token) {
      warnings.push(`lark_bases: "${entry}" is not a Base URL or token`);
      continue;
    }
    if (!cache.has(token)) {
      const { json, error } = await larkJson(exec, ["base", "+base-get", "--base-token", token, "--as", "user", "--format", "json"]);
      const name = json?.data?.base?.name;
      if (error || !name) {
        warnings.push(`Base ${token} could not be read${error ? ": " + error : ""}`);
        continue;
      }
      cache.set(token, name);
    }
    names.add(cache.get(token));
  }
  return { names, warnings };
}

const MAX_LINES = 20; // how many messages a popup loads unless the config says otherwise (preview_messages)

/**
 * The conversation's messages for the preview: oldest first, the newest MAX_LINES, each text capped.
 * `own` are the user's own messages in it: shown as "You" for context, never counted or notified.
 */
function toLines(list, own = [], cap = MAX_LINES) {
  const line = (m, mine) => ({
    id: m.message_id, who: mine ? "You" : (m.sender?.name ?? ""), time: m.ms, ...parseMessage(m),
    ...(mine ? { own: true } : {}),
    ...(m.thread_id ? { thread: m.thread_id, tpos: Number(m.thread_message_position) } : {}),
  });
  return [...list.map((m) => line(m, false)), ...own.map((m) => line(m, true))].sort((a, b) => a.time - b.time).slice(-cap);
}

/**
 * One item per conversation, messages from selfId dropped. Messages from a registered Base (an app sender
 * with a registered name) become kind "base"; every other DM stays kind "dm". Items at level "off" are dropped.
 * @param {Set<string>} baseNames
 * @returns {import("./store.js").Item[]}
 */
export function parseDms(messages, config, selfId, baseNames = new Set()) {
  const buckets = new Map();
  for (const m of messages) {
    if (m.deleted || m.sender?.id === selfId) continue;
    const kind = m.sender?.sender_type === "app" && baseNames.has(m.sender?.name) ? "base" : "dm";
    const key = kind + ":" + m.chat_id;
    const entry = buckets.get(key) ?? { kind, chatId: m.chat_id, list: [] };
    entry.list.push({ ...m, ms: parseLarkTime(m.create_time) });
    buckets.set(key, entry);
  }
  const items = [];
  for (const { kind, chatId, list } of buckets.values()) {
    const level = larkLevel(config, kind);
    if (level === "off") continue;
    const newest = list.reduce((a, b) => (b.ms > a.ms ? b : a));
    items.push({
      id: `lk:${kind}:${chatId}`,
      source: "lark",
      kind,
      title: cleanText((newest.sender?.name ? newest.sender.name + ": " : "") + cardText(newest.content), 120),
      meta: kind === "base" ? "Lark Base" : "Lark · DM",
      url: (kind === "base" ? cardRecordUrl(newest.content) : null) ?? newest.message_app_link ?? null,
      time: newest.ms,
      level,
      latest: newest.message_id,
      msgIds: list.map((m) => m.message_id),
      count: list.length,
    });
  }
  return items;
}

export async function fetchDms(exec, config, since, selfId, baseNames = new Set()) {
  const args = [
    "im", "+messages-search", "--chat-type", "p2p", "--as", "user", "--format", "json",
    "--no-reactions", "--page-all", "--page-limit", "3", "--page-size", "50",
    "--start", toLocalIso(since - OVERLAP_MS),
  ];
  const { json, error } = await larkJson(exec, args);
  if (error) return { items: [], error };
  return { items: parseDms(json?.data?.messages ?? [], config, selfId, baseNames) };
}

/** @param {(command: string, args: string[]) => Promise<any>} exec @param {() => Promise<string>} getSelfId */
export function larkDmSource(exec, getSelfId) {
  const baseCache = new Map();
  return {
    key: "lark-dm",
    mode: "delta",
    fingerprint: (config) => JSON.stringify([config.sources.lark.dm, config.sources.lark.base, config.filters.lark_bases]),
    // Bases only matter once some are registered; without any, base:"notify" is moot.
    enabled: (config) => config.sources.lark.dm !== "off" || (config.sources.lark.base !== "off" && config.filters.lark_bases.length > 0),
    fetch: async (since, config) => {
      let selfId;
      try {
        selfId = await getSelfId();
      } catch (e) {
        return { items: [], error: String(e?.message ?? e) };
      }
      const registered = config.sources.lark.base === "off" ? { names: new Set(), warnings: [] } : await resolveBaseNames(exec, config.filters.lark_bases, baseCache);
      const r = await fetchDms(exec, config, since, selfId, registered.names);
      return { ...r, warnings: registered.warnings };
    },
  };
}

// ---- groups ----------------------------------------------------------------

const MAX_GROUPS = 20;
const CHAT_CACHE_MS = 10 * 60_000;

/**
 * Decide which groups to fetch in full (only the named ones, or every followed group for "*"; at most MAX_GROUPS), which
 * of them notify, and which others are only checked for messages that @ me.
 * @param {{chat_id: string, name: string}[]} chats followed groups, most active first
 */
export function resolveGroups(chats, config) {
  const wanted = config.filters.lark_groups;
  const all = wanted.includes("*");
  const lower = new Set(wanted.map((g) => g.toLowerCase()));
  const warnings = [];
  const named = all ? [] : chats.filter((c) => lower.has(String(c.name).toLowerCase()));
  if (!all) {
    const found = new Set(named.map((c) => String(c.name).toLowerCase()));
    for (const g of wanted) if (!found.has(g.toLowerCase())) warnings.push(`group "${g}" was not found among the groups you follow`);
  }
  const ordered = all ? chats : named;
  const namedIds = new Set(named.map((c) => c.chat_id));
  const others = all ? [] : chats.filter((c) => !namedIds.has(c.chat_id));
  if (ordered.length > MAX_GROUPS) warnings.push(`${ordered.length} groups selected, only ${MAX_GROUPS} are read in full (the others only for messages that @ you)`);
  return {
    fetchIds: ordered.slice(0, MAX_GROUPS).map((c) => c.chat_id),
    // a group cut off by MAX_GROUPS is not read in full, but a message in it that @ me must still show
    mentionIds: [...ordered.slice(MAX_GROUPS), ...others].map((c) => c.chat_id),
    notifyIds: (all ? chats : named).map((c) => c.chat_id),
    warnings,
  };
}

// How @all shows up in `mentions` is unverified (no sample); --is-at-me does the real filtering server-side.
const mentionsMe = (m, selfId) => (m.mentions ?? []).some((x) => x.id === selfId || x.id === "all" || x.key === "@_all");

/** @param {Map<string, string>} chats chat_id -> name */
export function parseGroupMessages(messages, chats, config, selfId, mutedIds = new Set()) {
  const onlyMention = config.filters.lark_group_only_mention;
  const byChat = new Map();
  for (const m of messages) {
    if (m.deleted || m.sender?.id === selfId) continue;
    // A muted group is only ever read for messages that @ me.
    if ((onlyMention || mutedIds.has(m.chat_id)) && !mentionsMe(m, selfId)) continue;
    const list = byChat.get(m.chat_id) ?? [];
    list.push({ ...m, ms: parseLarkTime(m.create_time) });
    byChat.set(m.chat_id, list);
  }
  const items = [];
  for (const [chatId, list] of byChat) {
    const name = chats.get(chatId) ?? list[0].chat_name ?? chatId;
    const newest = list.reduce((a, b) => (b.ms > a.ms ? b : a));
    // A group that is not named is only searched for messages that @ me, so what arrives from it is a mention.
    const selected = groupSelected(config, name);
    items.push({
      id: "lk:grp:" + chatId,
      source: "lark",
      kind: "group",
      title: cleanText((newest.sender?.name ? newest.sender.name + ": " : "") + cardText(newest.content), 120),
      meta: name + " · Lark",
      url: newest.message_app_link ?? null,
      time: newest.ms,
      level: selected ? larkLevel(config, "group", name) : config.sources.lark.group,
      ...(selected && !mutedIds.has(chatId) ? {} : { mentioned: true }),
      latest: newest.message_id,
      msgIds: list.map((m) => m.message_id),
      count: list.length,
    });
  }
  return items;
}

async function listChats(exec, config, cache) {
  const key = String(config.filters.lark_respect_mute);
  if (cache.chats && cache.key === key && Date.now() - cache.at < CHAT_CACHE_MS) return { chats: cache.chats, muted: cache.muted ?? [] };
  const args = ["im", "+chat-list", "--as", "user", "--sort", "active_time", "--page-size", "100", "--page-all", "--format", "json"];
  const respectMute = config.filters.lark_respect_mute;
  // A muted group is not read in full, but a message in it that @ me still shows: the full list, without --exclude-muted,
  // tells which groups are muted (the ones the other list leaves out).
  const [followed, full] = await Promise.all([
    larkJson(exec, respectMute ? [...args, "--exclude-muted"] : args),
    respectMute ? larkJson(exec, args) : Promise.resolve(null),
  ]);
  if (followed.error) return { error: followed.error };
  const toChats = (r) => (r?.json?.data?.chats ?? []).map((c) => ({ chat_id: c.chat_id, name: c.name ?? "" }));
  const chats = toChats(followed);
  const seen = new Set(chats.map((c) => c.chat_id));
  const muted = full && !full.error ? toChats(full).filter((c) => !seen.has(c.chat_id)) : [];
  if (full?.error) return { chats, muted, warning: "the groups you muted could not be listed, so a message that @ you in one of them may be missing" }; // not cached: tried again next cycle
  cache.chats = chats;
  cache.muted = muted;
  cache.key = key;
  cache.at = Date.now();
  return { chats, muted };
}

/** Split messages (newest first from the API) into theirs and mine, oldest first, deleted ones dropped. */
function split(messages, selfId) {
  const theirs = [];
  const mine = [];
  for (const m of [...messages].reverse()) {
    if (m.deleted) continue;
    (m.sender?.id === selfId ? mine : theirs).push({ ...m, ms: parseLarkTime(m.create_time) });
  }
  return { theirs, mine };
}

const THREAD_PAGE = 30;

/** The id of the message a thread started from, from the raw API (the typed commands drop root_id). null if unreadable. */
async function rootIdOfThread(exec, threadId) {
  const params = JSON.stringify({ container_id_type: "thread", container_id: threadId, page_size: 1, sort_type: "ByCreateTimeDesc" });
  const { json } = await larkJson(exec, ["api", "GET", "/open-apis/im/v1/messages", "--params", params, "--as", "user", "--format", "json"]);
  const id = json?.data?.items?.[0]?.root_id;
  return typeof id === "string" && /^[\w-]+$/.test(id) ? id : null;
}

/** Run `fn` and add [name, milliseconds] to `trace` when one is given. */
async function timed(trace, name, fn) {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    trace?.push([name, Date.now() - t]);
  }
}

/** The thread an item's link points at (`.../client/thread/open?...&open_thread_id=omt_...`), or null outside a thread. */
export const threadOf = (item) => /[?&]open_thread_id=(omt_[\w-]+)/.exec(String(item.url ?? ""))?.[1] ?? null;

/** Mark the message that made the item: the stored one, else the newest not written by me. */
function mark(lines, latest) {
  const target = latest && lines.some((l) => l.id === latest) ? latest : [...lines].reverse().find((l) => !l.own)?.id;
  return lines.map((l) => (l.id === target ? { ...l, hl: true } : l));
}

/**
 * What the popup shows for an item, read live and never stored. An item whose newest message is in a thread shows that
 * thread only (its first message, then the replies); anything else shows the newest MAX_LINES messages of the chat the
 * item id names (`lk:<kind>:<chat id>`). The message that made the item is marked `hl`.
 * @returns {Promise<{lines: any[], thread?: true} | {error: string}>}
 */
export async function fetchHistory(exec, item, selfId, opts = {}) {
  const limit = Number.isInteger(opts.limit) && opts.limit >= 1 ? opts.limit : MAX_LINES;
  const page = Math.max(THREAD_PAGE, limit); // a thread is read a page at a time, then cut to the newest `limit`
  const threadId = threadOf(item);
  if (threadId) {
    // The typed list holds the replies, not the message the thread started from. Its id (root_id) comes from the raw API
    // and the message itself from mget; both are started at once with the list, and the replies are handed over as soon
    // as they are read, so the popup shows something after one call instead of three.
    const rootMsgP = timed(opts.trace, "rootId", () => rootIdOfThread(exec, threadId)).then((id) =>
      id ? timed(opts.trace, "root", () => larkJson(exec, ["im", "+messages-mget", "--message-ids", id, "--no-reactions", "--as", "user", "--format", "json"])).then((r) => ({ id, message: r.json?.data?.messages?.[0] })) : null);
    const { json, error } = await timed(opts.trace, "list", () => larkJson(exec, ["im", "+threads-messages-list", "--thread-id", threadId, "--order", "desc", "--page-size", String(page), "--no-reactions", "--as", "user", "--format", "json"]));
    if (error) {
      rootMsgP.catch(() => {});
      return { error };
    }
    const messages = json?.data?.messages ?? [];
    const build = (extra, rootId = null) => {
      const { theirs, mine } = split([...messages, ...extra], selfId);
      const all = toLines(theirs, mine, page + 2);
      // The starting message stays on top however long the thread is; the rest is the newest.
      const lines = (all[0]?.tpos === -1 || all[0]?.id === rootId) && all.length > limit ? [all[0], ...all.slice(-(limit - 1))] : all.slice(-limit);
      return mark(lines, item.latest);
    };
    opts.onPartial?.({ lines: build([]), thread: true, rootPending: true });
    const root = await rootMsgP.catch(() => null);
    const inList = root && messages.some((m) => m.message_id === root.id);
    return { lines: build(root?.message && !inList ? [root.message] : [], root?.id), thread: true };
  }
  const chatId = /^lk:(?:dm|grp|base):(.+)$/.exec(String(item.id))?.[1];
  if (!chatId) return { error: "This item is not a Lark chat" };
  const { json, error } = await larkJson(exec, ["im", "+chat-messages-list", "--chat-id", chatId, "--order", "desc", "--page-size", String(limit), "--no-reactions", "--as", "user", "--format", "json"]);
  if (error) return { error };
  const { theirs, mine } = split(json?.data?.messages ?? [], selfId);
  return { lines: mark(toLines(theirs, mine, limit), item.latest) };
}

/** `cache` is owned by the caller (the source) and holds the 10 minute chat-list cache. */
export async function fetchGroups(exec, config, since, selfId, cache = {}) {
  const listed = await listChats(exec, config, cache);
  if (listed.error) return { items: [], error: listed.error, warnings: [] };
  const { fetchIds, mentionIds, warnings } = resolveGroups(listed.chats, config);
  if (listed.warning) warnings.push(listed.warning);
  const mutedIds = new Set(listed.muted.map((c) => c.chat_id));
  // The groups that are named are read in full; every other group only for messages that @ me.
  // The others are not searched chat by chat (a quiet group would be missed past 20): one search over every group for
  // messages that @ me, of which only the groups that are followed, not muted and not named are kept.
  const searches = [
    { ids: fetchIds, atMe: config.filters.lark_group_only_mention, keep: null },
    { ids: null, atMe: true, keep: new Set([...mentionIds, ...mutedIds]) },
  ].filter((s) => (s.ids ? s.ids.length > 0 : s.keep.size > 0));
  if (searches.length === 0) return { items: [], warnings };
  const results = await Promise.all(searches.map((s) => larkJson(exec, [
    "im", "+messages-search", ...(s.ids ? ["--chat-id", s.ids.join(",")] : ["--chat-type", "group"]), "--as", "user", "--format", "json",
    "--no-reactions", "--page-all", "--page-limit", "3", "--page-size", "50",
    "--start", toLocalIso(since - OVERLAP_MS),
    ...(s.atMe ? ["--is-at-me"] : []),
  ])));
  const failed = results.find((r) => r.error);
  if (failed) return { items: [], error: failed.error, warnings };
  const names = new Map([...listed.chats, ...listed.muted].map((c) => [c.chat_id, c.name]));
  const messages = results.flatMap((r, i) => (r.json?.data?.messages ?? []).filter((m) => !searches[i].keep || searches[i].keep.has(m.chat_id)));
  return { items: parseGroupMessages(messages, names, config, selfId, mutedIds), warnings };
}

/** @param {() => Promise<string>} getSelfId */
export function larkGroupSource(exec, getSelfId) {
  const cache = {};
  return {
    key: "lark-group",
    mode: "delta",
    fingerprint: (config) => JSON.stringify([config.sources.lark.group, config.filters.lark_groups, config.filters.lark_group_only_mention, config.filters.lark_respect_mute]),
    enabled: (config) => config.sources.lark.group !== "off",
    fetch: async (since, config) => {
      let selfId;
      try {
        selfId = await getSelfId();
      } catch (e) {
        return { items: [], error: String(e?.message ?? e) };
      }
      return fetchGroups(exec, config, since, selfId, cache);
    },
  };
}
