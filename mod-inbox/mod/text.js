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
  // The rest of Lark's list (the names its apps show), roughly matched; names that are only ASCII (OK, +1, Yes, 2026) stay as they are.
  "泣不成声": "😭", "我想静静": "😔", "碰拳": "👊", "看": "👀", "致敬": "🫡", "双手合十": "🙏", "思考": "🤔", "惊呆": "😳", "敲键盘": "⌨️",
  "欢呼": "🙌", "机智": "🤓", "笑容满面": "😄", "送心": "💝", "灵光一闪": "💡", "黑线": "😑", "抠鼻": "👃", "烦躁": "😣", "打脸": "😵", "吐血": "🩸",
  "新月脸": "🌜", "满月脸": "🌝", "呆无辜": "😶", "撒花": "🎉", "无辜笑": "😇", "笑": "🙂", "惊喜": "🤩", "嬉笑": "😁", "尬笑": "😅", "飞吻": "😘",
  "爱慕": "😍", "心心脸": "🥰", "财迷": "🤑", "做鬼脸": "😜", "摸头": "🫳", "脸红": "😳", "什么？": "❓", "求抱抱": "🤗", "翻白眼": "🙄", "震惊": "😱",
  "石化": "🗿", "汗": "😅", "无语": "😑", "鼾睡": "😴", "戴口罩": "😷", "背叛": "🔪", "听歌": "🎧", "吃饭": "🍚", "柠檬": "🍋", "了解": "👌",
  "我看行": "🆗", "在做了": "🛠️", "稍等": "⏳", "叹气": "😮‍💨", "举手": "🙋", "派对": "🥳", "冲！": "🏃", "耸肩摊手": "🤷", "送你小红花": "🌺",
  "击掌": "🖐️", "挥手": "👋", "点击": "👆", "踩": "👎", "小丑脸": "🤡", "不看": "🙈", "啊？": "😮", "公牛": "🐂", "小牛": "🐮", "萌虎打Call": "🐯",
  "欢兔喝彩": "🐰", "龙光焕发": "🐲", "巳巳如意": "🐍", "嘴唇": "👄", "胡瓜": "🥒", "鸡腿": "🍗", "辣椒": "🌶️", "冰糖葫芦": "🍡", "奶茶": "🧋",
  "勾号": "✅", "叉号": "❌", "100分": "💯", "牛": "🐮", "图钉": "📌", "闹钟": "⏰", "喇叭": "📣", "奖杯": "🏆", "火": "🔥", "彩虹": "🌈",
  "音乐": "🎵", "电视": "📺", "电影": "🎬", "南瓜灯": "🎃", "圣诞树": "🎄", "雪人": "⛄", "圣诞帽": "🎅", "烟花": "🎆", "一马当先": "🐎", "红包": "🧧",
  "发": "💰", "福": "🏮", "爆竹": "🧨", "元宵": "🥣", "月饼": "🥮", "玉兔": "🐇", "18禁": "🔞", "刀": "🔪", "请勿打扰": "🔕", "思考中": "🤔",
  "日程": "📅", "精神补给": "🍬", "灵光一现": "💡", "出差": "🧳", "在家办公": "🏠", "美好生活": "✨", "出行": "🚶", "公交车": "🚌", "飞行中": "✈️",
  "辛勤营业": "🏪", "天色已晚": "🌙", "感谢": "🙏", "大笑": "😆", "撇嘴": "😕", "发呆": "😶", "得意": "😌", "闭嘴": "🤐", "调皮": "😜", "愉快": "😄",
  "憨笑": "😀", "傲慢": "😤", "饥饿": "🤤", "咒骂": "🤬", "嘘": "🤫", "衰": "😩", "敲打": "🔨", "再见": "👋", "快哭了": "🥹", "皱眉": "😟",
  "吐舌": "😛", "笑脸": "😊", "敬礼": "🫡", "举杯": "🥂", "干杯": "🍻", "爱你": "🤟", "奋斗": "💪", "菜刀": "🔪", "炸弹": "💣", "篮球": "🏀",
  "足球": "⚽", "饭": "🍚", "瓢虫": "🐞", "完成": "✅",
};

/**
 * "[笑哭]" becomes 😂. A code that is not in the table becomes "[emoji]" when it is 1 to 6 Chinese characters; any other
 * bracket ("[1]", "[OK]", "[Media: x]") is left alone. A Markdown link "[文字](…)" is left alone.
 */
export function emojify(s) {
  return String(s ?? "").replace(/\[([^\[\]\n]{1,8})\](?!\()/g, (m, name) => EMOJI[name] ?? (/^[㐀-鿿]{1,6}$/.test(name) ? "[emoji]" : m));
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
