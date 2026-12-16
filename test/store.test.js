import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyState, loadState, applySnapshot, applyDelta, collapseBurst,
  markRead, markAllRead, markDone, snooze, selectItems, unreadCount,
} from "../mod/store.js";

const T0 = 1_000_000;
const gl = (n, over = {}) => ({ id: "gl:" + n, source: "gitlab", kind: "review_requested", title: "t" + n, meta: "", url: null, time: T0 + n, level: "notify", ...over });
const grp = (id, msgIds, over = {}) => ({ id: "lk:grp:" + id, source: "lark", kind: "group", title: id, meta: "", url: null, time: T0, level: "notify", msgIds, count: msgIds.length, ...over });

test("first apply of a source is a silent baseline, even with 500 notify items", () => {
  const items = Array.from({ length: 500 }, (_, i) => gl(i));
  const r = applySnapshot(emptyState(), "gitlab", items, T0);
  assert.deepEqual(r.toNotify, []);
  assert.equal(r.state.baseline.gitlab, true);
  assert.equal(Object.keys(r.state.items).length, 500);
});

test("more than 500 items per source keeps the newest 500", () => {
  const items = Array.from({ length: 600 }, (_, i) => gl(i));
  const r = applySnapshot(emptyState(), "gitlab", items, T0);
  const ids = Object.keys(r.state.items);
  assert.equal(ids.length, 500);
  assert.ok(ids.includes("gl:599"));
  assert.ok(!ids.includes("gl:0"));
});

test("second apply notifies only new notify-level items", () => {
  const a = applySnapshot(emptyState(), "gitlab", [gl(1)], T0);
  const b = applySnapshot(a.state, "gitlab", [gl(1), gl(2), gl(3, { level: "list" })], T0 + 10);
  assert.deepEqual(b.toNotify.map((i) => i.id), ["gl:2"]);
  const c = applySnapshot(b.state, "gitlab", [gl(1), gl(2), gl(3, { level: "list" })], T0 + 20);
  assert.deepEqual(c.toNotify, []);
});

test("snapshot drops items that disappeared; delta keeps them", () => {
  const s1 = applySnapshot(emptyState(), "gitlab", [gl(1), gl(2)], T0).state;
  const s2 = applySnapshot(s1, "gitlab", [gl(1)], T0 + 1).state;
  assert.deepEqual(Object.keys(s2.items), ["gl:1"]);
  const d1 = applyDelta(emptyState(), "lark-group", [grp("g", ["a"])], T0).state;
  const d2 = applyDelta(d1, "lark-group", [], T0 + 1).state;
  assert.deepEqual(Object.keys(d2.items), ["lk:grp:g"]);
});

test("a snapshot only removes items of its own source key", () => {
  const withBoth = applyDelta(applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state, "lark-group", [grp("g", ["a"])], T0).state;
  const after = applySnapshot(withBoth, "gitlab", [], T0 + 1).state;
  assert.deepEqual(Object.keys(after.items), ["lk:grp:g"]);
});

test("delta adds only unseen msgIds: overlapping polls do not double count and notify once", () => {
  const base = applyDelta(emptyState(), "lark-group", [grp("g", ["a", "b"])], T0).state;
  const r = applyDelta(base, "lark-group", [grp("g", ["b", "c", "d"])], T0 + 10);
  assert.equal(r.state.items["lk:grp:g"].count, 4);
  assert.equal(r.state.items["lk:grp:g"].read, false);
  assert.deepEqual(r.toNotify.map((i) => i.id), ["lk:grp:g"]);
  const again = applyDelta(r.state, "lark-group", [grp("g", ["c", "d"])], T0 + 20);
  assert.equal(again.state.items["lk:grp:g"].count, 4);
  assert.deepEqual(again.toNotify, []);
});

test("new messages mark a read group item unread again", () => {
  let s = applyDelta(emptyState(), "lark-group", [grp("g", ["a"])], T0).state;
  s = markRead(s, "lk:grp:g");
  assert.equal(unreadCount(s, T0), 0);
  s = applyDelta(s, "lark-group", [grp("g", ["b"])], T0 + 1).state;
  assert.equal(unreadCount(s, T0 + 1), 1);
});

test("done items stay hidden while still polled, and new group messages bring them back", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  s = markDone(s, "gl:1");
  const r = applySnapshot(s, "gitlab", [gl(1)], T0 + 1);
  assert.deepEqual(selectItems(r.state, "all", T0 + 1), []);
  assert.deepEqual(r.toNotify, []);
  let g = applyDelta(emptyState(), "lark-group", [grp("g", ["a"])], T0).state;
  g = markDone(g, "lk:grp:g");
  g = applyDelta(g, "lark-group", [grp("g", ["b"])], T0 + 1).state;
  assert.equal(selectItems(g, "all", T0 + 1).length, 1);
});

test("a done item that leaves the snapshot is forgotten", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  s = markDone(s, "gl:1");
  s = applySnapshot(s, "gitlab", [], T0 + 1).state;
  assert.deepEqual(Object.keys(s.items), []);
});

test("snooze hides until the time, then the item is back unread without a notification", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  s = markRead(s, "gl:1");
  s = snooze(s, "gl:1", T0 + 1000);
  assert.deepEqual(selectItems(s, "all", T0 + 500), []);
  assert.equal(unreadCount(s, T0 + 500), 0);
  const r = applySnapshot(s, "gitlab", [gl(1)], T0 + 1000);
  const shown = selectItems(r.state, "all", T0 + 1000);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].read, false);
  assert.deepEqual(r.toNotify, []);
});

test("an expired snooze counts as unread even before the next poll", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  s = snooze(markRead(s, "gl:1"), "gl:1", T0 + 1000);
  assert.equal(unreadCount(s, T0 + 2000), 1);
});

test("unreadCount ignores done; filters pick source and needs-me", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1), gl(2, { level: "list" })], T0).state;
  s = applyDelta(s, "lark-group", [grp("g", ["a"], { level: "list" })], T0).state;
  assert.equal(unreadCount(s, T0), 3);
  s = markDone(s, "gl:1");
  assert.equal(unreadCount(s, T0), 2);
  assert.deepEqual(selectItems(s, "gitlab", T0).map((i) => i.id), ["gl:2"]);
  assert.deepEqual(selectItems(s, "lark", T0).map((i) => i.id), ["lk:grp:g"]);
  assert.deepEqual(selectItems(s, "needs", T0), []);
});

test("selectItems orders newest first; markAllRead clears unread", () => {
  let s = applySnapshot(emptyState(), "gitlab", [gl(1), gl(3), gl(2)], T0).state;
  assert.deepEqual(selectItems(s, "all", T0).map((i) => i.id), ["gl:3", "gl:2", "gl:1"]);
  s = markAllRead(s);
  assert.equal(unreadCount(s, T0), 0);
});

test("actions do not mutate the previous state and ignore unknown ids", () => {
  const s = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  const before = JSON.stringify(s);
  const t = markRead(s, "gl:1");
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(markDone(s, "nope"), s);
  assert.notEqual(t, s);
});

test("collapseBurst keeps the first 5 and summarises the rest", () => {
  const items = Array.from({ length: 8 }, (_, i) => gl(i));
  const r = collapseBurst(items);
  assert.equal(r.list.length, 5);
  assert.deepEqual(r.summary, { count: 3, source: "gitlab" });
  assert.equal(collapseBurst(items.slice(0, 3)).summary, null);
});

test("loadState rejects junk and resets baseline but keeps items and lastOk", () => {
  assert.deepEqual(loadState({ junk: true }), emptyState());
  assert.deepEqual(loadState(null), emptyState());
  const saved = JSON.parse(JSON.stringify(applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state));
  saved.lastOk = { gitlab: 42 };
  const loaded = loadState(saved);
  assert.equal(loaded.baseline.gitlab, undefined);
  assert.equal(loaded.lastOk.gitlab, 42);
  assert.ok(loaded.items["gl:1"]);
});

test("loadState forgets backoff: a restart retries failing sources right away", () => {
  const saved = { ...emptyState(), backoff: { gitlab: { fails: 3, skipUntil: T0 + 999_999 } } };
  assert.deepEqual(loadState(JSON.parse(JSON.stringify(saved))).backoff, {});
});

test("above 500 items the dropped oldest never come back as new on the next poll", () => {
  const items = Array.from({ length: 600 }, (_, i) => gl(i));
  let s = applySnapshot(emptyState(), "gitlab", items, T0).state;
  const second = applySnapshot(s, "gitlab", items, T0 + 1);
  assert.deepEqual(second.toNotify, []);
  assert.equal(Object.keys(second.state.items).length, 500);
});



test("loadState drops message bodies an older version stored (lines, detail) and keeps the rest", () => {
  const old = { v: 1, items: { "lk:grp:g": { id: "lk:grp:g", key: "lark-group", source: "lark", title: "t", lines: [{ id: "a", text: "secret" }], detail: "x", read: true }, "gl:1": { id: "gl:1", key: "gitlab", source: "gitlab", title: "t", detail: "secret note" } }, baseline: {}, lastOk: {} };
  const s = loadState(old);
  for (const it of Object.values(s.items)) {
    assert.equal(it.lines, undefined);
    assert.equal(it.detail, undefined);
  }
  assert.equal(s.items["lk:grp:g"].read, true);
  assert.equal(s.items["lk:grp:g"].title, "t");
});

test("loadState turns a Chinese emoji code in a stored title into the emoji", () => {
  const old = { items: { "lk:grp:g": { id: "lk:grp:g", key: "lark-group", source: "lark", title: "Rina: aman [笑哭]" } }, lastOk: {} };
  assert.equal(loadState(old).items["lk:grp:g"].title, "Rina: aman 😂");
});

test("relevel: an item keeps the level its group has under the CURRENT config, not the one it arrived with", async () => {
  const { relevel } = await import("../mod/store.js");
  const { DEFAULTS } = await import("../mod/config.js");
  const mk = (id, kind, meta, level) => [id, { id, source: kind === "mentioned" ? "gitlab" : "lark", kind, meta, level, key: "k", read: false, done: false, snoozeUntil: 0 }];
  const state = { ...emptyState(), items: Object.fromEntries([
    mk("a", "group", "backend | Slack · Lark", "list"),
    mk("b", "group", "swat | Slack · Lark", "notify"),
    mk("c", "dm", "Lark · DM", "list"),
    mk("d", "mentioned", "proj · Rina", "notify"),
  ]) };
  const config = { ...DEFAULTS, sources: { ...DEFAULTS.sources, lark: { ...DEFAULTS.sources.lark, dm: "notify", group: "notify" }, gitlab: { ...DEFAULTS.sources.gitlab, mentioned: "list" } },
    filters: { ...DEFAULTS.filters, lark_groups: ["Backend | slack"] } };
  const next = relevel(state, config);
  assert.equal(next.items.a.level, "notify");
  assert.equal(next.items.b, undefined, "a group that is not named is gone");
  assert.equal(next.items.c.level, "notify");
  assert.equal(next.items.d.level, "list");
  assert.equal(state.items.b.level, "notify", "the old state is not changed");
  assert.equal(relevel(next, config), next, "nothing to change returns the same state");
});

test("relevel drops the group items of a group that is not in lark_groups, and keeps everything else", async () => {
  const { relevel } = await import("../mod/store.js");
  const { DEFAULTS } = await import("../mod/config.js");
  const it = (id, source, kind, meta) => [id, { id, source, kind, meta, level: "notify", key: "k", read: false, done: false, snoozeUntil: 0 }];
  const state = { ...emptyState(), items: Object.fromEntries([
    it("a", "lark", "group", "BE-DA Squad · Lark"), it("b", "lark", "group", "swat | Slack · Lark"),
    it("c", "lark", "dm", "Lark · DM"), it("d", "gitlab", "mentioned", "proj · Rina"),
  ]) };
  const only = { ...DEFAULTS, filters: { ...DEFAULTS.filters, lark_groups: ["be-da squad"] } };
  assert.deepEqual(Object.keys(relevel(state, only).items).sort(), ["a", "c", "d"]);
  assert.deepEqual(Object.keys(relevel(state, { ...DEFAULTS, filters: { ...DEFAULTS.filters, lark_groups: [] } }).items).sort(), ["c", "d"]);
  assert.deepEqual(Object.keys(relevel(state, DEFAULTS).items).sort(), ["a", "b", "c", "d"], "'*' keeps every group");
});

test("relevel keeps a group item that is a mention from a group that is not named, and gives it the group level", async () => {
  const { relevel } = await import("../mod/store.js");
  const { DEFAULTS } = await import("../mod/config.js");
  const g = (id, meta, extra) => [id, { id, source: "lark", kind: "group", meta, level: "list", key: "k", read: false, done: false, snoozeUntil: 0, ...extra }];
  const state = { ...emptyState(), items: Object.fromEntries([g("a", "Integration · Lark", { mentioned: true }), g("b", "swat · Lark", {})]) };
  const only = { ...DEFAULTS, filters: { ...DEFAULTS.filters, lark_groups: ["backend"] } };
  const next = relevel(state, only);
  assert.deepEqual(Object.keys(next.items), ["a"]);
  assert.equal(next.items.a.level, "notify");
  const off = relevel(state, { ...only, sources: { ...only.sources, lark: { ...only.sources.lark, group: "list" } } });
  assert.equal(off.items.a.level, "list");
});
