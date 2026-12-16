import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanText } from "../mod/text.js";

test("newlines and tabs become single spaces", () => {
  assert.equal(cleanText("a\nb\t c", 10), "a b c");
  assert.equal(cleanText("  a\r\n\r\n b  ", 20), "a b");
});

test("a long title is cut to max and ends with an ellipsis", () => {
  const out = cleanText("x".repeat(300), 60);
  assert.ok([...out].length <= 60);
  assert.ok(out.endsWith("…"));
});

test("text that already fits is unchanged", () => {
  assert.equal(cleanText("pendek", 60), "pendek");
});

test("emoji are never cut in half", () => {
  const out = cleanText("😀".repeat(100), 11);
  assert.ok([...out].length <= 11);
  assert.ok(![...out].includes("�"));
  assert.ok(!/[\uD800-\uDBFF]$/.test(out) && !/^[\uDC00-\uDFFF]/.test(out));
});

test("non-Latin text passes through unchanged when short", () => {
  assert.equal(cleanText("مرحبا بالعالم", 40), "مرحبا بالعالم");
  assert.equal(cleanText("你好，世界", 40), "你好，世界");
});

test("non-string input becomes an empty string", () => {
  assert.equal(cleanText(null, 10), "");
  assert.equal(cleanText(undefined, 10), "");
});
