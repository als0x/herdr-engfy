import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, parseConfig } from "../mod/config.js";
import { baseToken, cardText, cardRecordUrl, resolveBaseNames, parseDms, larkDmSource } from "../mod/lark.js";
import { kindLabel } from "../mod/format.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/lark-base.json", import.meta.url), "utf8"));
const SELF = "ou_me";
const cfg = (obj) => parseConfig(JSON.stringify(obj)).config;
const names = new Set(["Board Backend Team"]);
const [first, second] = fx.messages;

test("baseToken takes a token from a Base URL or a bare token", () => {
  assert.equal(baseToken("https://example.larksuite.com/base/BaseTok3nExample?table=tblx&view=vew1"), "BaseTok3nExample");
  assert.equal(baseToken("  BaseTok3nExample "), "BaseTok3nExample");
  assert.equal(baseToken("https://x.larksuite.com/docx/abc"), null);
  assert.equal(baseToken(""), null);
});

test("cardText flattens a card to one readable line", () => {
  assert.equal(cardText(first.content), "Rina Sari mentioned you in a comment on Move invoice setting...: Feedback : check again");
  assert.equal(cardText(second.content), "Alice Smith commented on Migration Member Attributes: Already covered");
  assert.equal(cardText("plain text"), "plain text");
});

test("cardRecordUrl pulls the record URL out of the applink wrapper", () => {
  assert.equal(cardRecordUrl(first.content), "https://example.larksuite.com/record/REC111");
  assert.equal(cardRecordUrl("no link here"), null);
});

test("resolveBaseNames maps tokens to Base names and warns about the ones it cannot read", async () => {
  const calls = [];
  const exec = async (_c, a) => {
    calls.push(a);
    return a.includes("BASETOKEN123")
      ? { code: 0, stdout: JSON.stringify(fx.baseGet), stderr: "" }
      : { code: 1, stdout: "", stderr: "not found" };
  };
  const cache = new Map();
  const r = await resolveBaseNames(exec, ["https://h.larksuite.com/base/BASETOKEN123?table=t", "BADTOKEN", "https://h.larksuite.com/docx/zzz"], cache);
  assert.deepEqual([...r.names], ["Board Backend Team"]);
  assert.equal(r.warnings.length, 2);
  assert.ok(r.warnings.some((w) => w.includes("BADTOKEN")));
  assert.deepEqual(calls[0].slice(0, 2), ["base", "+base-get"]);
  await resolveBaseNames(exec, ["BASETOKEN123"], cache);
  assert.equal(calls.filter((a) => a.includes("BASETOKEN123")).length, 1);
});

test("parseDms: messages from a registered Base become one kind 'base' item, other bot DMs stay dm", () => {
  const items = parseDms(fx.messages, DEFAULTS, SELF, names);
  const base = items.find((i) => i.kind === "base");
  assert.equal(base.id, "lk:base:oc_basebot");
  assert.equal(base.count, 2);
  assert.deepEqual(base.msgIds.sort(), ["om_b1", "om_b2"]);
  assert.equal(base.level, "notify");
  assert.equal(base.title, "Board Backend Team: Alice Smith commented on Migration Member Attributes: Already covered");
  assert.equal(base.url, "https://example.larksuite.com/record/REC222");
  assert.equal(items.find((i) => i.id === "lk:dm:oc_other_bot").kind, "dm");
});

test("parseDms without registered Bases leaves everything a dm", () => {
  assert.ok(parseDms(fx.messages, DEFAULTS, SELF).every((i) => i.kind === "dm"));
});

test("parseDms: base level comes from sources.lark.base; off drops the item", () => {
  const list = parseDms(fx.messages, cfg({ sources: { lark: { base: "list" } } }), SELF, names);
  assert.equal(list.find((i) => i.kind === "base").level, "list");
  const off = parseDms(fx.messages, cfg({ sources: { lark: { base: "off" } } }), SELF, names);
  assert.ok(!off.some((i) => i.kind === "base"));
});

test("a user (non-app) sender that happens to share the name is not a Base", () => {
  const human = [{ ...first, sender: { ...first.sender, sender_type: "user" } }];
  assert.equal(parseDms(human, DEFAULTS, SELF, names)[0].kind, "dm");
});

test("kindLabel names base", () => assert.equal(kindLabel("base"), "Lark Base"));

test("larkDmSource resolves registered Bases each fetch and reports unreadable ones as warnings", async () => {
  const exec = async (_c, a) => {
    if (a[0] === "base") return { code: 1, stdout: "", stderr: "nope" };
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { messages: fx.messages } }), stderr: "" };
  };
  const src = larkDmSource(exec, async () => SELF);
  const r = await src.fetch(Date.now(), cfg({ filters: { lark_bases: ["BADTOKEN"] } }));
  assert.ok(r.warnings.some((w) => w.includes("BADTOKEN")));
  assert.ok(r.items.every((i) => i.kind === "dm"));
});

test("dm source fingerprint and enabled account for the Base settings", () => {
  const src = larkDmSource(async () => ({ code: 0, stdout: "{}", stderr: "" }), async () => SELF);
  const base = src.fingerprint(DEFAULTS);
  assert.notEqual(src.fingerprint(cfg({ filters: { lark_bases: ["x"] } })), base);
  assert.notEqual(src.fingerprint(cfg({ sources: { lark: { base: "off" } } })), base);
  assert.equal(src.enabled(cfg({ sources: { lark: { dm: "off" } }, filters: { lark_bases: ["x"] } })), true);
  assert.equal(src.enabled(cfg({ sources: { lark: { dm: "off" } } })), false);
  assert.equal(src.enabled(cfg({ sources: { lark: { dm: "off", base: "off" } }, filters: { lark_bases: ["x"] } })), false);
});
