// Display text helper: flatten whitespace and cut by code point so emoji stay whole.

/** @param {unknown} s @param {number} max */
export function cleanText(s, max) {
  if (typeof s !== "string") return "";
  const flat = s.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  if (chars.length <= max) return flat;
  return chars.slice(0, Math.max(0, max - 1)).join("") + "…";
}
