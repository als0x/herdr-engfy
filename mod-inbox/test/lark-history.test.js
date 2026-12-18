import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchHistory } from "../mod/lark.js";

const SELF = "ou_me";
const msg = (id, time, who, text, over = {}) => ({
  message_id: id, chat_id: "oc_1", create_time: time, msg_type: "text", content: text,
  sender: { id: who === "me" ? SELF : "ou_" + who, name: who, sender_type: "user" }, ...over,
});
const answer = (messages) => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { messages } }), stderr: "" });
const recorder = (res) => { const calls = []; return { calls, exec: async (_c, a) => { calls.push(a); return typeof res === "function" ? res(a) : res; } }; };

test("fetchHistory asks for the newest 20 messages of the chat the item id names", async () => {
  for (const id of ["lk:dm:oc_1", "lk:grp:oc_1", "lk:base:oc_1"]) {
    const { exec, calls } = recorder(answer([]));
    const r = await fetchHistory(exec, { id }, SELF);
    assert.deepEqual(r, { lines: [] });
    assert.deepEqual(calls[0], ["im", "+chat-messages-list", "--chat-id", "oc_1", "--order", "desc", "--page-size", "20", "--no-reactions", "--as", "user", "--format", "json"]);
  }
});

test("fetchHistory returns lines oldest first, my messages as You, deleted ones dropped", async () => {
  const { exec } = recorder(answer([
    msg("m3", "2026-12-16 10:30", "Rina", "deploy at 3"),
    msg("m2", "2026-12-16 10:25", "me", "ok, I am holding my PR"),
    msg("mx", "2026-12-16 10:22", "Rina", "sent by mistake", { deleted: true }),
    msg("m1", "2026-12-16 10:12", "Dave", "is staging still red?", { thread_id: "omt_1", thread_message_position: "1" }),
  ]));
  const { lines } = await fetchHistory(exec, { id: "lk:grp:oc_1" }, SELF);
  assert.deepEqual(lines.map((l) => [l.id, l.who, !!l.own]), [["m1", "Dave", false], ["m2", "You", true], ["m3", "Rina", false]]);
  assert.deepEqual([lines[0].thread, lines[0].tpos], ["omt_1", 1]);
  assert.equal(lines[0].time, new Date(2026, 11, 16, 10, 12).getTime());
});

test("fetchHistory keeps line breaks and up to 4000 characters, and splits cards, images and files out of the text", async () => {
  const { exec } = recorder(answer([
    msg("m4", "2026-12-16 10:40", "Rina", '<video key="file_v3_x" name="demo.mov" duration="12s" cover_image_key="img_v3_c"/>', { msg_type: "media" }),
    msg("m3", "2026-12-16 10:30", "Dave", "[Image: img_v3_aaa]", { msg_type: "image" }),
    msg("m2", "2026-12-16 10:20", "Tabot", '<card title="Deploy done">\n- migrations 3 of 3\n- time 4m\n</card>', { msg_type: "interactive" }),
    msg("m1", "2026-12-16 10:12", "Rina", "line one\nline two " + "x".repeat(5000)),
  ]));
  const { lines } = await fetchHistory(exec, { id: "lk:dm:oc_1" }, SELF);
  assert.ok(lines[0].text.startsWith("line one\nline two "));
  assert.equal([...lines[0].text].length, 4000);
  assert.deepEqual(lines[1].card, { title: "Deploy done", md: "- migrations 3 of 3\n- time 4m" });
  assert.deepEqual(lines[2].images, ["img_v3_aaa"]);
  assert.equal(lines[2].text, undefined);
  assert.deepEqual(lines[3].file, { kind: "Video", name: "demo.mov", duration: "12s" });
});

test("fetchHistory reports a lark-cli failure and an item id without a chat", async () => {
  const bad = recorder({ code: 1, stdout: JSON.stringify({ ok: false, error: { message: "no permission" } }), stderr: "" });
  assert.deepEqual(await fetchHistory(bad.exec, { id: "lk:grp:oc_1" }, SELF), { error: "no permission" });
  const none = recorder(answer([]));
  assert.match((await fetchHistory(none.exec, { id: "gl:12" }, SELF)).error, /chat/i);
  assert.equal(none.calls.length, 0);
});

test("messages of the same minute keep their chronological order (the API lists newest first)", async () => {
  const { exec } = recorder(answer([msg("m2", "2026-12-16 10:12", "Rina", "kedua"), msg("m1", "2026-12-16 10:12", "Rina", "pertama")]));
  const { lines } = await fetchHistory(exec, { id: "lk:grp:oc_1" }, SELF);
  assert.deepEqual(lines.map((l) => l.id), ["m1", "m2"]);
});

const threadAnswer = (messages, has_more = false) => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { messages, has_more } }), stderr: "" });
const tmsg = (id, time, who, text, pos, over = {}) => msg(id, time, who, text, { thread_id: "omt_1", thread_message_position: String(pos), ...over });

const THREAD_URL = "https://applink.larksuite.com/client/thread/open?open_chat_id=oc_1&open_thread_id=omt_1&openchatid=oc_1&openthreadid=omt_1";
const rootInfo = (id) => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { items: [{ message_id: "x", root_id: id }] } }), stderr: "" });
const mgetAnswer = (m) => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { messages: [m] } }), stderr: "" });
const RAW_LIST = ["api", "GET", "/open-apis/im/v1/messages", "--params", JSON.stringify({ container_id_type: "thread", container_id: "omt_1", page_size: 1, sort_type: "ByCreateTimeDesc" }), "--as", "user", "--format", "json"];
/** Answers like lark-cli: the typed thread list (replies), the raw list (for root_id), and the root fetched by id. */
const threadWorld = ({ replies, rootId = "root", root, has_more = false, rootFails = false }) => recorder((a) => {
  if (a[0] === "api") return rootFails ? { code: 1, stdout: JSON.stringify({ ok: false, error: { message: "nope" } }), stderr: "" } : rootInfo(rootId);
  if (a[1] === "+messages-mget") return mgetAnswer(root);
  return threadAnswer(replies, has_more);
});

test("an item in a thread loads that thread only: the starting message from root_id, then the replies, the triggering one marked", async () => {
  const { exec, calls } = threadWorld({
    replies: [tmsg("r2", "2026-12-16 10:30", "Rina", "deploy at 3", 2), tmsg("r1", "2026-12-16 10:12", "me", "ok I will check", 1), tmsg("r0", "2026-12-16 10:08", "Bayu", "what do you mean?", 0)],
    root: tmsg("root", "2026-12-16 10:05", "Alice", "question", -1),
  });
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL, latest: "r2" }, SELF);
  assert.deepEqual(calls.find((c) => c[1] === "+threads-messages-list"), ["im", "+threads-messages-list", "--thread-id", "omt_1", "--order", "desc", "--page-size", "30", "--no-reactions", "--as", "user", "--format", "json"]);
  assert.deepEqual(calls.find((c) => c[0] === "api"), RAW_LIST);
  assert.deepEqual(calls.find((c) => c[1] === "+messages-mget"), ["im", "+messages-mget", "--message-ids", "root", "--no-reactions", "--as", "user", "--format", "json"]);
  assert.equal(r.thread, true);
  assert.deepEqual(r.lines.map((l) => [l.id, l.who, !!l.own, !!l.hl]), [["root", "Alice", false, false], ["r0", "Bayu", false, false], ["r1", "You", true, false], ["r2", "Rina", false, true]]);
});

test("the thread is read without knowing the newest message id: the starting message does not depend on it", async () => {
  const { exec } = threadWorld({ replies: [tmsg("r2", "2026-12-16 10:30", "Rina", "x", 2), tmsg("r1", "2026-12-16 10:12", "Dave", "y", 1)], root: tmsg("root", "2026-12-16 10:05", "Alice", "question", -1) });
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL }, SELF);
  assert.equal(r.lines[0].id, "root");
  assert.deepEqual(r.lines.filter((l) => l.hl).map((l) => l.id), ["r2"]);
});

test("the replies are handed over as soon as they are read, before the starting message is known", async () => {
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; setTimeout(r, 300); }); // the timeout only keeps a missing feature from hanging the suite
  const exec = async (_c, a) => {
    if (a[0] === "api") { await gate; return rootInfo("root"); }
    if (a[1] === "+messages-mget") return mgetAnswer(tmsg("root", "2026-12-16 10:05", "Alice", "question", -1));
    return threadAnswer([tmsg("r1", "2026-12-16 10:12", "Dave", "y", 1)]);
  };
  const done = fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL, latest: "r1" }, SELF, { onPartial: (p) => { order.push(["partial", p.lines.map((l) => l.id), p.rootPending]); release(); } });
  const r = await done;
  order.push(["final", r.lines.map((l) => l.id)]);
  assert.deepEqual(order, [["partial", ["r1"], true], ["final", ["root", "r1"]]]);
});

test("each step's time is recorded when a trace is given", async () => {
  const trace = [];
  const { exec } = threadWorld({ replies: [tmsg("r1", "2026-12-16 10:12", "Dave", "y", 1)], root: tmsg("root", "2026-12-16 10:05", "Alice", "question", -1) });
  await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL }, SELF, { trace });
  assert.deepEqual(trace.map(([name]) => name).sort(), ["list", "root", "rootId"]);
  assert.ok(trace.every(([, ms]) => Number.isFinite(ms) && ms >= 0));
});

test("when the starting message is already in the thread (a topic group) it is not shown twice", async () => {
  const { exec } = threadWorld({ replies: [tmsg("r1", "2026-12-16 10:12", "Dave", "y", 1), tmsg("root", "2026-12-16 10:05", "Alice", "question", 0)], rootId: "root", root: tmsg("root", "2026-12-16 10:05", "Alice", "question", 0) });
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL, latest: "r1" }, SELF);
  assert.deepEqual(r.lines.map((l) => l.id), ["root", "r1"]);
});

test("if the starting message cannot be fetched the replies still show", async () => {
  const { exec } = threadWorld({ replies: [tmsg("r1", "2026-12-16 10:12", "Dave", "y", 1)], rootFails: true });
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL, latest: "r1" }, SELF);
  assert.deepEqual(r.lines.map((l) => l.id), ["r1"]);
});

test("a thread longer than 20 messages keeps its starting message and the newest 19", async () => {
  const replies = Array.from({ length: 30 }, (_, i) => tmsg("r" + (30 - i), "2026-12-16 11:" + String(59 - i).padStart(2, "0"), "Rina", "reply " + (30 - i), 30 - i));
  const { exec } = threadWorld({ replies, root: tmsg("root", "2026-12-16 10:00", "Alice", "start", -1), has_more: true });
  const { lines } = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL, latest: "r30" }, SELF);
  assert.equal(lines.length, 20);
  assert.equal(lines[0].id, "root");
  assert.equal(lines[1].id, "r12");
  assert.equal(lines.at(-1).id, "r30");
});

test("a thread that cannot be loaded is an error, not a fallback to the whole channel", async () => {
  const { exec, calls } = recorder({ code: 1, stdout: JSON.stringify({ ok: false, error: { message: "no permission" } }), stderr: "" });
  assert.deepEqual(await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL }, SELF), { error: "no permission" });
  assert.equal(calls.every((c) => c[1] !== "+chat-messages-list"), true);
});

test("an item outside a thread loads the last 20 channel messages, the triggering one marked, replies not mixed in", async () => {
  const root = msg("o2", "2026-12-16 12:30", "Rina", "chat", { thread_id: "omt_9", thread_message_position: "-1", thread_replies: [tmsg("hidden", "2026-12-16 12:40", "Dave", "thread reply", 1)] });
  const { exec, calls } = recorder(answer([root, msg("o1", "2026-12-16 12:10", "Budi", "satu")]));
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: "https://applink.larksuite.com/client/chat/open?openChatId=oc_1&position=12", latest: "o2" }, SELF);
  assert.equal(calls[0][1], "+chat-messages-list");
  assert.deepEqual(r.lines.map((l) => [l.id, !!l.hl]), [["o1", false], ["o2", true]]);
  assert.equal(r.thread, undefined);
});

test("outside a thread, without a stored message id, the newest message from someone else is the one marked", async () => {
  const c = recorder(answer([msg("m2", "2026-12-16 10:30", "me", "my reply"), msg("m1", "2026-12-16 10:12", "Budi", "budi's message")]));
  const b = await fetchHistory(c.exec, { id: "lk:grp:oc_1" }, SELF);
  assert.deepEqual(b.lines.filter((l) => l.hl).map((l) => l.id), ["m1"]);
});


test("fetchHistory takes the number of messages from opts.limit (default 20) for a chat", async () => {
  const many = Array.from({ length: 40 }, (_, i) => msg("om_" + i, "2026-12-16 10:" + String(i).padStart(2, "0"), "ann", "m" + i));
  const { exec, calls } = recorder(answer(many));
  const { lines } = await fetchHistory(exec, { id: "lk:grp:oc_1" }, SELF, { limit: 35 });
  assert.equal(calls[0][calls[0].indexOf("--page-size") + 1], "35");
  assert.equal(lines.length, 35);
  assert.equal(lines.at(-1).id, "om_39");
  const small = recorder(answer(many));
  assert.equal((await fetchHistory(small.exec, { id: "lk:grp:oc_1" }, SELF, { limit: 5 })).lines.length, 5);
  const dflt = recorder(answer(many));
  assert.equal((await fetchHistory(dflt.exec, { id: "lk:grp:oc_1" }, SELF)).lines.length, 20);
});

test("a thread follows opts.limit too: the starting message stays on top, then the newest replies", async () => {
  const replies = Array.from({ length: 12 }, (_, i) => tmsg("r" + (11 - i), "2026-12-16 10:" + String(40 - i).padStart(2, "0"), "Rina", "x", 11 - i));
  const { exec } = threadWorld({ replies, root: tmsg("root", "2026-12-16 09:00", "Alice", "question", -1) });
  const r = await fetchHistory(exec, { id: "lk:grp:oc_1", url: THREAD_URL }, SELF, { limit: 5 });
  assert.deepEqual(r.lines.map((l) => l.id), ["root", "r8", "r9", "r10", "r11"]);
  const big = threadWorld({ replies: [], root: tmsg("root", "2026-12-16 09:00", "Alice", "question", -1) });
  await fetchHistory(big.exec, { id: "lk:grp:oc_1", url: THREAD_URL }, SELF, { limit: 45 });
  assert.equal(big.calls.find((c) => c[1] === "+threads-messages-list")[7], "45", "a page is at least as large as the limit");
});
