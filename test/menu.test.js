import { test } from "node:test";
import assert from "node:assert/strict";
import { itemMenuProps } from "../mod/menu.js";

const item = { id: "lk:grp:oc_1", source: "lark", kind: "group", url: "https://example.com/m/1", title: "secret title", meta: "secret meta" };
const line = {
  id: "om_1", who: "Nadia", time: 1700000000000,
  text: "secret body", md: "**secret md**", card: { title: "secret card", md: "secret card md" }, images: ["img_secret"], file: { name: "secret.pdf" },
};

test("the props name the item and the message, nothing else", () => {
  assert.deepEqual(itemMenuProps(item, line), {
    source: "lark", kind: "group", item: "lk:grp:oc_1", url: "https://example.com/m/1", message: "om_1", who: "Nadia", time: 1700000000000,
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
