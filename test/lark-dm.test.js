import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, parseConfig } from "../mod/config.js";
import { fetchSelfId, parseDms, fetchDms, larkDmSource } from "../mod/lark.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/lark-dm.json", import.meta.url), "utf8"));
const messages = fixture.data.messages;
const SELF = "ou_me";
const cfg = (obj) => parseConfig(JSON.stringify(obj)).config;
const ok = (obj) => async () => ({ code: 0, stdout: JSON.stringify(obj), stderr: "" });

test("two messages from one partner become one item with count 2 and both msgIds", () => {
  const items = parseDms(messages, DEFAULTS, SELF);
  const dimas = items.find((i) => i.id === "lk:dm:oc_dimas");
  assert.equal(dimas.count, 2);
  assert.deepEqual(dimas.msgIds.sort(), ["om_1", "om_2"]);
  assert.equal(dimas.source, "lark");
  assert.equal(dimas.kind, "dm");
  assert.equal(dimas.level, "notify");
});

test("messages sent by me are dropped", () => {
  const items = parseDms(messages, DEFAULTS, SELF);
  assert.ok(!items.some((i) => i.msgIds.includes("om_3")));
});

test("the item shows the newest message by time, not by position, flattened to one line", () => {
  const dimas = parseDms(messages, DEFAULTS, SELF).find((i) => i.id === "lk:dm:oc_dimas");
  assert.equal(dimas.title, "Dimas: udah gue push silakan dicek");
  assert.equal(dimas.time, new Date(2026, 11, 16, 10, 17).getTime());
});

test("dm level comes from config and a bot sender still counts", () => {
  const items = parseDms(messages, cfg({ sources: { lark: { dm: "list" } } }), SELF);
  assert.deepEqual(items.map((i) => i.level), ["list", "list"]);
  assert.ok(items.some((i) => i.id === "lk:dm:oc_approval_bot"));
});

test("an unparseable create_time does not drop the message", () => {
  const odd = [{ ...messages[0], message_id: "om_x", create_time: "kemarin" }];
  const [item] = parseDms(odd, DEFAULTS, SELF);
  assert.equal(item.count, 1);
  assert.ok(Number.isFinite(item.time));
});

test("fetchDms sends an ISO start with a local offset, 5 minutes before since", async () => {
  let args;
  const since = Date.UTC(2026, 11, 16, 3, 0, 0);
  await fetchDms(async (_c, a) => { args = a; return { code: 0, stdout: JSON.stringify(fixture), stderr: "" }; }, DEFAULTS, since, SELF);
  assert.deepEqual(args.slice(0, 5), ["im", "+messages-search", "--chat-type", "p2p", "--as"]);
  assert.ok(args.includes("--no-reactions"));
  const start = args[args.indexOf("--start") + 1];
  assert.match(start, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(start), since - 5 * 60_000);
});

test("fetchDms returns items from stdout", async () => {
  const r = await fetchDms(ok(fixture), DEFAULTS, Date.now(), SELF);
  assert.equal(r.error, undefined);
  assert.equal(r.items.length, 2);
});

test("fetchDms reports a failing exec, a throwing exec, non-JSON, and ok:false", async () => {
  const failed = await fetchDms(async () => ({ code: 1, stdout: "", stderr: "token expired" }), DEFAULTS, 0, SELF);
  assert.match(failed.error, /token expired/);
  const threw = await fetchDms(async () => { throw new Error("lark-cli not found"); }, DEFAULTS, 0, SELF);
  assert.match(threw.error, /lark-cli not found/);
  const junk = await fetchDms(async () => ({ code: 0, stdout: "oops", stderr: "" }), DEFAULTS, 0, SELF);
  assert.match(junk.error, /bukan JSON/);
  const notOk = await fetchDms(ok({ ok: false, error: { message: "no permission" } }), DEFAULTS, 0, SELF);
  assert.match(notOk.error, /no permission/);
  for (const r of [failed, threw, junk, notOk]) assert.deepEqual(r.items, []);
});

test("fetchSelfId reads identities.user.openId from lark-cli auth status", async () => {
  let call;
  const id = await fetchSelfId(async (c, a) => { call = [c, ...a]; return { code: 0, stdout: JSON.stringify({ identities: { user: { openId: "ou_me", status: "ready" } } }), stderr: "" }; });
  assert.equal(id, "ou_me");
  assert.deepEqual(call, ["lark-cli", "auth", "status"]);
});

test("fetchSelfId rejects when there is no user login", async () => {
  await assert.rejects(fetchSelfId(ok({ identities: { user: { status: "not_logged_in" } } })), /user/i);
  await assert.rejects(fetchSelfId(async () => ({ code: 1, stdout: "", stderr: "boom" })), /boom/);
});

test("larkDmSource is a delta source, enabled unless dm is off, and resolves the self id lazily", async () => {
  let asked = 0;
  const src = larkDmSource(ok(fixture), async () => { asked++; return SELF; });
  assert.equal(src.key, "lark-dm");
  assert.equal(src.mode, "delta");
  assert.equal(src.enabled(DEFAULTS), true);
  assert.equal(src.enabled(cfg({ sources: { lark: { dm: "off" } } })), false);
  assert.equal(asked, 0);
  const r = await src.fetch(Date.now(), DEFAULTS);
  assert.equal(r.items.length, 2);
  assert.equal(asked, 1);
});

test("larkDmSource turns a self-id failure into an error result", async () => {
  const src = larkDmSource(ok(fixture), async () => { throw new Error("no login"); });
  const r = await src.fetch(Date.now(), DEFAULTS);
  assert.deepEqual(r.items, []);
  assert.match(r.error, /no login/);
});

test("a non-zero exit with a JSON error on stdout reports that message, not just the exit code", async () => {
  const stdout = JSON.stringify({ ok: false, error: { message: "missing scope approval:task:read", hint: "run lark-cli auth login" } });
  const r = await fetchDms(async () => ({ code: 3, stdout, stderr: "" }), DEFAULTS, 0, SELF);
  assert.match(r.error, /missing scope approval:task:read/);
});


test("polled items carry no message text beyond the title: bodies are read live when the popup opens", () => {
  for (const it of parseDms(messages, DEFAULTS, SELF)) assert.equal(it.lines, undefined);
});

test("a conversation with only my own messages produces no item", () => {
  assert.deepEqual(parseDms([messages[2]], DEFAULTS, SELF), []);
});

test("a DM item records its newest message id", () => {
  const dimas = parseDms(messages, DEFAULTS, SELF).find((i) => i.id === "lk:dm:oc_dimas");
  assert.ok(["om_1", "om_2"].includes(dimas.latest));
  assert.equal(dimas.latest, messages.filter((m) => dimas.msgIds.includes(m.message_id)).sort((a, b) => b.create_time.localeCompare(a.create_time))[0].message_id);
});
