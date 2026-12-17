// Who can be @mentioned in the reply box: the members of the chat (a group or a DM), or, for a Base record comment
// (which has no chat of its own), the people Lark finds for the words typed. Pure apart from the injected exec.
import { larkJson } from "./lark.js";
import { parseMembers } from "./mention.js";

/** "list" (the chat's members), "search" (people found by what is typed) or null (nothing to mention). */
export function memberMode(item) {
  if (item.kind === "group" || item.kind === "dm") return "list";
  if (item.kind === "base") return "search";
  return null;
}

/** Members of the chat the item belongs to, every page. @returns {{members: {id, name}[]} | {error: string}} */
export async function fetchMembers(exec, item, selfId) {
  const chat = /^lk:(?:dm|grp):(.+)$/.exec(String(item.id))?.[1];
  if (!chat) return { error: "Item ini bukan sebuah chat Lark" };
  const { json, error } = await larkJson(exec, ["im", "+chat-members-list", "--chat-id", chat, "--as", "user", "--format", "json", "--page-all"]);
  return error ? { error } : { members: parseMembers(json, selfId) };
}

/** The people of a contact search: with an id and a name, not me, each once. */
export function parseSearch(json, selfId) {
  const seen = new Set(), out = [];
  for (const u of json?.data?.users ?? []) {
    const name = String(u?.localized_name ?? "").trim();
    if (!u?.open_id || !name || u.open_id === selfId || seen.has(u.open_id)) continue;
    seen.add(u.open_id);
    out.push({ id: u.open_id, name });
  }
  return out;
}

/** People matching `query` (at least 2 characters, else nothing is asked). */
export async function searchPeople(exec, query, selfId) {
  const q = String(query ?? "").trim();
  if (q.length < 2) return { members: [] };
  const { json, error } = await larkJson(exec, ["contact", "+search-user", "--query", q.slice(0, 50), "--as", "user", "--format", "json"]);
  return error ? { error } : { members: parseSearch(json, selfId) };
}
