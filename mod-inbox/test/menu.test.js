import { test } from "node:test";
import assert from "node:assert/strict";
import { itemMenuProps, footerButtons, aboveAt } from "../mod/menu.js";

const item = { id: "lk:grp:oc_1", source: "lark", kind: "group", url: "https://example.com/m/1", title: "secret title", meta: "secret meta" };
const line = {
  id: "om_1", who: "Alice", time: 1700000000000,
  text: "secret body", md: "**secret md**", card: { title: "secret card", md: "secret card md" }, images: ["img_secret"], file: { name: "secret.pdf" },
};

test("the props name the item and the message, nothing else", () => {
  assert.deepEqual(itemMenuProps(item, line), {
    source: "lark", kind: "group", item: "lk:grp:oc_1", url: "https://example.com/m/1", message: "om_1", who: "Alice", time: 1700000000000,
  });
});

test("no message text, title, picture or file name reaches the other mod", () => {
  const json = JSON.stringify(itemMenuProps(item, line));
  for (const secret of ["secret body", "secret md", "secret card", "secret title", "secret meta", "img_secret", "secret.pdf"]) {
    assert.ok(!json.includes(secret), secret);
  }
});

test("missing fields become null or empty, never undefined", () => {
  const props = itemMenuProps({ id: "x", source: "gitlab", kind: "mentioned" }, {});
  assert.deepEqual(props, { source: "gitlab", kind: "mentioned", item: "x", url: null, message: null, who: "", time: null });
});

test("only a real message id is passed on: a Lark om_ id or a GitLab note id", () => {
  for (const [id, want] of [["om_x100b7d258ff", "om_x100b7d258ff"], ["123456", "123456"], ["mr", null], ["pending-1", null], ["", null], [42, null], [undefined, null]]) {
    assert.equal(itemMenuProps(item, { ...line, id }).message, want, String(id));
  }
});

test("a name is cut by characters, never in the middle of one", () => {
  const who = "a".repeat(59) + "\u{1F600}" + "b";
  assert.equal(itemMenuProps(item, { ...line, who }).who, "a".repeat(59) + "\u{1F600}");
});

test("a long or non-string name is cut or dropped", () => {
  assert.equal(itemMenuProps(item, { ...line, who: "n".repeat(200) }).who.length, 60);
  assert.equal(itemMenuProps(item, { ...line, who: 42 }).who, "");
});

import { menuAt } from "../mod/menu.js";

test("the popup opens beside the icon, to its right with the tops level, the gap scaled by the zoom", () => {
  assert.deepEqual(menuAt({ x: 300, y: 120, width: 22, height: 22 }, 0.9), { x: 300 + 22 + 4 * 0.9, y: 120 });
  assert.deepEqual(menuAt({ x: 10, y: 20, width: 22, height: 22 }, 1), { x: 36, y: 20 });
});

test("without a usable press position the popup keeps the app's default place", () => {
  for (const bad of [undefined, null, {}, { x: "1", y: 2, width: 3, height: 4 }, { x: NaN, y: 0, width: 1, height: 1 }, { x: 1, y: 2, width: Infinity, height: 4 }]) {
    assert.equal(menuAt(bad, 1), undefined, JSON.stringify(bad));
  }
});

test("a missing or bad zoom counts as 1", () => {
  for (const z of [undefined, null, 0, -1, NaN, "x"]) assert.deepEqual(menuAt({ x: 0, y: 0, width: 10, height: 10 }, z), { x: 14, y: 0 });
});

import { messageMenu } from "../mod/menu.js";

const ids = (entries) => entries.map((e) => e.id);
const grpItem = { source: "lark", kind: "group" };
const dmItem = { source: "lark", kind: "dm" };

test("a Lark chat message offers reply in a thread and reply, then the other mod's entry", () => {
  for (const item of [grpItem, dmItem]) {
    const e = messageMenu(item, { id: "om_1" }, { mode: "chat", extra: "Assign ke agen\u2026" });
    assert.deepEqual(ids(e), ["thread", "reply", "external"], item.kind);
    assert.deepEqual(e.map((x) => x.label), ["Reply in thread", "Reply", "Assign ke agen\u2026"]);
  }
});

test("without a mod in item_menu there is no external entry", () => {
  assert.deepEqual(ids(messageMenu(grpItem, { id: "om_1" }, { mode: "chat", extra: "" })), ["thread", "reply"]);
});

test("a message that cannot be replied to gets only the external entry, or nothing", () => {
  assert.deepEqual(ids(messageMenu({ source: "gitlab", kind: "mentioned" }, { id: "123" }, { mode: null, extra: "Lainnya" })), ["external"]);
  assert.deepEqual(messageMenu({ source: "gitlab", kind: "mentioned" }, { id: "123" }, { mode: null, extra: "" }), []);
  assert.deepEqual(ids(messageMenu({ source: "lark", kind: "base" }, { id: "om_1" }, { mode: "comment", extra: "Lainnya" })), ["external"]);
});

test("a message still being sent, or one without a Lark id, gets no reply entries", () => {
  for (const id of ["pending-1", "mr", "", undefined]) {
    assert.deepEqual(ids(messageMenu(grpItem, { id }, { mode: "chat", extra: "Lainnya" })), ["external"], String(id));
  }
  assert.deepEqual(messageMenu(grpItem, { id: "om_1", sending: true }, { mode: "chat", extra: "Lainnya" }), []);
});

test("footerButtons: an item from the inbox keeps its buttons: Open, Go to space, Done, Snooze, Close", () => {
  assert.deepEqual(footerButtons({ url: "u" }, { space: true, assign: true }), ["open", "space", "done", "snooze", "close"]);
  assert.deepEqual(footerButtons({ url: "u" }, { space: false, assign: false }), ["open", "done", "snooze", "close"]);
  assert.deepEqual(footerButtons({ url: null }, { space: false, assign: false }), ["done", "snooze", "close"]);
});

test("footerButtons: a merge request from Services Focus has Assign to agent, Open and Close, and nothing else", () => {
  assert.deepEqual(footerButtons({ focus: true, url: "u" }, { space: true, assign: true }), ["assign", "open", "close"]);
  assert.deepEqual(footerButtons({ focus: true, url: "u" }, { space: false, assign: false }), ["open", "close"]);
  assert.deepEqual(footerButtons({ focus: true, url: null }, { space: false, assign: true }), ["assign", "close"]);
});

const btn = { x: 1329, y: 952, width: 91, height: 23 };

test("aboveAt puts a popup of the given size above the button, its right edge on the button's right edge, with a 4 px gap", () => {
  assert.deepEqual(aboveAt(btn, 1, { width: 440, height: 500 }), { x: 1329 + 91 - 440, y: 952 - 500 - 4 });
});

test("aboveAt scales the popup's size and the gap by the zoom, since the bounds are in zoomed pixels", () => {
  assert.deepEqual(aboveAt(btn, 0.9, { width: 440, height: 500 }), { x: 1329 + 91 - 440 * 0.9, y: 952 - 500 * 0.9 - 4 * 0.9 });
});

test("aboveAt never starts left of or above the window", () => {
  assert.deepEqual(aboveAt({ x: 100, y: 100, width: 50, height: 20 }, 1, { width: 440, height: 500 }), { x: 0, y: 0 });
});

test("aboveAt without usable bounds gives nothing, and a missing zoom counts as 1", () => {
  assert.equal(aboveAt(null, 1, { width: 1, height: 1 }), undefined);
  assert.equal(aboveAt({ x: NaN, y: 1, width: 1, height: 1 }, 1, { width: 1, height: 1 }), undefined);
  assert.deepEqual(aboveAt(btn, undefined, { width: 440, height: 500 }), aboveAt(btn, 1, { width: 440, height: 500 }));
});
