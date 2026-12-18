import { test } from "node:test";
import assert from "node:assert/strict";
import { editLayout } from "../scripts/layout-edit.js";

const base = () => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [{ id: "sidebar-lists", type: "column", children: [{ id: "spaces", type: "block" }] }] },
    { id: "work", type: "column" },
  ],
});
const ids = (n) => (n.children ?? []).map((c) => c.id);

test("add puts a right-hand column with the inbox block at the end of the root row", () => {
  const { layout, changed } = editLayout(base(), "add");
  assert.equal(changed, true);
  assert.deepEqual(ids(layout), ["sidebar", "work", "inbox-side"]);
  const side = layout.children[2];
  assert.equal(side.type, "column");
  assert.deepEqual(side.size, { px: 320 });
  assert.equal(side.min, undefined); // a minimum would stop it folding to the rail
  assert.deepEqual(side.children, [{ id: "inbox", type: "block", content: { mod: "inbox" }, size: { weight: 1 } }]);
});

test("add is idempotent", () => {
  const once = editLayout(base(), "add").layout;
  const twice = editLayout(once, "add");
  assert.equal(twice.changed, false);
  assert.deepEqual(ids(twice.layout), ["sidebar", "work", "inbox-side"]);
});

test("add moves an inbox block out of the left sidebar (older installs put it there)", () => {
  const old = base();
  old.children[0].children[0].children.push({ id: "inbox", type: "block", content: { mod: "inbox" }, size: { weight: 1 }, min: 120 });
  const { layout, changed } = editLayout(old, "add");
  assert.equal(changed, true);
  assert.deepEqual(ids(layout.children[0].children[0]), ["spaces"]);
  assert.deepEqual(ids(layout), ["sidebar", "work", "inbox-side"]);
});

test("remove takes out the right column and any old sidebar block", () => {
  const withBoth = editLayout(base(), "add").layout;
  withBoth.children[0].children[0].children.push({ id: "inbox", type: "block" });
  const { layout, changed } = editLayout(withBoth, "remove");
  assert.equal(changed, true);
  assert.deepEqual(ids(layout), ["sidebar", "work"]);
  assert.deepEqual(ids(layout.children[0].children[0]), ["spaces"]);
});

test("remove on a layout that has nothing of ours changes nothing", () => {
  const { changed } = editLayout(base(), "remove");
  assert.equal(changed, false);
});

test("a layout without a root row is refused", () => {
  assert.throws(() => editLayout({ id: "root", type: "column", children: [] }, "add"), /root row/);
});
