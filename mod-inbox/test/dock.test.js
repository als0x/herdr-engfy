import { test } from "node:test";
import assert from "node:assert/strict";
import { SIDE_ID, RAIL_PX, WIDE_PX, findNode, dockState, nextWidth } from "../mod/dock.js";

const tree = (side) => ({ id: "root", type: "row", children: [{ id: "work", type: "column" }, ...(side ? [side] : [])] });

test("findNode walks the tree and returns null when the id is absent", () => {
  const side = { id: SIDE_ID, type: "column", size: { px: 320 } };
  assert.equal(findNode(tree(side), SIDE_ID), side);
  assert.equal(findNode(tree(null), SIDE_ID), null);
  assert.equal(findNode(null, SIDE_ID), null);
});

test("a layout without the right column has no dock: nothing to collapse", () => {
  assert.deepEqual(dockState(null), { docked: false, collapsed: false });
  assert.deepEqual(dockState(undefined), { docked: false, collapsed: false });
});

test("the column is expanded at its normal width and collapsed at rail width", () => {
  assert.deepEqual(dockState({ size: { px: 320 } }), { docked: true, collapsed: false });
  assert.deepEqual(dockState({ size: { px: 160 } }), { docked: true, collapsed: false });
  assert.deepEqual(dockState({ size: { px: 159 } }), { docked: true, collapsed: true });
  assert.deepEqual(dockState({ size: { px: RAIL_PX } }), { docked: true, collapsed: true });
});

test("a hidden column or one without a pixel size counts as expanded (its width is not ours to judge)", () => {
  assert.deepEqual(dockState({ size: { weight: 1 } }), { docked: true, collapsed: false });
  assert.deepEqual(dockState({}), { docked: true, collapsed: false });
});

test("collapsing goes to the rail", () => {
  assert.equal(nextWidth({ size: { px: 380 } }, 300), RAIL_PX);
});

test("expanding returns to the width remembered before collapsing", () => {
  assert.equal(nextWidth({ size: { px: RAIL_PX } }, 380), 380);
});

test("expanding with nothing usable remembered falls back to the default width", () => {
  assert.equal(nextWidth({ size: { px: RAIL_PX } }, undefined), WIDE_PX);
  assert.equal(nextWidth({ size: { px: RAIL_PX } }, 40), WIDE_PX); // a remembered rail is not a width to return to
  assert.equal(nextWidth({ size: { px: RAIL_PX } }, "wide"), WIDE_PX);
  assert.equal(nextWidth({ size: { px: RAIL_PX } }, NaN), WIDE_PX);
});

import { railCounts } from "../mod/dock.js";

const u = (source, level, read = false) => ({ source, level, read });

test("railCounts counts what is unread: the total, what needs me, and each source", () => {
  const items = [u("gitlab", "notify"), u("lark", "normal"), u("lark", "notify"), u("lark", "normal", true), u("gitlab", "normal", true)];
  assert.deepEqual(railCounts(items), { total: 3, needs: 2, gitlab: 1, lark: 2 });
});

test("railCounts of nothing is all zeros, and read items never count", () => {
  assert.deepEqual(railCounts([]), { total: 0, needs: 0, gitlab: 0, lark: 0 });
  assert.deepEqual(railCounts([u("lark", "notify", true)]), { total: 0, needs: 0, gitlab: 0, lark: 0 });
});
