// Writing back to Lark: a chat reply (DM, group) or a record comment (Lark Base). The only part of the mod that
// writes. Pure apart from the injected exec.
import { larkJson } from "./lark.js";
import { cleanText } from "./text.js";
import { withAttachments } from "./attach.js";

const isRecordLink = (url) => /^https:\/\/[^/]+\/record\/[^/?#]+/.test(String(url ?? ""));

const targetLine = (item) => (item.lines ?? []).filter((l) => !l.own).at(-1) ?? null;
const isMessageId = (x) => typeof x === "string" && /^om_[A-Za-z0-9]+$/.test(x);

/** The message to reply to: the latest one that is not mine. Only stored lines have an order, so no lines, no target. */
export function replyTarget(item) {
  return targetLine(item)?.id ?? null;
}

/** What a reply goes to, in words, for the popup to show before anything is sent. `line`: a message chosen by hand. */
export function replyLabel(item, line) {
  if (item.kind === "base") return "Record: " + cleanText(item.title, 70);
  const l = line ?? targetLine(item);
  const what = l?.text ?? l?.card?.title ?? (l?.images ? "[gambar]" : l?.file ? `[${l.file.kind} ${l.file.name}]`.replace(" ]", "]") : "");
  return cleanText(`${l?.who || "—"}: ${what}`, 60);
}

/** Whether "reply in thread" starts ticked: in a group or a DM, and only when the message replied to is in a thread. */
export const defaultInThread = (item, line) => (item.kind === "group" || item.kind === "dm") && Boolean((line ?? targetLine(item))?.thread);

/** "chat" (reply to a message), "comment" (record comment on a Base card) or null (cannot reply). */
export function replyMode(item) {
  if (item.source !== "lark") return null;
  if (item.kind === "base") return isRecordLink(item.url) ? "comment" : null;
  if (item.kind === "dm" || item.kind === "group") return replyTarget(item) ? "chat" : null;
  return null;
}

/**
 * A chat reply: the text (if any), then each attachment as a message of its own (Lark takes one file per message).
 * Stops at the first failure and says what is left to send, so a retry does not repeat what already went out.
 */
async function chatReply(exec, item, text, { inThread, now, key, chat, attachments, target: chosen }) {
  const target = chosen ?? replyTarget(item);
  const send = (extra, n, opts) => {
    const args = ["im", "+messages-reply", "--message-id", target, ...extra, "--as", "user", "--format", "json"];
    if (inThread) args.push("--reply-in-thread");
    if (key) args.push("--idempotency-key", n === 0 ? key : `${key}-${n}`);
    return larkJson(exec, args, opts);
  };
  const sent = { first: null, text: false, files: [] };
  const fail = (error) => {
    const unsent = { text: sent.text ? "" : text, attachments: attachments.filter((a) => !sent.files.includes(a)) };
    // lark-cli times are minute-precise: round down so my line sorts with the polled copy of the same message.
    const line = sent.first ? { id: sent.first, who: "Kamu", own: true, text: withAttachments(sent.text ? text : "", sent.files), time: Math.floor(now / 60_000) * 60_000 } : undefined;
    return { error, unsent, ...(line ? { line } : {}) };
  };
  if (text) {
    // JSON content, not --text: lark-cli reads a --text that starts with "@" as a file name and "-" as stdin.
    const r = await send(["--msg-type", "text", "--content", JSON.stringify({ text: chat ?? text })], 0);
    if (r.error) return fail(r.error);
    sent.text = true;
    sent.first = r.json?.data?.message_id ?? null;
  }
  for (const [i, a] of attachments.entries()) {
    const r = await send([a.kind === "image" ? "--image" : "--file", a.name], i + 1, { cwd: a.dir });
    if (r.error) return fail(r.error);
    sent.files.push(a);
    sent.first ??= r.json?.data?.message_id ?? null;
  }
  return sent.first
    ? { ok: true, line: { id: sent.first, who: "Kamu", own: true, text: withAttachments(text, attachments), time: Math.floor(now / 60_000) * 60_000 } }
    : { ok: true };
}

async function baseComment(exec, item, text, elements) {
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
    "--content", JSON.stringify(elements ?? [{ type: "text", text }]), "--as", "user",
  ]);
  return posted.error ? { error: posted.error } : { ok: true };
}

/**
 * Send `text` (plus attachments) for `item`. Returns {ok, line?} or {error, unsent?, line?}. `line` is my own message,
 * for the popup to show at once; `unsent` is what a failure left unsent (text and attachments), to put back in the box.
 * @param {{inThread?: boolean, now?: number, key?: string, chat?: string, elements?: object[], attachments?: object[], target?: string}} opts
 *   `target` is the Lark message id of the message to reply to; without it the latest message that is not mine.
 *   `key` is an idempotency key: reuse it to retry one draft. `chat` is the text with <at> tags for a chat message,
 *   `elements` the same as an element list for a Base comment; `text` is what is shown.
 */
export async function sendReply(exec, item, text, opts = {}) {
  const body = String(text ?? "").trim();
  const attachments = opts.attachments ?? [];
  if (!body && attachments.length === 0) return { error: "Tulis sesuatu dulu" };
  const mode = replyMode(item);
  if (!mode) return { error: "Item ini tidak bisa dibalas" };
  if (opts.target !== undefined && !isMessageId(opts.target)) return { error: "Pesan target tidak valid" };
  if (mode === "comment") {
    return attachments.length ? { error: "Komentar record Base tidak bisa membawa lampiran" } : baseComment(exec, item, body, opts.elements);
  }
  return chatReply(exec, item, body, { inThread: Boolean(opts.inThread), now: opts.now ?? Date.now(), key: opts.key, chat: opts.chat?.trim(), attachments, target: opts.target });
}
