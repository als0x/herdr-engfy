import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS } from "../mod/config.js";
import { fetchGroups } from "../mod/lark.js";

test("polling a group makes no thread lookups: the thread is read when the popup opens", async () => {
  const calls = [];
  const exec = async (_c, args) => {
    calls.push(args);
    if (args[1] === "+chat-list") return { code: 0, stdout: JSON.stringify({ data: { chats: [{ chat_id: "oc_b", name: "backend" }] } }), stderr: "" };
    return { code: 0, stdout: JSON.stringify({ data: { messages: [{ message_id: "om_1", chat_id: "oc_b", create_time: "2026-12-16 10:20", msg_type: "text", content: "hi", thread_id: "omt_1", thread_message_position: "2", sender: { id: "ou_x", name: "Rina" } }] } }), stderr: "" };
  };
  const r = await fetchGroups(exec, DEFAULTS, Date.now(), "ou_me", {});
  assert.equal(r.items.length, 1);
  assert.equal(calls.filter((c) => c[1] === "+threads-messages-list").length, 0);
});
