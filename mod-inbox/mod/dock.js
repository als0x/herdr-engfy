// The right-hand column the inbox lives in, and folding it to a rail. Pure: main.js reads the layout and runs the commands.
export const SIDE_ID = "inbox-side";
export const RAIL_PX = 44;
export const WIDE_PX = 320;
const EXPANDED_MIN = 160; // narrower than this the column shows the rail (the shipped sidebar draws its rail the same way)

export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/** @param {any} node the `inbox-side` layout node, or null when this layout has none (the inbox then sits in the left sidebar) */
export function dockState(node) {
  if (!node) return { docked: false, collapsed: false };
  const px = node.size?.px;
  return { docked: true, collapsed: typeof px === "number" && px < EXPANDED_MIN };
}

/** The width to resize the column to: the rail when it is open, the remembered width (else the default) when it is a rail. */
export function nextWidth(node, remembered) {
  if (!dockState(node).collapsed) return RAIL_PX;
  return Number.isFinite(remembered) && remembered >= EXPANDED_MIN ? remembered : WIDE_PX;
}

/** What the folded rail shows, from the items selectItems gives (each with its `read`): the unread ones, in total, that need me, and per source. */
export function railCounts(items) {
  const c = { total: 0, needs: 0, gitlab: 0, lark: 0 };
  for (const it of items) {
    if (it.read) continue;
    c.total++;
    if (it.level === "notify") c.needs++;
    if (it.source === "gitlab") c.gitlab++;
    else if (it.source === "lark") c.lark++;
  }
  return c;
}
