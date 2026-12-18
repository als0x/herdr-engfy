// The search box over the items already in the inbox. Pure: nothing is fetched and nothing is stored.
//   gitlab:<service>:<text>   a GitLab item whose project contains <service>, and whose text has <text>
//   lark:chat:<text>          a Lark direct message or group (also lark:dm / lark:group); lark:base:<text> for Base
//   lark:<text>               any Lark item with <text>
//   <text>                    any item with <text>
// <text> is words, all of which must appear (any case) in the title, the meta line or the project. Colons inside <text> stay.
const SOURCES = ["gitlab", "lark"];
const LARK_SCOPES = ["chat", "dm", "group", "base"];

/** @returns {{source: "gitlab"|"lark"|null, scope: string|null, words: string[]}} */
export function parseQuery(raw) {
  const text = String(raw ?? "").trim();
  const words = (s) => s.toLowerCase().split(/\s+/).filter(Boolean);
  const parts = text.split(":");
  const head = parts[0].trim().toLowerCase();
  if (parts.length < 2 || !SOURCES.includes(head)) return { source: null, scope: null, words: words(text) };
  const rest = parts.slice(1);
  const first = rest[0].trim().toLowerCase();
  if (head === "gitlab" || LARK_SCOPES.includes(first)) {
    return { source: head, scope: first || null, words: words(rest.slice(1).join(":")) };
  }
  return { source: head, scope: null, words: words(rest.join(" ")) }; // lark:<text>, and a colon there only separates words
}

const KINDS = { chat: ["dm", "group"], dm: ["dm"], group: ["group"], base: ["base"] };

export function matchItem(item, query) {
  const q = query && typeof query === "object" ? query : parseQuery(query);
  if (q.source && item.source !== q.source) return false;
  if (q.scope) {
    if (q.source === "gitlab") {
      if (!String(item.project ?? "").toLowerCase().includes(q.scope)) return false;
    } else if (!KINDS[q.scope]?.includes(item.kind)) return false;
  }
  if (q.words.length === 0) return true;
  const hay = [item.title, item.meta, item.project].filter(Boolean).join(" ").toLowerCase();
  return q.words.every((w) => hay.includes(w));
}
