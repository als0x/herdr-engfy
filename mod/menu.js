// The props handed to the mod named by `item_menu` when the icon on a message is clicked. Pure.
// Only ids, the link and who wrote it: never a title, a message text, a picture or a file name, because the other mod
// is not this one and the rule here is that message text is read live and never kept or passed on.

const MAX_WHO = 60;
const text = (x) => (typeof x === "string" ? x : null);
// A Lark message id, or a GitLab note id. The local ids the popup makes up ("mr", "pending-1") mean nothing elsewhere.
const realId = (x) => (typeof x === "string" && (/^om_[A-Za-z0-9]+$/.test(x) || /^[0-9]+$/.test(x)) ? x : null);

/**
 * @param {{id: string, source: string, kind: string, url?: string|null}} item
 * @param {{id?: string, who?: unknown, time?: unknown}} line
 */
export function itemMenuProps(item, line) {
  return {
    source: item.source,
    kind: item.kind,
    item: item.id,
    url: text(item.url),
    message: realId(line.id),
    who: typeof line.who === "string" ? Array.from(line.who).slice(0, MAX_WHO).join("") : "",
    time: typeof line.time === "number" && Number.isFinite(line.time) ? line.time : null,
  };
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/**
 * Where the menu opens: just under the icon that was pressed, left edges together, so it appears where the pointer is.
 * `bounds` are the icon's window pixels from its mouse-down; the gap is 4 logical pixels, which the zoom scales.
 * Without usable bounds nothing is returned and the app places the popup itself.
 * @returns {{x: number, y: number} | undefined}
 */
export function menuAt(bounds, zoom) {
  if (!bounds || !finite(bounds.x) || !finite(bounds.y) || !finite(bounds.width) || !finite(bounds.height)) return undefined;
  const z = finite(zoom) && zoom > 0 ? zoom : 1;
  return { x: bounds.x, y: bounds.y + bounds.height + 4 * z };
}
