// Writing back to Lark: a chat reply (DM, group) or a record comment (Lark Base). The only part of the mod that
// writes. Pure apart from the injected exec.
import { larkJson } from "./lark.js";
import { cleanText } from "./text.js";

const isRecordLink = (url) => /^https:\/\/[^/]+\/record\/[^/?#]+/.test(String(url ?? ""));

const targetLine = (item) => (item.lines ?? []).filter((l) => !l.own).at(-1) ?? null;

/** The message to reply to: the latest one that is not mine. Only stored lines have an order, so no lines, no target. */
export function replyTarget(item) {
  return targetLine(item)?.id ?? null;
}

/** What a reply goes to, in words, for the popup to show before anything is sent. */
export function replyLabel(item) {
  if (item.kind === "base") return "Record: " + cleanText(item.title, 70);
  const l = targetLine(item);
  const what = l?.text ?? l?.card?.title ?? (l?.images ? "[gambar]" : l?.file ? `[${l.file.kind} ${l.file.name}]`.replace(" ]", "]") : "");
  return cleanText(`${l?.who || "—"}: ${what}`, 60);
}

/** Whether "reply in thread" starts ticked: only for a group, and only when the message replied to is in a thread. */
export const defaultInThread = (item) => item.kind === "group" && Boolean(targetLine(item)?.thread);

/** "chat" (reply to a message), "comment" (record comment on a Base card) or null (cannot reply). */
export function replyMode(item) {
  if (item.source !== "lark") return null;
  if (item.kind === "base") return isRecordLink(item.url) ? "comment" : null;
  if (item.kind === "dm" || item.kind === "group") return replyTarget(item) ? "chat" : null;
  return null;
}

async function chatReply(exec, item, text, { inThread, now, key }) {
  // JSON content, not --text: lark-cli reads a --text that starts with "@" as a file name and "-" as stdin.
  const args = ["im", "+messages-reply", "--message-id", replyTarget(item), "--msg-type", "text", "--content", JSON.stringify({ text }), "--as", "user", "--format", "json"];
  if (inThread && item.kind === "group") args.push("--reply-in-thread");
  if (key) args.push("--idempotency-key", key);
  const { json, error } = await larkJson(exec, args);
  if (error) return { error };
  const id = json?.data?.message_id;
  // lark-cli times are minute-precise: round down so my line sorts with the polled copy of the same message.
  return id ? { ok: true, line: { id, who: "Kamu", own: true, text, time: Math.floor(now / 60_000) * 60_000 } } : { ok: true };
}

async function baseComment(exec, item, text) {
  const resolved = await larkJson(exec, ["base", "+url-resolve", "--url", item.url, "--as", "user"]);
  if (resolved.error) return { error: resolved.error };
  const { base_token: base, table_id: table, record_id: record } = resolved.json?.data ?? {};
  if (!base || !table || !record) return { error: "Link kartu ini bukan sebuah record Base" };
  // The comment's block id needs a view; the first view of the table does (it only decides which view a mention opens).
  const views = await larkJson(exec, ["base", "+view-list", "--base-token", base, "--table-id", table, "--as", "user"]);
  if (views.error) return { error: views.error };
  const view = (views.json?.data?.views ?? []).map((v) => v.id ?? v.view_id).find((id) => typeof id === "string" && id);
  if (!view) return { error: "Tabel ini tidak punya view yang bisa dibaca" };
  const posted = await larkJson(exec, [
    "drive", "+add-comment", "--doc", base, "--type", "bitable", "--block-id", `${table}!${record}!${view}`,
    "--content", JSON.stringify([{ type: "text", text }]), "--as", "user",
  ]);
  return posted.error ? { error: posted.error } : { ok: true };
}

/**
 * Send `text` for `item`. Returns {ok, line?} or {error}. `line` is my own message, for the popup to show at once.
 * @param {{inThread?: boolean, now?: number, key?: string}} opts `key` is an idempotency key: reuse it to retry one draft.
 */
export async function sendReply(exec, item, text, opts = {}) {
  const body = String(text ?? "").trim();
  if (!body) return { error: "Tulis sesuatu dulu" };
  const mode = replyMode(item);
  if (!mode) return { error: "Item ini tidak bisa dibalas" };
  return mode === "comment"
    ? baseComment(exec, item, body)
    : chatReply(exec, item, body, { inThread: Boolean(opts.inThread), now: opts.now ?? Date.now(), key: opts.key });
}
