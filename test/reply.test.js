import { test } from "node:test";
import assert from "node:assert/strict";
import { replyMode, replyTarget, replyLabel, defaultInThread, sendReply } from "../mod/reply.js";

const line = (id, over = {}) => ({ id, who: "Rina", text: "x", time: 1, ...over });
const dm = { id: "lk:dm:1", source: "lark", kind: "dm", lines: [line("om_1"), line("om_2", { own: true, who: "Kamu" })], msgIds: ["om_1"] };
const grp = { id: "lk:grp:1", source: "lark", kind: "group", lines: [line("om_g1"), line("om_g2")], msgIds: ["om_g1", "om_g2"] };
const base = { id: "lk:base:1", source: "lark", kind: "base", url: "https://x.larksuite.com/record/TOK", lines: [line("om_b1")], msgIds: ["om_b1"] };

test("replyMode: chat for dm and group, comment for a base with a record link, otherwise none", () => {
  assert.equal(replyMode(dm), "chat");
  assert.equal(replyMode(grp), "chat");
  assert.equal(replyMode(base), "comment");
  assert.equal(replyMode({ ...base, url: "https://x.larksuite.com/base/abc" }), null);
  assert.equal(replyMode({ ...base, url: null }), null);
  assert.equal(replyMode({ source: "gitlab", kind: "mentioned" }), null);
  assert.equal(replyMode({ ...dm, lines: undefined, msgIds: [] }), null);
  // an item stored before lines existed: its message ids carry no order, so there is nothing safe to reply to
  assert.equal(replyMode({ ...dm, lines: undefined, msgIds: ["om_a", "om_b"] }), null);
  assert.equal(replyMode({ ...dm, lines: [line("om_1", { own: true })] }), null);
});

test("replyTarget: the latest message that is not mine, null when there is none", () => {
  assert.equal(replyTarget(dm), "om_1");
  assert.equal(replyTarget(grp), "om_g2");
  assert.equal(replyTarget({ ...dm, lines: undefined, msgIds: ["om_a", "om_b"] }), null);
});

const ok = (data) => ({ code: 0, stdout: JSON.stringify({ ok: true, data }), stderr: "" });
const recorder = (answer) => { const calls = []; return { calls, exec: async (c, a) => { calls.push([c, ...a]); return answer(a); } }; };

test("a chat reply runs lark-cli im +messages-reply as the user and returns my own line", async () => {
  const { exec, calls } = recorder(() => ok({ message_id: "om_new" }));
  const r = await sendReply(exec, dm, "oke gue cek", { now: 125_000 });
  assert.deepEqual(calls[0], ["lark-cli", "im", "+messages-reply", "--message-id", "om_1", "--msg-type", "text",
    "--content", JSON.stringify({ text: "oke gue cek" }), "--as", "user", "--format", "json"]);
  // lark-cli keeps minute precision, so my own line is rounded down to the minute to sort with the rest
  assert.deepEqual(r, { ok: true, line: { id: "om_new", who: "Kamu", own: true, text: "oke gue cek", time: 120_000 } });
});

test("--reply-in-thread is added only for a group and only when asked", async () => {
  const a = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(a.exec, grp, "hi", { inThread: true });
  assert.ok(a.calls[0].includes("--reply-in-thread"));
  const b = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(b.exec, grp, "hi", { inThread: false });
  assert.ok(!b.calls[0].includes("--reply-in-thread"));
  const c = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(c.exec, dm, "hi", { inThread: true });
  assert.ok(!c.calls[0].includes("--reply-in-thread"));
});

test("empty text sends nothing", async () => {
  const { exec, calls } = recorder(() => ok({}));
  assert.deepEqual(await sendReply(exec, dm, "   "), { error: "Tulis sesuatu dulu" });
  assert.equal(calls.length, 0);
});

test("a failed send returns the error and no line", async () => {
  const { exec } = recorder(() => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { message: "no permission" } }), stderr: "" }));
  const r = await sendReply(exec, dm, "hi");
  assert.deepEqual(r, { error: "no permission" });
});

test("a reply that succeeds without a message id still succeeds, without a line", async () => {
  const { exec } = recorder(() => ok({}));
  assert.deepEqual(await sendReply(exec, dm, "hi"), { ok: true });
});

const baseAnswers = (a) => {
  if (a[0] === "base" && a[1] === "+url-resolve") return ok({ base_token: "BT", table_id: "tblX", record_id: "recY", resource_type: "bitable" });
  if (a[0] === "base" && a[1] === "+view-list") return ok({ views: [{ id: "vewZ", name: "Grid" }, { id: "vew2" }] });
  return ok({ comment_id: "c1" });
};

test("a Base comment resolves the record link, takes the first view and posts a record-local comment", async () => {
  const { exec, calls } = recorder(baseAnswers);
  const r = await sendReply(exec, base, "sudah gue cek");
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls[0], ["lark-cli", "base", "+url-resolve", "--url", "https://x.larksuite.com/record/TOK", "--as", "user"]);
  assert.deepEqual(calls[1], ["lark-cli", "base", "+view-list", "--base-token", "BT", "--table-id", "tblX", "--as", "user"]);
  assert.deepEqual(calls[2], ["lark-cli", "drive", "+add-comment", "--doc", "BT", "--type", "bitable", "--block-id", "tblX!recY!vewZ",
    "--content", JSON.stringify([{ type: "text", text: "sudah gue cek" }]), "--as", "user"]);
});

test("a Base comment stops at the first failing step and posts nothing", async () => {
  const { exec, calls } = recorder((a) => (a[1] === "+view-list" ? { code: 1, stdout: "", stderr: "boom" } : baseAnswers(a)));
  const r = await sendReply(exec, base, "hi");
  assert.deepEqual(r, { error: "boom" });
  assert.ok(!calls.some((c) => c[2] === "+add-comment"));
});

test("a Base link that does not resolve to a record is refused", async () => {
  const { exec, calls } = recorder(() => ok({ resource_type: "bitable", base_token: "BT" }));
  const r = await sendReply(exec, base, "hi");
  assert.match(r.error, /record/i);
  assert.equal(calls.length, 1);
});

test("an item that cannot be replied to is refused", async () => {
  const { exec, calls } = recorder(() => ok({}));
  assert.match((await sendReply(exec, { source: "gitlab", kind: "mentioned" }, "hi")).error, /tidak bisa/i);
  assert.equal(calls.length, 0);
});

test("text is sent as JSON content so '@name ...' or '-' is never read by lark-cli as a file or stdin", async () => {
  for (const text of ["@Rina oke gue cek", "-", "@notes.txt"]) {
    const { exec, calls } = recorder(() => ok({ message_id: "om_n" }));
    await sendReply(exec, grp, text);
    assert.ok(!calls[0].includes("--text"), text);
    assert.equal(calls[0][calls[0].indexOf("--content") + 1], JSON.stringify({ text }));
  }
});

test("an idempotency key is passed on so a retry of the same draft cannot post twice", async () => {
  const { exec, calls } = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(exec, dm, "hi", { key: "inbox-abc123" });
  assert.equal(calls[0][calls[0].indexOf("--idempotency-key") + 1], "inbox-abc123");
  const none = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(none.exec, dm, "hi");
  assert.ok(!none.calls[0].includes("--idempotency-key"));
});

test("replyLabel names what a reply goes to, so the popup can show it before sending", () => {
  assert.equal(replyLabel(dm), "Rina: x");
  assert.equal(replyLabel({ ...grp, lines: [line("om_g1", { who: "Budi", text: "jangan deploy" })] }), "Budi: jangan deploy");
  assert.match(replyLabel(base), /^Record: /);
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Tabot", card: { title: "Deploy selesai", md: "x" } }] }), "Tabot: Deploy selesai");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Dimas", images: ["img_1"] }] }), "Dimas: [gambar]");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Rina", file: { kind: "Video", name: "demo.mov" } }] }), "Rina: [Video demo.mov]");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Rina", text: "baris satu\nbaris dua" }] }), "Rina: baris satu baris dua");
});

test("defaultInThread follows the message being replied to, not any older line of the conversation", () => {
  const threaded = { ...grp, lines: [line("a", { thread: "omt_1", tpos: 2 }), line("b")] };
  assert.equal(defaultInThread(threaded), false); // the target is b, a plain main-chat message
  const last = { ...grp, lines: [line("b"), line("a", { thread: "omt_1", tpos: 2 })] };
  assert.equal(defaultInThread(last), true);
  assert.equal(defaultInThread({ ...dm, lines: [line("a", { thread: "omt_1", tpos: 2 })] }), false); // only groups
});
