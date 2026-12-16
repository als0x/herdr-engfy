// What a Lark message contains, for the preview popup: text with its line breaks, a bot card, image keys, a file.
// Pure. This is read live when the popup opens and never stored.

import { emojify } from "./text.js";

export const MAX_BODY = 4000;

const unescapeLink = (t) => t.replace(/\\([[\]])/g, "$1");
const LINK = "\\[((?:\\\\.|[^\\]])+)\\]\\([^)]*\\)";
const WHO = "^@?([\\s\\S]+?)\\(ou_[A-Za-z0-9]+\\)\\s*";
const MENTION = new RegExp(WHO + "在记录\\s*" + LINK + "\\s*的评论中提及了你[：:]\\s*");
const COMMENT = new RegExp(WHO + "在记录\\s*" + LINK + "\\s*中新增了一条评论[：:]\\s*");

/** A bot card's text: wrapper removed, a Base comment card translated, mention ids dropped; links kept when asked. */
export function cardMd(content, keepLinks) {
  let t = String(content ?? "").replace(/^\s*<card[^>]*>\s*/, "").replace(/<\/card>\s*$/, "");
  t = t.replace(MENTION, (_m, who, rec) => `${who} mentioned you in a comment on ${unescapeLink(rec)}: `);
  t = t.replace(COMMENT, (_m, who, rec) => `${who} commented on ${unescapeLink(rec)}: `);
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
    return md || title ? { card: { ...(title ? { title: decode(title) } : {}), md } } : {};
  }
  const images = [...content.matchAll(IMG)].map((x) => x[1] ?? x[2]);
  const marker = MARKER.exec(content);
  const text = tidy(html(content.replace(IMG, "").replace(MARKER_ALL, "")));
  return { ...(text ? { text } : {}), ...(images.length ? { images } : {}), ...(marker ? { file: { kind: MARKED[marker[1]], name: "" } } : {}) };
}
