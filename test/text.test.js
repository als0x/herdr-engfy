import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanText, emojify, linkHtml } from "../mod/text.js";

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

test("emojify turns Lark's Chinese emoji codes into the emoji", () => {
  assert.equal(emojify("cuma method reguler aja [笑哭]"), "cuma method reguler aja 😂");
  assert.equal(emojify("pake herdr tui [泪奔][赞]"), "pake herdr tui 😭👍");
});

test("emojify marks a code it does not know as [emoji], and leaves other brackets alone", () => {
  assert.equal(emojify("hmm [某某表情] ok"), "hmm [emoji] ok");
  assert.equal(emojify("lihat [1] dan [Media: file_v3_x] dan [link]"), "lihat [1] dan [Media: file_v3_x] dan [link]");
  assert.equal(emojify("tanpa kode"), "tanpa kode");
});

test("emojify does not touch a Markdown link whose text is Chinese", () => {
  assert.equal(emojify("[评论](https://x.example/1) dan [赞]"), "[评论](https://x.example/1) dan 👍");
});

test("linkHtml makes a web address clickable and escapes everything else", () => {
  assert.equal(linkHtml("lihat https://example.com/a?b=1&c=2 ya"), 'lihat <a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a> ya');
  assert.equal(linkHtml("a < b & c > d https://x.io"), 'a &lt; b &amp; c &gt; d <a href="https://x.io">https://x.io</a>');
});

test("linkHtml keeps line breaks and leaves out the punctuation after an address", () => {
  assert.equal(linkHtml("baris satu\nbaris dua https://x.io/a)."), 'baris satu<br>baris dua <a href="https://x.io/a">https://x.io/a</a>).');
  assert.equal(linkHtml("cek https://x.io/a, lalu http://y.io!"), 'cek <a href="https://x.io/a">https://x.io/a</a>, lalu <a href="http://y.io">http://y.io</a>!');
});

test("linkHtml turns a Markdown link into a link with its own words", () => {
  assert.equal(linkHtml("buka [dokumen ini](https://x.io/doc?a=1) ya"), 'buka <a href="https://x.io/doc?a=1">dokumen ini</a> ya');
});

test("linkHtml is null without a web address, and never links another scheme", () => {
  assert.equal(linkHtml("tanpa link sama sekali"), null);
  assert.equal(linkHtml("javascript:alert(1) file:///etc/passwd ftp://x.io"), null);
  assert.equal(linkHtml('[x](javascript:alert(1)) https://ok.io'), '[x](javascript:alert(1)) <a href="https://ok.io">https://ok.io</a>');
  assert.equal(linkHtml(""), null);
});

test("linkHtml cannot be made to break out of the href", () => {
  assert.equal(linkHtml('https://x.io/"onmouseover="x'), '<a href="https://x.io/&quot;onmouseover=&quot;x">https://x.io/&quot;onmouseover=&quot;x</a>');
});
