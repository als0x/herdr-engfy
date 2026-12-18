import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingLine, settle, drop } from "../mod/outbox.js";

test("pendingLine is my own message, marked as being sent, with a unique id", () => {
  const a = pendingLine(1, "ok I will check", 1_000);
  assert.deepEqual(a, { id: "pending-1", who: "You", own: true, text: "ok I will check", time: 1_000, sending: true });
  assert.notEqual(pendingLine(2, "x", 1).id, a.id);
});

test("settle swaps the pending line for the confirmed one, in place", () => {
  const out = [pendingLine(1, "a", 1), pendingLine(2, "b", 2)];
  const real = { id: "om_9", who: "You", own: true, text: "a", time: 60_000 };
  const r = settle(out, "pending-1", real);
  assert.deepEqual(r.map((l) => l.id), ["om_9", "pending-2"]);
  assert.equal(r[0].sending, undefined);
  assert.equal(r[1].sending, true);
});

test("settle without a confirmed line only clears the sending mark (a record comment returns no message)", () => {
  const out = [pendingLine(1, "a", 1)];
  const r = settle(out, "pending-1", undefined);
  assert.equal(r.length, 1);
  assert.equal(r[0].id, "pending-1");
  assert.equal(r[0].sending, undefined);
});

test("settle and drop leave the list alone for an id that is not there", () => {
  const out = [pendingLine(1, "a", 1)];
  assert.deepEqual(settle(out, "pending-7", { id: "x" }), out);
  assert.deepEqual(drop(out, "pending-7"), out);
});

test("drop removes a failed message and keeps the others", () => {
  const out = [pendingLine(1, "a", 1), pendingLine(2, "b", 2)];
  assert.deepEqual(drop(out, "pending-1").map((l) => l.id), ["pending-2"]);
});
