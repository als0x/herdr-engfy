import { test } from "node:test";
import assert from "node:assert/strict";
import { tryAcquire } from "../mod/lock.js";

const TTL = 30_000;

test("an empty lock is acquired", () => {
  const r = tryAcquire(null, "a", 1000, TTL);
  assert.equal(r.acquired, true);
  assert.deepEqual(r.lock, { owner: "a", at: 1000 });
});

test("the owner keeps the lock and refreshes the heartbeat", () => {
  const r = tryAcquire({ owner: "a", at: 1000 }, "a", 5000, TTL);
  assert.equal(r.acquired, true);
  assert.equal(r.lock.at, 5000);
});

test("another owner's fresh lock is not taken", () => {
  const r = tryAcquire({ owner: "a", at: 1000 }, "b", 5000, TTL);
  assert.equal(r.acquired, false);
  assert.deepEqual(r.lock, { owner: "a", at: 1000 });
});

test("another owner's stale lock is taken over", () => {
  const r = tryAcquire({ owner: "a", at: 1000 }, "b", 1000 + TTL + 1, TTL);
  assert.equal(r.acquired, true);
  assert.equal(r.lock.owner, "b");
});

test("a malformed lock counts as empty", () => {
  assert.equal(tryAcquire({ junk: 1 }, "a", 1000, TTL).acquired, true);
});
