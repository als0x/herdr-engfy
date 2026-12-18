// @mentions in the reply box. Pure: finding what is being typed, choosing from the members, and turning the box's
// content (text plus chips) into what Lark takes. Nothing here touches herdr.

const MAX_QUERY = 24;

/**
 * What is being typed as a mention at `caret`: an "@" at the start or after whitespace, and the text after it up to the
 * caret. Null when there is none: the "@" is inside a word or an address ("a@b.com"), a new line came first, a space
 * follows it at once, it is already a chip, or it is more than MAX_QUERY characters back.
 * @param {{range: {start: number, end: number}}[]} [tokens] chips already in the text
 * @returns {{start: number, query: string} | null}
 */
export function mentionQuery(text, caret, tokens = []) {
  const s = String(text ?? "");
  for (let i = caret - 1; i >= 0 && caret - i <= MAX_QUERY + 1; i--) {
    if (s[i] === "\n") return null;
    if (s[i] !== "@") continue;
    if (i > 0 && !/\s/.test(s[i - 1])) return null;
    if (tokens.some((t) => i >= t.range.start && i < t.range.end)) return null;
    const query = s.slice(i + 1, caret);
    return /^\s/.test(query) ? null : { start: i, query };
  }
  return null;
}

/** The members whose name matches `query`: names with a word that starts with it first, then names that contain it. */
export function filterMembers(members, query, limit = 6) {
  const q = String(query ?? "").toLowerCase();
  const starts = [], contains = [];
  for (const m of members) {
    const name = m.name.toLowerCase();
    if ((" " + name).includes(" " + q)) starts.push(m);
    else if (name.includes(q)) contains.push(m);
  }
  return [...starts, ...contains].slice(0, limit);
}

const nameOf = (token) => String(token.text ?? "").replace(/^@/, "");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ordered = (content) => [...(content.tokens ?? [])].sort((a, b) => a.range.start - b.range.start);

/** Walks the content: `plain(text)` for the text between chips, `chip(token)` for a chip; returns the parts in order. */
function parts(content, plain, chip) {
  const out = [];
  let at = 0;
  for (const { range, token } of ordered(content)) {
    if (range.start > at) out.push(plain(content.text.slice(at, range.start)));
    out.push(chip(token));
    at = range.end;
  }
  if (at < content.text.length) out.push(plain(content.text.slice(at)));
  return out;
}

/** A chat message's text with each chip as an <at> tag (what a Lark text message takes). */
export function toChatText(content) {
  return parts(content, (t) => t, (tok) => `<at user_id="${tok.id}">${esc(nameOf(tok))}</at>`).join("");
}

/** A Base record comment as its element list: text parts and mention_user parts. */
export function toCommentElements(content) {
  return parts(content, (text) => ({ type: "text", text }), (tok) => ({ type: "mention_user", mention_user: tok.id }))
    .filter((e) => e.type !== "text" || e.text !== "");
}

/** The people of a chat-members-list result: with an id and a name, not me, each once, sorted by name. */
export function parseMembers(json, selfId) {
  const seen = new Set(), out = [];
  for (const u of json?.data?.users ?? []) {
    const name = String(u?.name ?? "").trim();
    if (!u?.member_id || !name || u.member_id === selfId || seen.has(u.member_id)) continue;
    seen.add(u.member_id);
    out.push({ id: u.member_id, name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
