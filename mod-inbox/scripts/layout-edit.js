// Adds or removes the Inbox in a herdr-app layout file: a column on the right of the root row, folded to a rail on demand
// (see mod/dock.js). Used by install.sh; kept apart from it so the edit can be tested.
import fs from "node:fs";
import { SIDE_ID, WIDE_PX } from "../mod/dock.js";

const inboxBlock = () => ({ id: "inbox", type: "block", content: { mod: "inbox" }, size: { weight: 1 } });

/** Takes every node called `id` out of the tree, except below `keep`. Returns whether it took one. */
function drop(node, id, keep) {
  let removed = false;
  node.children = (node.children ?? []).filter((c) => {
    if (c.id === id) { removed = true; return false; }
    if (c !== keep && drop(c, id, keep)) removed = true;
    return true;
  });
  return removed;
}

/** @returns {{layout: any, changed: boolean}} */
export function editLayout(layout, action) {
  if (layout?.type !== "row") throw new Error("the layout has no root row to put the right-hand column in");
  const side = layout.children.find((c) => c.id === SIDE_ID);
  // Older installs put the block at the bottom of the left sidebar: it moves, so the inbox is never shown twice.
  const strayRemoved = drop(layout, "inbox", side);
  if (action === "remove") {
    layout.children = layout.children.filter((c) => c !== side);
    return { layout, changed: Boolean(side) || strayRemoved };
  }
  if (side) return { layout, changed: strayRemoved };
  layout.children.push({ id: SIDE_ID, type: "column", size: { px: WIDE_PX }, children: [inboxBlock()] });
  return { layout, changed: true };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, action] = process.argv.slice(2);
  const { layout, changed } = editLayout(JSON.parse(fs.readFileSync(file, "utf8")), action);
  if (!changed) console.log("layout: no changes");
  else {
    fs.writeFileSync(file, JSON.stringify(layout, null, 2) + "\n");
    console.log("layout: " + (action === "add" ? "inbox column added on the right" : "inbox column removed"));
  }
}
