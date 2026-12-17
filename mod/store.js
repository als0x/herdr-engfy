// Inbox state. Every function is pure and returns a new State; nothing here touches herdr.
//
// @typedef {"gitlab"|"lark-dm"|"lark-group"|"lark-approval"} SourceKey
// @typedef {{id:string, source:"gitlab"|"lark", kind:string, title:string, meta:string, url:string|null,
//            time:number, level:"notify"|"list", count?:number, msgIds?:string[], project?:string|null}} Item
// @typedef {Item & {key:SourceKey, read:boolean, done:boolean, snoozeUntil:number}} StoredItem
// @typedef {{items: Record<string, StoredItem>, lastOk: Record<string, number>,
//            baseline: Record<string, boolean>, backoff: Record<string, {fails:number, skipUntil:number}>}} State

import { emojify } from "./text.js";
import { looseCardTitle } from "./content.js";
import { gitlabLevel, larkLevel, groupSelected } from "./levels.js";

const MAX_PER_SOURCE = 500;
const MAX_MSG_IDS = 200;

const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

export function emptyState() {
  return { items: {}, lastOk: {}, baseline: {}, backoff: {}, fingerprint: {} };
}

/** Restore a saved State. Junk gives an empty state; baseline and backoff are per start, so a restart re-baselines and retries. */
export function loadState(saved) {
  if (!isObject(saved) || !isObject(saved.items)) return emptyState();
  const items = {};
  for (const [id, it] of Object.entries(saved.items)) {
    if (isObject(it) && it.id === id && typeof it.key === "string" && typeof it.source === "string") {
      // Older versions stored message bodies here; the shared state is readable by every mod, so drop them.
      const { lines: _l, detail: _d, ...rest } = it;
      items[id] = typeof rest.title === "string" ? { ...rest, title: looseCardTitle(emojify(rest.title)) } : rest; // titles saved before emoji and card translation
    }
  }
  return {
    items,
    lastOk: isObject(saved.lastOk) ? { ...saved.lastOk } : {},
    baseline: {},
    backoff: {},
    fingerprint: {},
  };
}

const snoozeExpired = (it, now) => it.snoozeUntil > 0 && it.snoozeUntil <= now;
const isSnoozed = (it, now) => it.snoozeUntil > now;
const effectiveRead = (it, now) => it.read && !snoozeExpired(it, now);

/** Clear expired snoozes (they come back unread) and keep only the newest MAX_PER_SOURCE items of `key`. */
function settle(items, key, now) {
  const out = {};
  for (const [id, it] of Object.entries(items)) {
    out[id] = snoozeExpired(it, now) ? { ...it, snoozeUntil: 0, read: false } : it;
  }
  const mine = Object.values(out).filter((it) => it.key === key).sort((a, b) => b.time - a.time);
  for (const it of mine.slice(MAX_PER_SOURCE)) delete out[it.id];
  return out;
}

function fresh(item, key) {
  return { ...item, key, read: false, done: false, snoozeUntil: 0 };
}

/** The poll returned the complete list for `key`: anything of that key not in it is gone. */
export function applySnapshot(state, key, allItems, now) {
  // Cap BEFORE diffing: items beyond the cap are never "new", so they cannot re-notify on every poll.
  const items = allItems.length > MAX_PER_SOURCE ? [...allItems].sort((a, b) => b.time - a.time).slice(0, MAX_PER_SOURCE) : allItems;
  const incoming = new Set(items.map((i) => i.id));
  const next = {};
  for (const [id, it] of Object.entries(state.items)) {
    if (it.key !== key || incoming.has(id)) next[id] = it;
  }
  const toNotify = [];
  const baselined = !!state.baseline[key];
  for (const item of items) {
    const old = next[item.id];
    if (old) {
      next[item.id] = { ...old, ...item, key, read: old.read, done: old.done, snoozeUntil: old.snoozeUntil };
    } else {
      next[item.id] = fresh(item, key);
      if (baselined && item.level === "notify") toNotify.push(item);
    }
  }
  return {
    state: { ...state, items: settle(next, key, now), baseline: { ...state.baseline, [key]: true } },
    toNotify,
  };
}

/** The poll returned only what is new since the last one: merge into existing items, never remove. */
export function applyDelta(state, key, items, now) {
  const next = { ...state.items };
  const toNotify = [];
  const baselined = !!state.baseline[key];
  for (const item of items) {
    const old = next[item.id];
    const ids = item.msgIds ?? [];
    if (!old) {
      next[item.id] = fresh({ ...item, count: item.count ?? ids.length }, key);
      if (baselined && item.level === "notify") toNotify.push(item);
      continue;
    }
    const seen = new Set(old.msgIds ?? []);
    const added = ids.filter((m) => !seen.has(m));
    if (added.length === 0) continue;
    next[item.id] = {
      ...old,
      ...item,
      key,
      msgIds: [...(old.msgIds ?? []), ...added].slice(-MAX_MSG_IDS),
      count: (old.count ?? seen.size) + added.length,
      read: false,
      done: false,
      snoozeUntil: old.snoozeUntil,
    };
    if (baselined && item.level === "notify" && !isSnoozed(old, now)) toNotify.push(item);
  }
  return {
    state: { ...state, items: settle(next, key, now), baseline: { ...state.baseline, [key]: true } },
    toNotify,
  };
}

const groupName = (meta) => String(meta ?? "").replace(/ · Lark$/, "");

/**
 * An item's level when it arrived is not kept: after the config changes (a group added to or left out of `lark_groups`,
 * a kind from notify to list) every item gets the level the CURRENT config gives it, and the items of a group that
 * `lark_groups` no longer names are removed, unless the item is a mention from that group. Returns the same state when nothing changes.
 */
export function relevel(state, config) {
  let changed = false;
  const items = {};
  for (const [id, it] of Object.entries(state.items)) {
    let level = it.level;
    const named = it.kind !== "group" || groupSelected(config, groupName(it.meta));
    if (it.source === "lark" && !named && !it.mentioned) { changed = true; continue; }
    if (it.source === "gitlab") level = gitlabLevel(config, it.kind);
    else if (it.source === "lark" && it.kind === "group" && !named) level = config.sources.lark.group;
    else if (it.source === "lark" && ["dm", "group", "base", "approval"].includes(it.kind)) {
      level = larkLevel(config, it.kind, groupName(it.meta));
    }
    if (level !== "off" && level !== it.level) { items[id] = { ...it, level }; changed = true; } else items[id] = it;
  }
  return changed ? { ...state, items } : state;
}

/** At most `max` items are notified one by one; the rest are summarised. */
export function collapseBurst(items, max = 5) {
  if (items.length <= max) return { list: items, summary: null };
  return { list: items.slice(0, max), summary: { count: items.length - max, source: items[0].source } };
}

function updateItem(state, id, patch) {
  const it = state.items[id];
  if (!it) return state;
  return { ...state, items: { ...state.items, [id]: { ...it, ...patch } } };
}

export const markRead = (state, id) => updateItem(state, id, { read: true });
export const markDone = (state, id) => updateItem(state, id, { done: true });
export const snooze = (state, id, untilMs) => updateItem(state, id, { snoozeUntil: untilMs });

export function markAllRead(state) {
  const items = {};
  for (const [id, it] of Object.entries(state.items)) items[id] = { ...it, read: true };
  return { ...state, items };
}

/** @param {"all"|"gitlab"|"lark"|"needs"} filter */
export function selectItems(state, filter, now) {
  return Object.values(state.items)
    .filter((it) => !it.done && !isSnoozed(it, now))
    .filter((it) => filter === "all" || (filter === "needs" ? it.level === "notify" : it.source === filter))
    .map((it) => ({ ...it, read: effectiveRead(it, now) }))
    .sort((a, b) => b.time - a.time);
}

export function unreadCount(state, now) {
  return selectItems(state, "all", now).filter((it) => !it.read).length;
}
