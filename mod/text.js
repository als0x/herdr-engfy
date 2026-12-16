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
