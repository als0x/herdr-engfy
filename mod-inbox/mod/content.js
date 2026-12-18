// What a Lark message contains, for the preview popup: text with its line breaks, a bot card, image keys, a file.
// Pure. This is read live when the popup opens and never stored.

import { emojify } from "./text.js";

export const MAX_BODY = 4000;

const unescapeLink = (t) => t.replace(/\\([[\]])/g, "$1");
const LINK = "\\[((?:\\\\.|[^\\]])+)\\]\\([^)]*\\)";
// The author: "Name(ou_…)", or just "ou_…" when Lark has no name for them.
const WHO = "^@?(?:([^()\\n]+?)\\(ou_[A-Za-z0-9]+\\)|ou_[A-Za-z0-9]+)\\s*";
const MENTION = new RegExp(WHO + "在记录\\s*" + LINK + "\\s*的评论中提及了你[：:]\\s*");
const COMMENT = new RegExp(WHO + "在记录\\s*" + LINK + "\\s*中新增了一条评论[：:]\\s*");
const REPLY = new RegExp(WHO + "回复了记录\\s*" + LINK + "\\s*中的评论[：:]\\s*");
// Lark Tasks (the "Tasks Assistant" bot): a comment on a task, a reply to someone's comment, being added as a follower.
const WHOM = "@?(?:([^()\\n]+?)\\(ou_[A-Za-z0-9]+\\)|ou_[A-Za-z0-9]+)";
const TASK_COMMENT = new RegExp(WHO + "在\\s*" + LINK + "\\s*中添加了一条评论[：:]\\s*");
const TASK_REPLY = new RegExp(WHO + "在\\s*" + LINK + "\\s*中回复了\\s*" + WHOM + "\\s*的评论[：:]\\s*");
const TASK_FOLLOW = new RegExp(WHO + "将你添加为关注人[：:]\\s*" + LINK);
const ACTION = "\\[(?:回复|查看评论)\\]\\([^)]*\\)";
const ACTIONS_LINE = new RegExp("\\n?" + ACTION + "(?:\\s*" + ACTION + ")*\\s*$");
const CARD_TITLES = { 评论提及: "Comment mention", 新增评论: "New comment", 新增回复: "New reply" };
/** The Chinese title Lark puts on its Base cards, in English; any other title as it is. */
const cardTitle = (t) => CARD_TITLES[t] ?? t;

/** A bot card's text: wrapper removed, a Base comment card translated, mention ids dropped; links kept when asked. */
export function cardMd(content, keepLinks) {
  let t = String(content ?? "").replace(/^\s*<card[^>]*>\s*/, "").replace(/<\/card>\s*$/, "");
  t = t.replace(MENTION, (_m, who, rec) => `${who ?? "Someone"} mentioned you in a comment on ${unescapeLink(rec)}: `);
  t = t.replace(COMMENT, (_m, who, rec) => `${who ?? "Someone"} commented on ${unescapeLink(rec)}: `);
  t = t.replace(REPLY, (_m, who, rec) => `${who ?? "Someone"} replied to a comment on ${unescapeLink(rec)}: `);
  t = t.replace(TASK_COMMENT, (_m, who, rec) => `${who ?? "Someone"} commented on ${unescapeLink(rec)}: `);
  t = t.replace(TASK_REPLY, (_m, who, rec, whom) => `${who ?? "Someone"} replied to ${whom ?? "Someone"}'s comment on ${unescapeLink(rec)}: `);
  t = t.replace(TASK_FOLLOW, (_m, who, rec) => `${who ?? "Someone"} added you as a follower: ${unescapeLink(rec)}`);
  // The "Reply / View comment" buttons are links: kept (in English) for the popup, dropped for a one-line title.
  t = keepLinks ? t.replace(/\[回复\]\(/g, "[Reply](").replace(/\[查看评论\]\(/g, "[View comment](") : t.replace(ACTIONS_LINE, "");
  t = t.replace(/@([^()\n]+?)\(ou_[A-Za-z0-9]+\)/g, "$1");
  return keepLinks ? t : t.replace(/\[((?:\\.|[^\]])+)\]\([^)]*\)/g, (_m, text) => unescapeLink(text));
}

function tidy(s) {
  const text = emojify(String(s ?? "")).replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const chars = [...text];
  return chars.length <= MAX_BODY ? text : chars.slice(0, MAX_BODY - 1).join("") + "…";
}

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const IMG = /!\[Image\]\((img_[\w-]+)\)|\[Image: (img_[\w-]+)\]/g;
const FILE = /^\s*<(video|file|audio)\s([^>]*?)\/?>\s*$/;
const KIND = { video: "Video", file: "File", audio: "Audio" };
const MARKED = { Media: "Video", File: "File", Audio: "Audio" };
const MARKER = /\[(Media|File|Audio): [\w-]+\]/;
const MARKER_ALL = new RegExp(MARKER.source, "g");

/** Lark sometimes sends text as HTML paragraphs: turn them into line breaks and decode the entities. */
const html = (s) => decode(s.replace(/<\/p>\s*<p>/g, "\n").replace(/<br\s*\/?>/g, "\n").replace(/<\/?p>/g, "").replace(/&nbsp;/g, " "));

/** @returns {{text?: string, card?: {title?: string, md: string}, images?: string[], file?: {kind: string, name: string, duration?: string}}} */
export function parseMessage(m) {
  const content = String(m?.content ?? "");
  const file = FILE.exec(content);
  if (file) {
    const attr = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(file[2])?.[1];
    const duration = attr("duration");
    return { file: { kind: KIND[file[1]], name: decode(attr("name") ?? ""), ...(duration ? { duration } : {}) } };
  }
  if (/^\s*<card[\s>]/.test(content)) {
    const title = /^\s*<card[^>]*?\btitle="([^"]*)"/.exec(content)?.[1];
    const md = tidy(cardMd(content, true));
    return md || title ? { card: { ...(title ? { title: cardTitle(decode(title)) } : {}), md } } : {};
  }
  const images = [...content.matchAll(IMG)].map((x) => x[1] ?? x[2]);
  const marker = MARKER.exec(content);
  const text = tidy(html(content.replace(IMG, "").replace(MARKER_ALL, "")));
  return { ...(text ? { text } : {}), ...(images.length ? { images } : {}), ...(marker ? { file: { kind: MARKED[marker[1]], name: "" } } : {}) };
}

// The same sentences in a title that was stored before they were translated: its link is already cut to the link's text.
const LOOSE = [
  [/ 在记录 (.+?) 的评论中提及了你[：:]\s*/, " mentioned you in a comment on $1: "],
  [/ 在记录 (.+?) 中新增了一条评论[：:]\s*/, " commented on $1: "],
  [/ 回复了记录 (.+?) 中的评论[：:]\s*/, " replied to a comment on $1: "],
  [/ 在 (.+?) 中添加了一条评论[：:]\s*/, " commented on $1: "],
  [/ 在 (.+?) 中回复了 (.+?) 的评论[：:]\s*/, " replied to $2's comment on $1: "],
  [/ 将你添加为关注人[：:]\s*/, " added you as a follower: "],
];

/** A stored one-line title with the Chinese sentences of Lark's Base and Task cards in English. */
export const looseCardTitle = (title) => LOOSE.reduce((t, [re, to]) => t.replace(re, to), String(title ?? ""));
