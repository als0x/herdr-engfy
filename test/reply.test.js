import { test } from "node:test";
import assert from "node:assert/strict";
import { replyMode, replyTarget, replyLabel, defaultInThread, sendReply } from "../mod/reply.js";
import { makeAttachment } from "../mod/attach.js";

const line = (id, over = {}) => ({ id, who: "Rina", text: "x", time: 1, ...over });
const dm = { id: "lk:dm:1", source: "lark", kind: "dm", lines: [line("om_1"), line("om_2", { own: true, who: "You" })], msgIds: ["om_1"] };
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
  const r = await sendReply(exec, dm, "ok I will check", { now: 125_000 });
  assert.deepEqual(calls[0], ["lark-cli", "im", "+messages-reply", "--message-id", "om_1", "--msg-type", "text",
    "--content", JSON.stringify({ text: "ok I will check" }), "--as", "user", "--format", "json"]);
  // lark-cli keeps minute precision, so my own line is rounded down to the minute to sort with the rest
  assert.deepEqual(r, { ok: true, line: { id: "om_new", who: "You", own: true, text: "ok I will check", time: 120_000 } });
});

test("--reply-in-thread is added only when asked, in a group and in a DM", async () => {
  for (const item of [grp, dm]) {
    const a = recorder(() => ok({ message_id: "om_n" }));
    await sendReply(a.exec, item, "hi", { inThread: true });
    assert.ok(a.calls[0].includes("--reply-in-thread"), item.kind);
    const b = recorder(() => ok({ message_id: "om_n" }));
    await sendReply(b.exec, item, "hi", { inThread: false });
    assert.ok(!b.calls[0].includes("--reply-in-thread"), item.kind);
  }
});

test("a chosen message is the one replied to, not the latest of the conversation", async () => {
  const { exec, calls } = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(exec, grp, "hi", { target: "om_g1" });
  assert.equal(calls[0][calls[0].indexOf("--message-id") + 1], "om_g1");
  const none = recorder(() => ok({ message_id: "om_n" }));
  await sendReply(none.exec, grp, "hi", {});
  assert.equal(none.calls[0][none.calls[0].indexOf("--message-id") + 1], "om_g2");
});

test("a chosen message that is not a Lark message id is refused before anything is sent", async () => {
  for (const bad of ["pending-1", "mr", "om_x y", "--as", ""]) {
    const { exec, calls } = recorder(() => ok({}));
    const r = await sendReply(exec, grp, "hi", { target: bad });
    assert.match(r.error, /target/i, bad);
    assert.equal(calls.length, 0, bad);
  }
});

test("the chosen message goes on every message of a reply with attachments", async () => {
  const { exec, calls } = rec3(() => ok({ message_id: "om_n" }));
  await sendReply(exec, grp, "hi", { target: "om_g1", attachments: [att("/a/b.png")] });
  assert.ok(calls.every((c) => c.args[c.args.indexOf("--message-id") + 1] === "om_g1"));
});

test("replyLabel can describe a chosen message instead of the default one", () => {
  assert.equal(replyLabel(grp, { id: "om_g1", who: "Budi", text: "deploy failed" }), "Budi: deploy failed");
  assert.equal(replyLabel(grp, { id: "om_g1", who: "Budi", images: ["i"] }), "Budi: [picture]");
});

test("empty text sends nothing", async () => {
  const { exec, calls } = recorder(() => ok({}));
  assert.deepEqual(await sendReply(exec, dm, "   "), { error: "Write something first" });
  assert.equal(calls.length, 0);
});

test("a failed send returns the error and no line", async () => {
  const { exec } = recorder(() => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { message: "no permission" } }), stderr: "" }));
  const r = await sendReply(exec, dm, "hi");
  assert.deepEqual(r, { error: "no permission", unsent: { text: "hi", attachments: [] } });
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
  const r = await sendReply(exec, base, "already checked");
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls[0], ["lark-cli", "base", "+url-resolve", "--url", "https://x.larksuite.com/record/TOK", "--as", "user"]);
  assert.deepEqual(calls[1], ["lark-cli", "base", "+view-list", "--base-token", "BT", "--table-id", "tblX", "--as", "user"]);
  assert.deepEqual(calls[2], ["lark-cli", "drive", "+add-comment", "--doc", "BT", "--type", "bitable", "--block-id", "tblX!recY!vewZ",
    "--content", JSON.stringify([{ type: "text", text: "already checked" }]), "--as", "user"]);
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
  assert.match((await sendReply(exec, { source: "gitlab", kind: "mentioned" }, "hi")).error, /cannot/i);
  assert.equal(calls.length, 0);
});

test("text is sent as JSON content so '@name ...' or '-' is never read by lark-cli as a file or stdin", async () => {
  for (const text of ["@Rina ok I will check", "-", "@notes.txt"]) {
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
  assert.equal(replyLabel({ ...grp, lines: [line("om_g1", { who: "Budi", text: "do not deploy" })] }), "Budi: do not deploy");
  assert.match(replyLabel(base), /^Record: /);
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Tabot", card: { title: "Deploy done", md: "x" } }] }), "Tabot: Deploy done");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Dimas", images: ["img_1"] }] }), "Dimas: [picture]");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Rina", file: { kind: "Video", name: "demo.mov" } }] }), "Rina: [Video demo.mov]");
  assert.equal(replyLabel({ ...grp, lines: [{ id: "a", who: "Rina", text: "line one\nline two" }] }), "Rina: line one line two");
});

test("defaultInThread follows the message being replied to, not any older line of the conversation", () => {
  const threaded = { ...grp, lines: [line("a", { thread: "omt_1", tpos: 2 }), line("b")] };
  assert.equal(defaultInThread(threaded), false); // the target is b, a plain main-chat message
  const last = { ...grp, lines: [line("b"), line("a", { thread: "omt_1", tpos: 2 })] };
  assert.equal(defaultInThread(last), true);
  assert.equal(defaultInThread({ ...dm, lines: [line("a", { thread: "omt_1", tpos: 2 })] }), true); // a DM has threads too
  assert.equal(defaultInThread({ ...base, lines: [line("a", { thread: "omt_1", tpos: 2 })] }), false); // a record comment has none
});

const att = (path) => makeAttachment(path);
const rec3 = (answer) => { const calls = []; return { calls, exec: async (c, a, o) => { calls.push({ args: a, cwd: o?.cwd }); return answer(a, calls.length); } }; };

test("with a mention, what is sent has the <at> tag and the line I get back has the plain text", async () => {
  const { exec, calls } = rec3(() => ok({ message_id: "om_new" }));
  const r = await sendReply(exec, grp, "see @Rina ok", { chat: 'see <at user_id="ou_1">Rina</at> ok', now: 60_000 });
  assert.equal(JSON.parse(calls[0].args[calls[0].args.indexOf("--content") + 1]).text, 'see <at user_id="ou_1">Rina</at> ok');
  assert.equal(r.line.text, "see @Rina ok");
});

test("attachments go after the text, one message each: an image as --image, anything else as --file, run in the file's folder", async () => {
  const { exec, calls } = rec3((_a, n) => ok({ message_id: "om_" + n }));
  const r = await sendReply(exec, dm, "here is the file", { attachments: [att("/Users/x/Pic/photo 1.png"), att("/Users/x/Docs/report.pdf")], key: "inbox-k", now: 60_000 });
  assert.equal(calls.length, 3);
  assert.ok(calls[0].args.includes("--msg-type") && calls[0].cwd === undefined);
  assert.deepEqual(calls[1].args.slice(0, 6), ["im", "+messages-reply", "--message-id", "om_1", "--image", "photo 1.png"]);
  assert.equal(calls[1].cwd, "/Users/x/Pic");
  assert.deepEqual(calls[2].args.slice(4, 6), ["--file", "report.pdf"]);
  assert.equal(calls[2].cwd, "/Users/x/Docs");
  assert.deepEqual(calls.map((c) => c.args[c.args.indexOf("--idempotency-key") + 1]), ["inbox-k", "inbox-k-1", "inbox-k-2"]);
  assert.equal(r.ok, true);
  assert.equal(r.line.id, "om_1");
  assert.equal(r.line.text, "here is the file\n📎 photo 1.png\n📎 report.pdf");
});

test("attachments only send no text message; a group thread reply keeps --reply-in-thread on every message", async () => {
  const { exec, calls } = rec3(() => ok({ message_id: "om_x" }));
  await sendReply(exec, grp, "", { attachments: [att("/a/b.png"), att("/a/c.zip")], inThread: true });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.args.includes("--reply-in-thread")));
  assert.ok(!calls.some((c) => c.args.includes("--msg-type")));
});

test("a failure after the text went out: the error, the line of what did go, and what is left to retry", async () => {
  const { exec } = rec3((_a, n) => (n === 2 ? { code: 1, stdout: "", stderr: "file too large" } : ok({ message_id: "om_" + n })));
  const r = await sendReply(exec, dm, "hi", { attachments: [att("/a/1.png"), att("/a/2.png")], now: 60_000 });
  assert.match(r.error, /file too large/);
  assert.deepEqual(r.unsent, { text: "", attachments: [att("/a/1.png"), att("/a/2.png")] });
  assert.equal(r.line.text, "hi");
});

test("a failure of the text itself leaves everything unsent and no line", async () => {
  const { exec } = rec3(() => ({ code: 1, stdout: "", stderr: "rate limited" }));
  const r = await sendReply(exec, dm, "hi", { attachments: [att("/a/1.png")] });
  assert.match(r.error, /rate limited/);
  assert.deepEqual(r.unsent, { text: "hi", attachments: [att("/a/1.png")] });
  assert.equal(r.line, undefined);
});

test("a Base record comment is sent as the element list, mentions included; it cannot carry a file", async () => {
  const { exec, calls } = rec3((a) => (a[0] === "base" && a[1] === "+url-resolve" ? ok({ base_token: "B", table_id: "T", record_id: "R" })
    : a[1] === "+view-list" ? ok({ views: [{ id: "V" }] }) : ok({})));
  const elements = [{ type: "text", text: "see " }, { type: "mention_user", mention_user: "ou_1" }];
  assert.equal((await sendReply(exec, base, "see @Rina", { elements })).ok, true);
  const post = calls.at(-1).args;
  assert.deepEqual(JSON.parse(post[post.indexOf("--content") + 1]), elements);
  assert.match((await sendReply(exec, base, "x", { attachments: [att("/a/b.png")] })).error, /attachments/i);
});
