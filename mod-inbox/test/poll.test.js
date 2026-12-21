import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS } from "../mod/config.js";
import { emptyState, applySnapshot, markDone, selectItems } from "../mod/store.js";
import { runCycle, applyResults, cycleStuck, CYCLE_LIMIT_MS } from "../mod/poll.js";

const T0 = 1_000_000;
const INTERVAL = 45_000;
const gl = (n, over = {}) => ({ id: "gl:" + n, source: "gitlab", kind: "review_requested", title: "t" + n, meta: "", url: null, time: T0 + n, level: "notify", ...over });
const src = (key, mode, fetch, enabled = () => true) => ({ key, mode, enabled, fetch });

test("a source that is not enabled is never fetched", async () => {
  let called = false;
  const s = src("gitlab", "snapshot", async () => { called = true; return { items: [] }; }, () => false);
  const results = await runCycle({ sources: [s], config: DEFAULTS, state: emptyState(), now: T0 });
  assert.equal(called, false);
  assert.deepEqual(results, []);
});

test("first since is now (never 0) and fetch receives the current config", async () => {
  let seen;
  const s = src("lark-dm", "delta", async (since, config) => { seen = { since, config }; return { items: [] }; });
  await runCycle({ sources: [s], config: DEFAULTS, state: emptyState(), now: T0 });
  assert.equal(seen.since, T0);
  assert.equal(seen.config, DEFAULTS);
});

test("after a success, since is the previous cycle start even after an 8 hour sleep", async () => {
  const sinces = [];
  const s = src("lark-dm", "delta", async (since) => { sinces.push(since); return { items: [] }; });
  const r1 = await runCycle({ sources: [s], config: DEFAULTS, state: emptyState(), now: T0 });
  const { state } = applyResults(emptyState(), r1, T0, INTERVAL);
  await runCycle({ sources: [s], config: DEFAULTS, state, now: T0 + 8 * 3600_000 });
  assert.deepEqual(sinces, [T0, T0]);
});

test("a failing or throwing source does not stop the others", async () => {
  const bad = src("gitlab", "snapshot", async () => ({ items: [], error: "401" }));
  const boom = src("lark-dm", "delta", async () => { throw new Error("kaboom"); });
  const good = src("lark-group", "delta", async () => ({ items: [], warnings: ["w"] }));
  const results = await runCycle({ sources: [bad, boom, good], config: DEFAULTS, state: emptyState(), now: T0 });
  const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
  assert.equal(byKey.gitlab.error, "401");
  assert.match(byKey["lark-dm"].error, /kaboom/);
  assert.equal(byKey["lark-group"].error, undefined);
  assert.deepEqual(byKey["lark-group"].warnings, ["w"]);
  assert.deepEqual(byKey.gitlab.warnings, []);
});

test("an error leaves that source's items and lastOk alone and records a backoff", () => {
  const base = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  const fail = [{ key: "gitlab", mode: "snapshot", items: [], error: "401", warnings: [] }];
  const r = applyResults(base, fail, T0 + 1000, INTERVAL);
  assert.ok(r.state.items["gl:1"]);
  assert.equal(r.state.lastOk.gitlab, undefined);
  assert.deepEqual(r.errors, { gitlab: "401" });
  assert.deepEqual(r.state.backoff.gitlab, { fails: 1, skipUntil: T0 + 1000 + 2 * INTERVAL, error: "401" });
});

test("runCycle skips a source during backoff and calls it again afterwards", async () => {
  let calls = 0;
  const s = src("gitlab", "snapshot", async () => { calls++; return { items: [] }; });
  const state = { ...emptyState(), backoff: { gitlab: { fails: 2, skipUntil: T0 + 5000 } } };
  assert.deepEqual(await runCycle({ sources: [s], config: DEFAULTS, state, now: T0 + 4999 }), []);
  assert.equal(calls, 0);
  assert.equal((await runCycle({ sources: [s], config: DEFAULTS, state, now: T0 + 5000 })).length, 1);
  assert.equal(calls, 1);
});

test("a success moves lastOk to the cycle start and clears the backoff", () => {
  const state = { ...emptyState(), backoff: { gitlab: { fails: 3, skipUntil: T0 } } };
  const ok = [{ key: "gitlab", mode: "snapshot", items: [gl(1)], warnings: [] }];
  const r = applyResults(state, ok, T0 + 7, INTERVAL);
  assert.equal(r.state.lastOk.gitlab, T0 + 7);
  assert.equal(r.state.backoff.gitlab, undefined);
});

test("an action taken while the fetch was running survives applyResults", async () => {
  const baseState = applySnapshot(emptyState(), "gitlab", [gl(1)], T0).state;
  const s = src("gitlab", "snapshot", async () => ({ items: [gl(1), gl(2)] }));
  const results = await runCycle({ sources: [s], config: DEFAULTS, state: baseState, now: T0 + 10 });
  const current = markDone(baseState, "gl:1"); // user clicks Done while the fetch is in flight
  const r = applyResults(current, results, T0 + 10, INTERVAL);
  assert.deepEqual(selectItems(r.state, "all", T0 + 10).map((i) => i.id), ["gl:2"]);
  assert.deepEqual(r.toNotify.map((i) => i.id), ["gl:2"]);
});

test("warnings from all results are collected, including from a failed source", () => {
  const results = [
    { key: "gitlab", mode: "snapshot", items: [], warnings: ["a"] },
    { key: "lark-group", mode: "delta", items: [], error: "x", warnings: ["b"] },
  ];
  assert.deepEqual(applyResults(emptyState(), results, T0, INTERVAL).warnings, ["a", "b"]);
});

test("a burst of new notify items is capped at 5 with one summary per source", () => {
  const base = applySnapshot(emptyState(), "gitlab", [gl(0)], T0).state;
  const items = [gl(0), ...Array.from({ length: 8 }, (_, i) => gl(i + 1))];
  const r = applyResults(base, [{ key: "gitlab", mode: "snapshot", items, warnings: [] }], T0 + 1, INTERVAL);
  assert.equal(r.toNotify.length, 5);
  assert.deepEqual(r.summaries, [{ count: 3, source: "gitlab" }]);
});

test("the first result of a source is a silent baseline", () => {
  const r = applyResults(emptyState(), [{ key: "gitlab", mode: "snapshot", items: [gl(1), gl(2)], warnings: [] }], T0, INTERVAL);
  assert.deepEqual(r.toNotify, []);
  assert.deepEqual(r.summaries, []);
});

test("backoff skips one interval after the first failure: 2, 4, 8, 8 intervals", () => {
  let state = emptyState();
  const fail = [{ key: "gitlab", mode: "snapshot", items: [], error: "x", warnings: [] }];
  const waits = [];
  for (let i = 0; i < 4; i++) {
    state = applyResults(state, fail, T0, INTERVAL).state;
    waits.push((state.backoff.gitlab.skipUntil - T0) / INTERVAL);
  }
  assert.deepEqual(waits, [2, 4, 8, 8]);
});

test("a source in backoff keeps its error in the result until it succeeds", () => {
  const failed = applyResults(emptyState(), [{ key: "gitlab", mode: "snapshot", items: [], error: "401", warnings: [] }], T0, INTERVAL).state;
  assert.deepEqual(applyResults(failed, [], T0 + INTERVAL, INTERVAL).errors, { gitlab: "401" });
  const healed = applyResults(failed, [{ key: "gitlab", mode: "snapshot", items: [], warnings: [] }], T0 + 3 * INTERVAL, INTERVAL);
  assert.deepEqual(healed.errors, {});
});

test("runCycle passes the source fingerprint along on the result", async () => {
  const s = { ...src("gitlab", "snapshot", async () => ({ items: [] })), fingerprint: (c) => "fp:" + c.interval_seconds };
  const [r] = await runCycle({ sources: [s], config: DEFAULTS, state: emptyState(), now: T0 });
  assert.equal(r.fingerprint, "fp:45");
});

test("a changed fingerprint re-baselines that source: old items that become visible do not notify", () => {
  const ok = (items, fp) => [{ key: "gitlab", mode: "snapshot", items, warnings: [], fingerprint: fp }];
  let r = applyResults(emptyState(), ok([gl(1)], "a"), T0, INTERVAL);
  r = applyResults(r.state, ok([gl(1), gl(2)], "a"), T0 + 1, INTERVAL);
  assert.deepEqual(r.toNotify.map((i) => i.id), ["gl:2"]);
  // the user enables another kind: its 40 old todos appear at once
  const many = Array.from({ length: 40 }, (_, i) => gl(i + 10));
  const changed = applyResults(r.state, ok([gl(1), gl(2), ...many], "b"), T0 + 2, INTERVAL);
  assert.deepEqual(changed.toNotify, []);
  assert.deepEqual(changed.summaries, []);
  assert.equal(Object.keys(changed.state.items).length, 42);
  const after = applyResults(changed.state, ok([gl(1), gl(2), ...many, gl(99)], "b"), T0 + 3, INTERVAL);
  assert.deepEqual(after.toNotify.map((i) => i.id), ["gl:99"]);
});

test("an unchanged or first-seen fingerprint does not re-baseline", () => {
  const ok = (items, fp) => [{ key: "gitlab", mode: "snapshot", items, warnings: [], fingerprint: fp }];
  const first = applyResults(emptyState(), ok([gl(1)], "a"), T0, INTERVAL);
  assert.equal(first.state.fingerprint.gitlab, "a");
  const second = applyResults(first.state, ok([gl(1), gl(2)], "a"), T0 + 1, INTERVAL);
  assert.deepEqual(second.toNotify.map((i) => i.id), ["gl:2"]);
});

test("cycleStuck: a poll that has been running longer than the limit is lost, one that is idle or recent is not", () => {
  assert.equal(cycleStuck(true, T0, T0 + CYCLE_LIMIT_MS + 1), true);
  assert.equal(cycleStuck(true, T0, T0 + CYCLE_LIMIT_MS), false);
  assert.equal(cycleStuck(true, T0, T0 + 5_000), false);
  assert.equal(cycleStuck(false, T0, T0 + 10 * CYCLE_LIMIT_MS), false);
});

test("the limit is longer than the slowest command (30 s) run one after another a few times", () => {
  assert.ok(CYCLE_LIMIT_MS >= 90_000);
});
