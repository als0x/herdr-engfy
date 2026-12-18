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
 * Where the other mod's popup opens: beside the icon that was pressed, to its right with the tops level. Beside, not
 * under: the popup can be tall, and the app keeps a popup inside the window by moving it up or down, which would take it
 * far from an icon low in the window; moved up or down, a popup that starts level with the icon still has it beside it.
 * `bounds` are the icon's window pixels; the gap is 4 logical pixels, which the zoom scales.
 * Without usable bounds nothing is returned and the app places the popup itself (at the pointer).
 * @returns {{x: number, y: number} | undefined}
 */
export function menuAt(bounds, zoom) {
  if (!bounds || !finite(bounds.x) || !finite(bounds.y) || !finite(bounds.width) || !finite(bounds.height)) return undefined;
  const z = finite(zoom) && zoom > 0 ? zoom : 1;
  return { x: bounds.x + bounds.width + 4 * z, y: bounds.y };
}

/**
 * The entries of the menu of one message. The two replies are this mod's own and only for a Lark chat message that has
 * a real id (a line still being sent has none yet); `extra` is the label of the entry that opens the `item_menu` mod.
 * @param {{source?: string}} item
 * @param {{id?: unknown, sending?: boolean}} line
 * @param {{mode: string|null, extra: string}} opts mode: what replyMode() said for the item
 * @returns {{id: "thread"|"reply"|"external", label: string}[]}
 */
export function messageMenu(item, line, { mode, extra }) {
  if (line?.sending) return [];
  const entries = [];
  if (item?.source === "lark" && mode === "chat" && typeof line?.id === "string" && /^om_[A-Za-z0-9]+$/.test(line.id)) {
    entries.push({ id: "thread", label: "Reply in thread" }, { id: "reply", label: "Reply" });
  }
  if (extra) entries.push({ id: "external", label: extra });
  return entries;
}

/**
 * The buttons at the foot of the popup, in order. An item from the inbox has Open (when it has a link), Go to space (when
 * a space matches it), Done, Snooze and Close. A merge request from Services Focus is not a notification, so it has no Done
 * or Snooze: Assign to agent (when `item_menu` names a mod), Open and Close.
 * @param {{focus?: boolean, url?: string|null}} item
 * @param {{space: boolean, assign: boolean}} opts
 * @returns {("assign"|"open"|"space"|"done"|"snooze"|"close")[]}
 */
export function footerButtons(item, { space, assign }) {
  if (item?.focus) return [...(assign ? ["assign"] : []), ...(item.url ? ["open"] : []), "close"];
  return [...(item?.url ? ["open"] : []), ...(space ? ["space"] : []), "done", "snooze", "close"];
}

/**
 * Where a popup of `size` (logical px) opens so that it sits above a button: its right edge on the button's right edge,
 * a 4 logical px gap over the button, and never past the window's left or top. `bounds` are the button's window pixels,
 * which are logical pixels times the zoom, like the popup's size. Without usable bounds nothing is returned.
 * @returns {{x: number, y: number} | undefined}
 */
export function aboveAt(bounds, zoom, size) {
  if (!bounds || !finite(bounds.x) || !finite(bounds.y) || !finite(bounds.width) || !finite(bounds.height)) return undefined;
  const z = finite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: Math.max(0, bounds.x + bounds.width - size.width * z),
    y: Math.max(0, bounds.y - size.height * z - 4 * z),
  };
}
