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
