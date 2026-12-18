// Display text helper: flatten whitespace and cut by code point so emoji stay whole.

/** @param {unknown} s @param {number} max */
export function cleanText(s, max) {
  if (typeof s !== "string") return "";
  const flat = s.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  if (chars.length <= max) return flat;
  return chars.slice(0, Math.max(0, max - 1)).join("") + "…";
}

// Lark writes its emoji as their Chinese names in brackets ("[笑哭]"). Best effort: the common ones.
const EMOJI = {
  笑哭: "😂", 泪奔: "😭", 大哭: "😭", 流泪: "😢", 难过: "😞", 微笑: "🙂", 呲牙: "😁", 偷笑: "🤭", 可爱: "😊", 害羞: "😊",
  色: "😍", 亲亲: "😘", 酷: "😎", 惊讶: "😲", 发怒: "😠", 抓狂: "😫", 吐: "🤮", 睡: "😴", 困: "😪", 尴尬: "😅",
  冷汗: "😓", 擦汗: "😅", 流汗: "😅", 白眼: "🙄", 鄙视: "😒", 疑问: "🤔", 晕: "😵", 疯了: "🤪", 骷髅: "💀",
  坏笑: "😏", 哈欠: "🥱", 委屈: "🥺", 可怜: "🥺", 阴险: "😈", 吓: "😨", 惊恐: "😱", 鼓掌: "👏", 握手: "🤝",
  抱拳: "🙏", 拥抱: "🤗", 强: "👍", 赞: "👍", 弱: "👎", 差劲: "👎", 胜利: "✌️", 耶: "✌️", 拳头: "✊", 加油: "💪",
  爱心: "❤️", 心碎: "💔", 玫瑰: "🌹", 凋谢: "🥀", 礼物: "🎁", 蛋糕: "🎂", 咖啡: "☕", 啤酒: "🍺", 西瓜: "🍉",
  图片: "[picture]", 文件: "[file]", 视频: "[video]", 语音: "[voice]",
  吃瓜: "🍉", 太阳: "☀️", 月亮: "🌙", 闪电: "⚡", 便便: "💩", 猪头: "🐷", 捂脸: "🤦", 比心: "🫶",
};

/** "[笑哭]" becomes 😂; a code that is not in the table becomes "[emoji]". A Markdown link "[文字](…)" is left alone. */
export function emojify(s) {
  return String(s ?? "").replace(/\[([㐀-鿿]{1,6})\](?!\()/g, (_m, name) => EMOJI[name] ?? "[emoji]");
}

const attr = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const body = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
const LINKS = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>]+/gi;

/**
 * A message's text as HTML with its web addresses (and Markdown links) clickable, or null when it has none. Only
 * http and https are linked; everything else is escaped, so the text cannot add markup of its own.
 */
export function linkHtml(text) {
  const s = String(text ?? "");
  let out = "";
  let at = 0;
  let found = false;
  for (const m of s.matchAll(LINKS)) {
    found = true;
    out += body(s.slice(at, m.index));
    if (m[2]) {
      out += `<a href="${attr(m[2])}">${attr(m[1])}</a>`;
    } else {
      const url = m[0].replace(/[.,;:!?)\]}'"]+$/, "");
      out += `<a href="${attr(url)}">${attr(url)}</a>` + body(m[0].slice(url.length));
    }
    at = m.index + m[0].length;
  }
  return found ? out + body(s.slice(at)) : null;
}

const FENCE = /```([\s\S]*?)(?:```|$)/g;
/** What sits between a fence's backticks: an optional one-word language label on the first line, then the code. */
function fenceParts(inner) {
  const nl = inner.indexOf("\n");
  const first = nl < 0 ? null : inner.slice(0, nl).trim();
  const labelled = first !== null && /^[\w+#.-]{0,20}$/.test(first);
  return { lang: labelled ? first : "", code: (labelled ? inner.slice(nl + 1) : inner).replace(/\n$/, "") };
}

/**
 * A message cut into prose and code blocks, in order: [{code:false,text}] and [{code:true,text,lang}]. The fence lines
 * and the language label ("```PLAIN_TEXT") are not in the text; a fence that never closes takes the rest of the message;
 * empty parts are dropped. Inline `backticks` stay in the prose.
 */
export function splitFences(text) {
  const src = String(text ?? ""), out = [];
  const prose = (t) => { t = t.trim(); if (t) out.push({ code: false, text: t }); };
  let at = 0;
  for (const m of src.matchAll(FENCE)) {
    prose(src.slice(at, m.index));
    const { lang, code } = fenceParts(m[1]);
    if (code.trim()) out.push({ code: true, text: code, lang });
    at = m.index + m[0].length;
  }
  prose(src.slice(at));
  return out;
}

/**
 * Markdown as plain words, for the one-line list and the toast: bold, italic, strike and code marks, headings, quote
 * marks and backslash escapes dropped, a link shown as its words and a picture as "[picture]". What is inside code is
 * kept as it is, and arithmetic ("2 * 3"), snake_case and file globs ("*.json") are left alone.
 */
export function plainMd(s) {
  const codes = [];
  const stash = (code) => "\u0000" + (codes.push(code) - 1) + "\u0000";
  let t = String(s ?? "").replace(FENCE, (_m, inner) => stash(fenceParts(inner).code))
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_m, _tick, code) => stash(code.trim()));
  t = t.replace(/`+/g, "") // a code span cut off by a shortened title has no closing mark
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[picture]")
    .replace(/\[((?:\\.|[^\]])+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "$1")
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?=$|[^\w])/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,;:!?])/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?=$|[^\w])/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, "$1");
  return t.replace(/\u0000(\d+)\u0000/g, (_m, i) => codes[Number(i)]);
}

/** A title for one line: Markdown as plain words, whitespace flattened, cut to `max`. */
export const cleanTitle = (s, max) => cleanText(plainMd(s), max);
