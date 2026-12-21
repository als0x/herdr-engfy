import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, parseConfig } from "../mod/config.js";
import { resolveGroups, parseGroupMessages, fetchGroups, larkGroupSource, larkDmSource } from "../mod/lark.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/lark-groups.json", import.meta.url), "utf8"));
const SELF = "ou_me";
const cfg = (obj) => parseConfig(JSON.stringify(obj)).config;
const names = new Map(fx.chats.data.chats.map((c) => [c.chat_id, c.name]));
const many = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ chat_id: "oc_" + i, name: extra[i] ?? "group" + i }));

test("resolveGroups: only the named groups are fetched, however far down the list they are", () => {
  const chats = many(25, { 24: "backend" });
  const r = resolveGroups(chats, cfg({ filters: { lark_groups: ["backend"] } }));
  assert.deepEqual(r.fetchIds, ["oc_24"]);
  assert.ok(!r.warnings.some((w) => /selected/.test(w)), "one named group is no reason to warn about too many named");
});

test("resolveGroups: more than 20 named groups are cut to 20 with a warning", () => {
  const chats = many(25);
  const r = resolveGroups(chats, cfg({ filters: { lark_groups: chats.map((c) => c.name) } }));
  assert.equal(r.fetchIds.length, 20);
  assert.ok(r.warnings.some((w) => /20/.test(w)));
});

test("resolveGroups: a group cut off past 20 is still checked for messages that @ me ('*' and named alike)", () => {
  const star = resolveGroups(many(25), cfg({ filters: { lark_groups: ["*"] } }));
  assert.deepEqual(star.mentionIds, ["oc_20", "oc_21", "oc_22", "oc_23", "oc_24"]);
  const chats = many(25);
  const named = resolveGroups(chats, cfg({ filters: { lark_groups: chats.slice(0, 22).map((c) => c.name) } }));
  assert.deepEqual(named.mentionIds, ["oc_20", "oc_21", "oc_22", "oc_23", "oc_24"], "two named ones past 20, and the three that are not named");
  assert.deepEqual(resolveGroups(many(5), cfg({ filters: { lark_groups: ["*"] } })).mentionIds, [], "nothing cut, nothing extra");
});

test("resolveGroups: an empty lark_groups fetches no group at all", () => {
  const r = resolveGroups(many(3), cfg({ filters: { lark_groups: [] } }));
  assert.deepEqual(r.fetchIds, []);
  assert.deepEqual(r.notifyIds, []);
});

test("resolveGroups: '*' notifies for every group but still fetches only 20", () => {
  const r = resolveGroups(many(25), cfg({ filters: { lark_groups: ["*"] } }));
  assert.equal(r.fetchIds.length, 20);
  assert.equal(r.notifyIds.length, 25);
});

test("resolveGroups: only the named group is in notifyIds", () => {
  const r = resolveGroups(many(3, { 1: "backend" }), cfg({ filters: { lark_groups: ["backend"] } }));
  assert.deepEqual(r.notifyIds, ["oc_1"]);
  assert.deepEqual(r.fetchIds, ["oc_1"]);
});

test("resolveGroups: an unknown name warns and does not throw; names match case-insensitively", () => {
  const r = resolveGroups(many(2, { 0: "Backend" }), cfg({ filters: { lark_groups: ["backend", "ghost"] } }));
  assert.deepEqual(r.notifyIds, ["oc_0"]);
  assert.ok(r.warnings.some((w) => w.includes("ghost")));
});

test("resolveGroups: two groups with the same name are both used", () => {
  const r = resolveGroups([{ chat_id: "a", name: "backend" }, { chat_id: "b", name: "backend" }], cfg({ filters: { lark_groups: ["backend"] } }));
  assert.deepEqual(r.notifyIds.sort(), ["a", "b"]);
});

test("parseGroupMessages: one item per group, own messages dropped", () => {
  const items = parseGroupMessages(fx.messages.data.messages, names, cfg({ filters: { lark_groups: ["backend"] } }), SELF);
  const backend = items.find((i) => i.id === "lk:grp:oc_backend");
  const random = items.find((i) => i.id === "lk:grp:oc_random");
  assert.equal(backend.count, 2);
  assert.deepEqual(backend.msgIds.sort(), ["om_g1", "om_g2"]);
  assert.equal(backend.level, "notify");
  assert.equal(random.level, "notify");
  assert.equal(backend.kind, "group");
  assert.equal(backend.title, "Dave: @Me please check PR");
  assert.equal(backend.meta, "Backend · Lark");
});

test("parseGroupMessages: only_mention filters before merging", () => {
  const items = parseGroupMessages(fx.messages.data.messages, names, cfg({ filters: { lark_group_only_mention: true } }), SELF);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 1);
  assert.deepEqual(items[0].msgIds, ["om_g2"]);
});

test("parseGroupMessages: a message without a mentions field is not a mention", () => {
  const msg = { ...fx.messages.data.messages[0] };
  assert.deepEqual(parseGroupMessages([msg], names, cfg({ filters: { lark_group_only_mention: true } }), SELF), []);
});

const withMuted = { ok: true, data: { chats: [...fx.chats.data.chats, { chat_id: "oc_muted", name: "Quiet" }], has_more: false } };
const router = (calls) => async (_c, args) => {
  calls.push(args);
  if (args[1] === "+chat-list") return { code: 0, stdout: JSON.stringify(args.includes("--exclude-muted") ? fx.chats : withMuted), stderr: "" };
  return { code: 0, stdout: JSON.stringify(fx.messages), stderr: "" };
};

test("fetchGroups: lists chats with --exclude-muted, then searches by chat ids", async () => {
  const calls = [];
  const r = await fetchGroups(router(calls), DEFAULTS, Date.now(), SELF);
  assert.equal(r.error, undefined);
  assert.equal(r.items.length, 2);
  assert.ok(calls[0].includes("--exclude-muted"));
  assert.ok(calls[0].includes("--page-all"));
  assert.equal(calls[0][calls[0].indexOf("--sort") + 1], "active_time");
  assert.equal(calls[2][calls[2].indexOf("--chat-id") + 1], "oc_backend,oc_random");
  assert.ok(!calls[2].includes("--is-at-me"));
  assert.match(calls[2][calls[2].indexOf("--start") + 1], /^\d{4}-\d\d-\d\dT/);
});

test("fetchGroups: --exclude-muted only when lark_respect_mute, --is-at-me only when only_mention", async () => {
  const calls = [];
  await fetchGroups(router(calls), cfg({ filters: { lark_respect_mute: false, lark_group_only_mention: true } }), Date.now(), SELF);
  assert.ok(!calls[0].includes("--exclude-muted"));
  assert.equal(calls.filter((a) => a[1] === "+chat-list").length, 1, "muted groups are read in full, so there is no second list");
  assert.ok(calls[1].includes("--is-at-me"));
});

test("fetchGroups: the chat list is cached for 10 minutes in the given cache object", async () => {
  const calls = [];
  const cache = {};
  await fetchGroups(router(calls), DEFAULTS, Date.now(), SELF, cache);
  await fetchGroups(router(calls), DEFAULTS, Date.now(), SELF, cache);
  assert.equal(calls.filter((a) => a[1] === "+chat-list").length, 2, "the list without muted groups and the full list, once");
  assert.equal(calls.filter((a) => a[1] === "+messages-search").length, 4, "two per cycle: the followed groups, and the mentions in the muted one");
  cache.at -= 11 * 60_000;
  await fetchGroups(router(calls), DEFAULTS, Date.now(), SELF, cache);
  assert.equal(calls.filter((a) => a[1] === "+chat-list").length, 4);
});

test("fetchGroups: warnings are returned and a failing chat-list is an error", async () => {
  const r = await fetchGroups(router([]), cfg({ filters: { lark_groups: ["ghost"] } }), Date.now(), SELF);
  assert.ok(r.warnings.some((w) => w.includes("ghost")));
  const bad = await fetchGroups(async () => ({ code: 1, stdout: "", stderr: "no scope" }), DEFAULTS, Date.now(), SELF);
  assert.deepEqual(bad.items, []);
  assert.match(bad.error, /no scope/);
});

test("fetchGroups: a failing search is an error, and no groups means no search", async () => {
  const exec = async (_c, args) => args[1] === "+chat-list" ? { code: 0, stdout: JSON.stringify(fx.chats), stderr: "" } : { code: 1, stdout: "", stderr: "rate limited" };
  assert.match((await fetchGroups(exec, DEFAULTS, Date.now(), SELF)).error, /rate limited/);
  const calls = [];
  const empty = await fetchGroups(async (_c, a) => { calls.push(a); return { code: 0, stdout: JSON.stringify({ ok: true, data: { chats: [] } }), stderr: "" }; }, DEFAULTS, Date.now(), SELF);
  assert.deepEqual(empty.items, []);
  assert.equal(calls.length, 2, "the two chat lists, and no search");
});

test("larkGroupSource: delta source, enabled unless group is off, error when self id fails", async () => {
  const src = larkGroupSource(router([]), async () => SELF);
  assert.equal(src.key, "lark-group");
  assert.equal(src.mode, "delta");
  assert.equal(src.enabled(DEFAULTS), true);
  assert.equal(src.enabled(cfg({ sources: { lark: { group: "off" } } })), false);
  assert.equal((await src.fetch(Date.now(), DEFAULTS)).items.length, 2);
  const broken = larkGroupSource(router([]), async () => { throw new Error("no login"); });
  assert.match((await broken.fetch(Date.now(), DEFAULTS)).error, /no login/);
});

test("source fingerprints: group changes with group level, names, mention and mute flags; dm with dm level", () => {
  const g = larkGroupSource(router([]), async () => SELF);
  const base = g.fingerprint(DEFAULTS);
  for (const change of [{ sources: { lark: { group: "list" } } }, { filters: { lark_groups: ["a"] } }, { filters: { lark_group_only_mention: true } }, { filters: { lark_respect_mute: false } }]) {
    assert.notEqual(g.fingerprint(cfg(change)), base);
  }
  assert.equal(g.fingerprint(cfg({ interval_seconds: 90 })), base);
  const d = larkDmSource(router([]), async () => SELF);
  assert.notEqual(d.fingerprint(cfg({ sources: { lark: { dm: "list" } } })), d.fingerprint(DEFAULTS));
  assert.equal(d.fingerprint(cfg({ filters: { lark_groups: ["a"] } })), d.fingerprint(DEFAULTS));
});


test("polled group items carry no message text beyond the title", () => {
  for (const it of parseGroupMessages(fx.messages.data.messages, names, DEFAULTS, SELF)) assert.equal(it.lines, undefined);
});

test("a bot card in a group reads as plain text in the title, not as <card> markup with open ids", () => {
  const card = { ...fx.messages.data.messages[0], msg_type: "interactive", content: '<card title="Hello">\n@Alice Reed(ou_0123456789abcdef0123456789abcdef) Hi Alice [see](https://x.example/1)\n</card>', create_time: "2099-01-01 00:00" };
  const items = parseGroupMessages([...fx.messages.data.messages, card], names, DEFAULTS, SELF);
  const title = items.find((i) => i.msgIds.includes(card.message_id)).title;
  assert.doesNotMatch(title, /<card|ou_/);
  assert.match(title, /Alice Reed Hi Alice see/);
});

test("a group item records which message is the newest (an id only)", () => {
  const base = { chat_id: "oc_b", msg_type: "text", content: "x", sender: { id: "ou_x", name: "Rina" } };
  const items = parseGroupMessages([{ ...base, message_id: "om_old", create_time: "2099-01-01 09:00" }, { ...base, message_id: "om_new", create_time: "2099-01-01 10:00" }], new Map([["oc_b", "backend"]]), DEFAULTS, SELF);
  assert.equal(items[0].latest, "om_new");
  assert.equal(items[0].thread, undefined);
});

test("resolveGroups: every group that is not named goes to mentionIds, however many; '*' has none", () => {
  const named = resolveGroups(many(3, { 1: "backend" }), cfg({ filters: { lark_groups: ["backend"] } }));
  assert.deepEqual(named.mentionIds, ["oc_0", "oc_2"]);
  assert.deepEqual(resolveGroups(many(3), cfg({ filters: { lark_groups: ["*"] } })).mentionIds, []);
  const big = resolveGroups(many(60), cfg({ filters: { lark_groups: ["group0"] } }));
  assert.equal(big.mentionIds.length, 59);
  assert.deepEqual(big.warnings, []);
});

test("fetchGroups: groups that are not named are searched too, but only for messages that @ me", async () => {
  const calls = [];
  await fetchGroups(router(calls), cfg({ filters: { lark_groups: ["backend"] } }), Date.now(), SELF);
  const searches = calls.filter((a) => a[1] === "+messages-search");
  assert.equal(searches.length, 2);
  const all = searches.find((a) => !a.includes("--is-at-me")), mentions = searches.find((a) => a.includes("--is-at-me"));
  assert.equal(all[all.indexOf("--chat-id") + 1], "oc_backend");
  // One search over every group, not one per group: a quiet group is found as well as a busy one.
  assert.ok(!mentions.includes("--chat-id"));
  assert.equal(mentions[mentions.indexOf("--chat-type") + 1], "group");
});

test("fetchGroups: of a search for mentions only the groups that are not named are kept", async () => {
  const msg = (id, chat) => ({ ...fx.messages.data.messages[1], message_id: id, chat_id: chat, chat_name: chat, mentions: [{ id: SELF }] });
  const exec = async (_c, args) => {
    if (args[1] === "+chat-list") return { code: 0, stdout: JSON.stringify(fx.chats), stderr: "" };
    const data = args.includes("--is-at-me")
      ? [msg("m1", "oc_random"), msg("m2", "oc_backend"), msg("m3", "oc_muted_or_unknown")]
      : [msg("m4", "oc_backend")];
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { messages: data } }), stderr: "" };
  };
  const r = await fetchGroups(exec, cfg({ filters: { lark_groups: ["backend"] } }), Date.now(), SELF);
  const ids = r.items.flatMap((i) => i.msgIds).sort();
  assert.deepEqual(ids, ["m1", "m4"]);
});

test("fetchGroups: with lark_groups [] only mentions are searched; '*' makes one search", async () => {
  const none = [];
  await fetchGroups(router(none), cfg({ filters: { lark_groups: [] } }), Date.now(), SELF);
  const s = none.filter((a) => a[1] === "+messages-search");
  assert.equal(s.length, 1);
  assert.ok(s[0].includes("--is-at-me"));
  const star = [];
  const noMuted = async (_c, args) => { star.push(args); return { code: 0, stdout: JSON.stringify(args[1] === "+chat-list" ? fx.chats : fx.messages), stderr: "" }; };
  await fetchGroups(noMuted, DEFAULTS, Date.now(), SELF);
  assert.equal(star.filter((a) => a[1] === "+messages-search").length, 1, "no muted group, no search for its mentions");
});

test("parseGroupMessages: a message from a group that is not named is a mention item at the group level", () => {
  const items = parseGroupMessages(fx.messages.data.messages, names, cfg({ filters: { lark_groups: ["backend"] } }), SELF);
  const random = items.find((i) => i.id === "lk:grp:oc_random");
  assert.equal(random.mentioned, true);
  assert.equal(random.level, "notify");
  assert.ok(!items.find((i) => i.id === "lk:grp:oc_backend").mentioned);
});

const mention = (id, chat) => ({ ...fx.messages.data.messages[1], message_id: id, chat_id: chat, chat_name: chat, mentions: [{ id: SELF }] });
const mutedExec = (calls, found) => async (_c, args) => {
  calls.push(args);
  if (args[1] === "+chat-list") return { code: 0, stdout: JSON.stringify(args.includes("--exclude-muted") ? fx.chats : withMuted), stderr: "" };
  return { code: 0, stdout: JSON.stringify({ ok: true, data: { messages: args.includes("--is-at-me") ? found : [] } }), stderr: "" };
};

test("fetchGroups: a message that @ me in a group I muted still shows, as a mention item; the group is not read in full", async () => {
  const calls = [];
  const r = await fetchGroups(mutedExec(calls, [mention("m1", "oc_muted")]), DEFAULTS, Date.now(), SELF);
  const it = r.items.find((i) => i.id === "lk:grp:oc_muted");
  assert.ok(it, "the mention in the muted group is an item");
  assert.equal(it.mentioned, true, "a mention is kept even if lark_groups stops naming the group");
  assert.equal(it.meta, "Quiet · Lark", "the muted group's name comes from the full list");
  assert.ok(!calls.some((a) => a[1] === "+messages-search" && (a[a.indexOf("--chat-id") + 1] ?? "").includes("oc_muted")), "never fetched by chat id");
});

test("fetchGroups: with lark_groups [] the mentions in muted groups are found as well", async () => {
  const r = await fetchGroups(mutedExec([], [mention("m1", "oc_muted")]), cfg({ filters: { lark_groups: [] } }), Date.now(), SELF);
  assert.deepEqual(r.items.map((i) => i.id), ["lk:grp:oc_muted"]);
});

test("fetchGroups: a muted group that cannot be listed degrades to the old behaviour with a warning, and is tried again at the next cycle", async () => {
  const calls = [];
  const exec = async (_c, args) => {
    calls.push(args);
    if (args[1] === "+chat-list") return args.includes("--exclude-muted") ? { code: 0, stdout: JSON.stringify(fx.chats), stderr: "" } : { code: 1, stdout: "", stderr: "boom" };
    return { code: 0, stdout: JSON.stringify(fx.messages), stderr: "" };
  };
  const cache = {};
  const r = await fetchGroups(exec, DEFAULTS, Date.now(), SELF, cache);
  assert.equal(r.error, undefined, "the groups I follow still load");
  assert.ok(r.items.length > 0);
  assert.ok(r.warnings.some((w) => /muted/.test(w)));
  await fetchGroups(exec, DEFAULTS, Date.now(), SELF, cache);
  assert.equal(calls.filter((a) => a[1] === "+chat-list" && !a.includes("--exclude-muted")).length, 2);
});

test("parseGroupMessages: a message in a muted group that does not @ me is dropped, whatever lark_group_only_mention says", () => {
  const plain = { ...fx.messages.data.messages[0], chat_id: "oc_muted", message_id: "m9", mentions: [] };
  const items = parseGroupMessages([plain, mention("m1", "oc_muted")], new Map([["oc_muted", "Quiet"]]), cfg({ filters: { lark_group_only_mention: false } }), SELF, new Set(["oc_muted"]));
  assert.deepEqual(items.map((i) => i.msgIds), [["m1"]]);
  assert.equal(items[0].mentioned, true);
});
