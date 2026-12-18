import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, parseConfig } from "../mod/config.js";

const parse = (obj) => parseConfig(JSON.stringify(obj));

test("defaults match the spec", () => {
  assert.equal(DEFAULTS.interval_seconds, 45);
  assert.equal(DEFAULTS.filters.lark_group_only_mention, false);
  assert.deepEqual(DEFAULTS.filters.lark_groups, ["*"]);
});

test("missing file gives defaults and a 'not found' warning", () => {
  const { config, warnings } = parseConfig(null);
  assert.deepEqual(config, DEFAULTS);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /not found/);
});

test("interval below the minimum is clamped to 5", () => {
  assert.equal(parse({ interval_seconds: 2 }).config.interval_seconds, 5);
});

test("interval of wrong type or sign falls back to 45 with one warning", () => {
  for (const bad of ["45", -3, null]) {
    const { config, warnings } = parse({ interval_seconds: bad });
    assert.equal(config.interval_seconds, 45, String(bad));
    assert.equal(warnings.length, 1, String(bad));
  }
});

test("a valid interval is kept without warnings", () => {
  const { config, warnings } = parse({ interval_seconds: 60 });
  assert.equal(config.interval_seconds, 60);
  assert.deepEqual(warnings, []);
});

test("text that is not JSON gives defaults and a config warning", () => {
  const { config, warnings } = parseConfig("{nope");
  assert.deepEqual(config, DEFAULTS);
  assert.match(warnings[0], /config/);
});

test("valid JSON that is not an object gives defaults and a warning", () => {
  for (const text of ["null", "[]", "45", '"x"']) {
    const { config, warnings } = parseConfig(text);
    assert.deepEqual(config, DEFAULTS, text);
    assert.equal(warnings.length, 1, text);
  }
});

test("sources as an array and filters as null fall back to defaults with warnings", () => {
  const a = parse({ sources: [] });
  assert.deepEqual(a.config.sources, DEFAULTS.sources);
  assert.equal(a.warnings.length, 1);
  const b = parse({ filters: null });
  assert.deepEqual(b.config.filters, DEFAULTS.filters);
  assert.equal(b.warnings.length, 1);
});

test("an invalid level falls back to that key's default with a warning", () => {
  const { config, warnings } = parse({ sources: { gitlab: { mentioned: "loud" } } });
  assert.equal(config.sources.gitlab.mentioned, DEFAULTS.sources.gitlab.mentioned);
  assert.equal(warnings.length, 1);
});

test("a valid level override and an unknown action name are kept", () => {
  const { config, warnings } = parse({ sources: { gitlab: { build_failed: "off", directly_addressed: "notify" }, lark: { group: "list" } } });
  assert.equal(config.sources.gitlab.build_failed, "off");
  assert.equal(config.sources.gitlab.directly_addressed, "notify");
  assert.equal(config.sources.lark.group, "list");
  assert.deepEqual(warnings, []);
});

test("lark_groups that is not an array falls back to ['*'] with a warning", () => {
  const { config, warnings } = parse({ filters: { lark_groups: "backend" } });
  assert.deepEqual(config.filters.lark_groups, ["*"]);
  assert.equal(warnings.length, 1);
});

test("filters keep valid lists and booleans", () => {
  const { config, warnings } = parse({ filters: { lark_groups: ["backend"], gitlab_projects: ["billing-api"], lark_group_only_mention: true, lark_respect_mute: false } });
  assert.deepEqual(config.filters, { gitlab_projects: ["billing-api"], lark_groups: ["backend"], lark_bases: [], lark_group_only_mention: true, lark_respect_mute: false });
  assert.deepEqual(warnings, []);
});

test("gitlab.host must be a string", () => {
  assert.equal(parse({ gitlab: { host: "git.example.com" } }).config.gitlab.host, "git.example.com");
  const bad = parse({ gitlab: { host: 5 } });
  assert.equal(bad.config.gitlab.host, DEFAULTS.gitlab.host);
  assert.equal(bad.warnings.length, 1);
});

test("parseConfig never mutates DEFAULTS", () => {
  const before = JSON.stringify(DEFAULTS);
  parse({ filters: { lark_groups: ["x"] }, sources: { lark: { dm: "off" } } });
  assert.equal(JSON.stringify(DEFAULTS), before);
});

test("lark base: default level notify and an empty lark_bases list", () => {
  assert.equal(DEFAULTS.sources.lark.base, "notify");
  assert.deepEqual(DEFAULTS.filters.lark_bases, []);
});

test("lark_bases must be a string array; a wrong type warns and keeps the default", () => {
  const ok = parse({ filters: { lark_bases: ["https://x.larksuite.com/base/abc", "tok"] } });
  assert.deepEqual(ok.config.filters.lark_bases, ["https://x.larksuite.com/base/abc", "tok"]);
  const bad = parse({ filters: { lark_bases: "tok" } });
  assert.deepEqual(bad.config.filters.lark_bases, []);
  assert.ok(bad.warnings.some((w) => w.includes("lark_bases")));
});

test("an interval of exactly 5 seconds is accepted without a warning", () => {
  const { config, warnings } = parse({ interval_seconds: 5 });
  assert.equal(config.interval_seconds, 5);
  assert.deepEqual(warnings, []);
});

test("item_menu is off by default", () => {
  assert.equal(DEFAULTS.item_menu, "");
  assert.equal(parseConfig(null).config.item_menu, "");
  assert.equal(parse({ interval_seconds: 60 }).config.item_menu, "");
});

test("item_menu takes the name of a mod, or an empty string for off", () => {
  for (const ok of ["my-menu", "inbox_assign", "a", "menu2"]) {
    const { config, warnings } = parse({ item_menu: ok });
    assert.equal(config.item_menu, ok);
    assert.deepEqual(warnings, []);
  }
  const off = parse({ item_menu: "" });
  assert.equal(off.config.item_menu, "");
  assert.deepEqual(off.warnings, []);
});

test("item_menu with anything but a mod name falls back to off with one warning", () => {
  for (const bad of [5, null, true, "Has Space", "../x", "UPPER", " menu", "-lead", "x".repeat(65), "inbox"]) {
    const { config, warnings } = parse({ item_menu: bad });
    assert.equal(config.item_menu, "", String(bad));
    assert.equal(warnings.length, 1, String(bad));
    assert.match(warnings[0], /item_menu/);
  }
});

test("item_menu_label names the entry of the other mod, with a default", () => {
  assert.equal(parseConfig(null).config.item_menu_label, "More\u2026");
  assert.equal(parse({ item_menu_label: "Assign ke agen\u2026" }).config.item_menu_label, "Assign ke agen\u2026");
  assert.equal(parse({ item_menu_label: "  Assign  " }).config.item_menu_label, "Assign");
});

test("item_menu_label that is empty, too long or not a string falls back with one warning", () => {
  for (const bad of ["", "   ", "x".repeat(41), 5, null, {}]) {
    const { config, warnings } = parse({ item_menu_label: bad });
    assert.equal(config.item_menu_label, "More\u2026", String(bad));
    assert.equal(warnings.length, 1, String(bad));
    assert.match(warnings[0], /item_menu_label/);
  }
});

test("preview_messages is how many messages a Lark popup loads: 20 by default, 1 to 50", () => {
  assert.equal(parseConfig(null).config.preview_messages, 20);
  assert.equal(parse({}).config.preview_messages, 20);
  assert.equal(parse({ preview_messages: 35 }).config.preview_messages, 35);
  assert.equal(parse({ preview_messages: 1 }).config.preview_messages, 1);
  assert.equal(parse({ preview_messages: 50 }).config.preview_messages, 50);
  for (const bad of [0, -3, 51, 2.5, "30", null, NaN]) {
    const { config, warnings } = parse({ preview_messages: bad });
    assert.equal(config.preview_messages, 20, String(bad));
    assert.equal(warnings.length, 1, String(bad));
    assert.match(warnings[0], /preview_messages/);
  }
});

test("gitlab_services_focus: empty by default, a list of project paths when given", () => {
  assert.deepEqual(DEFAULTS.gitlab_services_focus, []);
  const r = parse({ gitlab_services_focus: ["payments/api", " web/storefront ", "payments/api", "a/b/c"] });
  assert.deepEqual(r.config.gitlab_services_focus, ["payments/api", "web/storefront", "a/b/c"]); // trimmed, no duplicates
  assert.deepEqual(r.warnings, []);
});

test("gitlab_services_focus: entries that are not a group/project path are dropped with a warning", () => {
  const r = parse({ gitlab_services_focus: ["payments/api", "justaname", "", 7, "a b/c", "x/../y"] });
  assert.deepEqual(r.config.gitlab_services_focus, ["payments/api"]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /gitlab_services_focus/);
});

test("gitlab_services_focus: not a list falls back to empty with a warning, and at most 20 are kept", () => {
  const r = parse({ gitlab_services_focus: "payments/api" });
  assert.deepEqual(r.config.gitlab_services_focus, []);
  assert.match(r.warnings[0], /gitlab_services_focus must be a list/);
  const many = Array.from({ length: 25 }, (_, i) => "g/s" + i);
  const m = parse({ gitlab_services_focus: many });
  assert.equal(m.config.gitlab_services_focus.length, 20);
  assert.match(m.warnings[0], /20/);
});
