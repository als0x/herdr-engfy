import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, parseConfig } from "../mod/config.js";
import { gitlabLevel, larkLevel, allowProject } from "../mod/levels.js";

const cfg = (obj) => parseConfig(JSON.stringify(obj)).config;

test("gitlabLevel follows config for known actions", () => {
  assert.equal(gitlabLevel(DEFAULTS, "review_requested"), "notify");
  assert.equal(gitlabLevel(DEFAULTS, "build_failed"), "notify");
  assert.equal(gitlabLevel(DEFAULTS, "mentioned"), "list");
});

test("gitlabLevel gives list to an unknown action_name", () => {
  assert.equal(gitlabLevel(DEFAULTS, "directly_addressed"), "list");
});

test("gitlabLevel honours off and an override of an unknown action", () => {
  assert.equal(gitlabLevel(cfg({ sources: { gitlab: { build_failed: "off" } } }), "build_failed"), "off");
  assert.equal(gitlabLevel(cfg({ sources: { gitlab: { directly_addressed: "notify" } } }), "directly_addressed"), "notify");
});

test("larkLevel group: only named groups notify", () => {
  const c = cfg({ filters: { lark_groups: ["backend"] } });
  assert.equal(larkLevel(c, "group", "backend"), "notify");
  assert.equal(larkLevel(c, "group", "random"), "list");
});

test("larkLevel group: '*' notifies for any group", () => {
  const c = cfg({ filters: { lark_groups: ["*"] } });
  assert.equal(larkLevel(c, "group", "anything"), "notify");
});

test("larkLevel group: empty list means every group is list", () => {
  const c = cfg({ filters: { lark_groups: [] } });
  assert.equal(larkLevel(c, "group", "backend"), "list");
});

test("larkLevel group: source level off wins, list caps everything", () => {
  assert.equal(larkLevel(cfg({ sources: { lark: { group: "off" } } }), "group", "backend"), "off");
  assert.equal(larkLevel(cfg({ sources: { lark: { group: "list" }, }, filters: { lark_groups: ["*"] } }), "group", "backend"), "list");
});

test("larkLevel group: names match case-insensitively", () => {
  const c = cfg({ filters: { lark_groups: ["backend"] } });
  assert.equal(larkLevel(c, "group", "Backend"), "notify");
});

test("larkLevel dm and approval ignore lark_groups", () => {
  const c = cfg({ filters: { lark_groups: [] } });
  assert.equal(larkLevel(c, "dm"), "notify");
  assert.equal(larkLevel(c, "approval"), "notify");
  assert.equal(larkLevel(cfg({ sources: { lark: { dm: "off" } } }), "dm"), "off");
});

test("allowProject: empty filter allows everything, including a null project", () => {
  assert.equal(allowProject(DEFAULTS, { name: "billing-api", path_with_namespace: "grp/billing-api" }), true);
  assert.equal(allowProject(DEFAULTS, null), true);
});

test("allowProject: a filter matches by name or by full path, and rejects null", () => {
  const c = cfg({ filters: { gitlab_projects: ["billing-api", "grp/web"] } });
  assert.equal(allowProject(c, { name: "billing-api", path_with_namespace: "x/billing-api" }), true);
  assert.equal(allowProject(c, { name: "web", path_with_namespace: "grp/web" }), true);
  assert.equal(allowProject(c, { name: "other", path_with_namespace: "grp/other" }), false);
  assert.equal(allowProject(c, null), false);
});
