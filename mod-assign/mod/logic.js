// What to send and where. Pure: nothing here talks to herdr.
// The prompt is whatever the person writes: no skill or command name is known here.

/** A link goes into a message an agent will act on: https only, one line, no space and no control character. */
export const validLink = (x) => typeof x === "string" && /^https:\/\/[^\s\u0000-\u001f\u007f]+$/.test(x);

/** The link of the clicked message when there is a valid one, else the item's. */
export const pickLink = ({ messageLink, itemUrl }) => (validLink(messageLink) ? messageLink : validLink(itemUrl) ? itemUrl : null);

/** `message_app_link` from lark-cli's answer, only when it is about the message that was asked for. */
export function linkOfMessage(stdout, messageId) {
  let json;
  try {
    json = JSON.parse(stdout);
  } catch (_) {
    return null;
  }
  const m = (json?.data?.messages ?? []).find((x) => x?.message_id === messageId);
  return validLink(m?.message_app_link) ? m.message_app_link : null;
}

// Free agents first, then ones waiting on the person, then ones at work.
const RANK = { idle: 0, done: 0, blocked: 1, working: 2 };
const rank = (s) => RANK[s] ?? 0;
// A program often puts a spinner or a mark in front of the title it sets; that is not part of the name.
const plainTitle = (x) => String(x ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

/** The running agents for the list: where to send, what to call it and what it is. Free ones first, order kept inside a group. */
export function agentRows(agents) {
  return (agents ?? [])
    .map((a, i) => ({
      key: "a:" + a.address,
      type: "agent",
      address: a.address,
      name: a.pane_name || plainTitle(a.title) || a.tab_name || a.address,
      where: [a.program?.name || a.app, a.space_name, a.tab_name && !/^\d+$/.test(a.tab_name) ? "tab " + a.tab_name : null].filter(Boolean).join(" · "),
      status: a.status,
      busy: rank(a.status) > 0,
      i,
    }))
    .sort((x, y) => rank(x.status) - rank(y.status) || x.i - y.i)
    .map(({ i, ...row }) => row);
}

/** The agents that can be opened new: installed and with a command to start them. */
export const freshChoices = (known) =>
  (known ?? [])
    .filter((k) => k.installed && Array.isArray(k.run) && k.run.length > 0)
    .map((k) => ({ key: "n:" + k.key, type: "new", name: k.name, run: k.run }));

/** The choices whose name or place contains the typed words. */
export function filterDests(list, query) {
  const q = String(query ?? "").trim().toLowerCase();
  return q ? list.filter((d) => (d.name + " " + (d.where ?? "")).toLowerCase().includes(q)) : list;
}

/** What is chosen before anything is: the first free agent, else the first new agent, else the first agent. */
export const defaultDest = (agents, fresh) => agents.find((a) => !a.busy) ?? fresh[0] ?? agents[0] ?? null;

/** The send button says where the message goes. */
export function sendLabel(dest) {
  if (!dest) return "Choose a destination";
  return dest.type === "agent" ? "Send to " + dest.name : "Open " + dest.name + " and send";
}

/**
 * The mod's own settings file (inbox-assign/config.json). `folder` is where a new agent starts; without it that is home.
 * @returns {{folder: string, warning: string | null}}
 */
export function parseSettings(text, home) {
  if (text == null) return { folder: home, warning: null };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    return { folder: home, warning: "config.json is not valid JSON; using the home folder" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { folder: home, warning: "config.json must be an object; using the home folder" };
  if (!("folder" in raw)) return { folder: home, warning: null };
  const bad = { folder: home, warning: "folder must be an absolute path (may start with ~/); using the home folder" };
  if (typeof raw.folder !== "string") return bad;
  let f = raw.folder.trim();
  if (f === "~") f = home;
  else if (f.startsWith("~/")) f = home + f.slice(1);
  if (!f.startsWith("/") || /[\u0000-\u001f\u007f]/.test(f)) return bad;
  if (f.length > 1) f = f.replace(/\/+$/, "");
  return { folder: f, warning: null };
}

/** A path with ~ for the home folder, as the list shows it. */
export function shortPath(path, home) {
  if (path === home) return "~";
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}
