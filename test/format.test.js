import { test } from "node:test";
import assert from "node:assert/strict";
import { kindLabel, ago, clock, splitWho, splitAuthor } from "../mod/format.js";

test("kindLabel names known kinds and humanises unknown ones", () => {
  assert.equal(kindLabel("review_requested"), "Review requested");
  assert.equal(kindLabel("build_failed"), "Pipeline failed");
  assert.equal(kindLabel("mentioned"), "Mentioned you");
  assert.equal(kindLabel("dm"), "Direct message");
  assert.equal(kindLabel("some_new_action"), "Some new action");
});

test("ago formats seconds, minutes, hours and days", () => {
  const now = 10_000_000_000;
  assert.equal(ago(now - 30_000, now), "now");
  assert.equal(ago(now - 5 * 60_000, now), "5m");
  assert.equal(ago(now - 3 * 3600_000, now), "3h");
  assert.equal(ago(now - 2 * 86_400_000, now), "2d");
  assert.equal(ago(now + 5000, now), "now");
});

test("kindLabel names the GitLab kinds seen on a real host", () => {
  assert.equal(kindLabel("unmergeable"), "Merge conflict");
  assert.equal(kindLabel("review_submitted"), "Review submitted");
});

test("clock formats local time as 'D Mon HH:MM'", () => {
  assert.equal(clock(new Date(2026, 11, 16, 10, 7).getTime()), "16 Dec 10:07");
  assert.equal(clock(new Date(2026, 0, 3, 23, 59).getTime()), "3 Jan 23:59");
});

test("splitWho takes the person off the front of a Lark DM or group title", () => {
  assert.deepEqual(splitWho({ source: "lark", kind: "group", title: "Rina: deploy at 3, please do not merge yet" }), { who: "Rina", text: "deploy at 3, please do not merge yet" });
  assert.deepEqual(splitWho({ source: "lark", kind: "dm", title: "Dimas Pratama: this one: the client wants it shown" }), { who: "Dimas Pratama", text: "this one: the client wants it shown" });
});

test("splitWho leaves anything else alone: Base items, GitLab titles, a title that has no person in front", () => {
  assert.equal(splitWho({ source: "lark", kind: "base", title: "Board Backend Team: Eka Putra commented on X" }), null);
  assert.equal(splitWho({ source: "gitlab", kind: "mentioned", title: "!471 Timeout: on export" }), null);
  assert.equal(splitWho({ source: "lark", kind: "group", title: "deploy at 3 without a name" }), null);
  assert.equal(splitWho({ source: "lark", kind: "group", title: "x".repeat(80) + ": too long for a name" }), null);
});

test("splitAuthor takes the author off the end of a GitLab meta line", () => {
  assert.deepEqual(splitAuthor({ source: "gitlab", meta: "services/ui-distribution · sari" }), { where: "services/ui-distribution", author: "sari" });
  assert.equal(splitAuthor({ source: "gitlab", meta: "services/ui-distribution" }), null);
  assert.equal(splitAuthor({ source: "lark", meta: "backend · Lark" }), null);
});
