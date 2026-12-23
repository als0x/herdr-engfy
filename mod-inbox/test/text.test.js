import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanText, emojify, linkHtml, plainMd, cleanTitle, splitFences } from "../mod/text.js";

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
  assert.equal(emojify("just the regular method [笑哭]"), "just the regular method 😂");
  assert.equal(emojify("pake herdr tui [泪奔][赞]"), "pake herdr tui 😭👍");
});

test("emojify marks a code it does not know as [emoji], and leaves other brackets alone", () => {
  assert.equal(emojify("hmm [某某表情] ok"), "hmm [emoji] ok");
  assert.equal(emojify("see [1] and [Media: file_v3_x] and [link]"), "see [1] and [Media: file_v3_x] and [link]");
  assert.equal(emojify("no code"), "no code");
});

test("emojify does not touch a Markdown link whose text is Chinese", () => {
  assert.equal(emojify("[评论](https://x.example/1) and [赞]"), "[评论](https://x.example/1) and 👍");
});

test("linkHtml makes a web address clickable and escapes everything else", () => {
  assert.equal(linkHtml("see https://example.com/a?b=1&c=2 ok"), 'see <a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a> ok');
  assert.equal(linkHtml("a < b & c > d https://x.io"), 'a &lt; b &amp; c &gt; d <a href="https://x.io">https://x.io</a>');
});

test("linkHtml keeps line breaks and leaves out the punctuation after an address", () => {
  assert.equal(linkHtml("line one\nline two https://x.io/a)."), 'line one<br>line two <a href="https://x.io/a">https://x.io/a</a>).');
  assert.equal(linkHtml("check https://x.io/a, then http://y.io!"), 'check <a href="https://x.io/a">https://x.io/a</a>, then <a href="http://y.io">http://y.io</a>!');
});

test("linkHtml turns a Markdown link into a link with its own words", () => {
  assert.equal(linkHtml("open [this document](https://x.io/doc?a=1) ok"), 'open <a href="https://x.io/doc?a=1">this document</a> ok');
});

test("linkHtml is null without a web address, and never links another scheme", () => {
  assert.equal(linkHtml("no link at all"), null);
  assert.equal(linkHtml("javascript:alert(1) file:///etc/passwd ftp://x.io"), null);
  assert.equal(linkHtml('[x](javascript:alert(1)) https://ok.io'), '[x](javascript:alert(1)) <a href="https://ok.io">https://ok.io</a>');
  assert.equal(linkHtml(""), null);
});

test("linkHtml cannot be made to break out of the href", () => {
  assert.equal(linkHtml('https://x.io/"onmouseover="x'), '<a href="https://x.io/&quot;onmouseover=&quot;x">https://x.io/&quot;onmouseover=&quot;x</a>');
});

test("plainMd drops bold, italic, strike and inline code marks but keeps the words, and what is inside code", () => {
  assert.equal(plainMd("**Run a command** `cd /tmp; rm -f *.json`"), "Run a command cd /tmp; rm -f *.json");
  assert.equal(plainMd("fix: set `global.__currentYear` to the year"), "fix: set global.__currentYear to the year");
  assert.equal(plainMd("_italic_ word and ~~gone~~ and __bold__"), "italic word and gone and bold");
  assert.equal(plainMd("```js\nconst a = 1;\n```"), "const a = 1;");
  assert.equal(plainMd("tanya\n\n```PLAIN_TEXT\nuntuk solving\n```\nthank you"), "tanya\n\nuntuk solving\nthank you");
});

test("plainMd leaves arithmetic, snake_case and file globs alone", () => {
  assert.equal(plainMd("2 * 3 * 4 = 24"), "2 * 3 * 4 = 24");
  assert.equal(plainMd("use snake_case_name and a_b"), "use snake_case_name and a_b");
  assert.equal(plainMd("delete *.json and *.log"), "delete *.json and *.log");
});

test("plainMd removes headings, quote marks and backslash escapes, and shows links and pictures in words", () => {
  assert.equal(plainMd("# Judul\n> kutipan\nisi"), "Judul\nkutipan\nisi");
  assert.equal(plainMd("\\[Motul\\] Migration Member Attributes"), "[Motul] Migration Member Attributes");
  assert.equal(plainMd("see [document](https://x.io/d) and ![Image](img_v3_abc)"), "see document and [picture]");
});

test("cleanTitle is plainMd, flattened and cut", () => {
  assert.equal(cleanTitle("Tabot: **Run a command**\n`ls -la`", 200), "Tabot: Run a command ls -la");
  assert.equal(cleanTitle("**a** b c d e f", 6), "a b c…");
  assert.equal(cleanTitle(undefined, 10), "");
});

test("plainMd drops a backtick whose code was cut off by a shortened title", () => {
  assert.equal(plainMd("Tabot: **Run a command** `cd /tmp; rm -f *.js…"), "Tabot: Run a command cd /tmp; rm -f *.js…");
});

test("splitFences cuts a message into prose and code blocks, without the fence lines and the language label", () => {
  const msg = "is this relevant?\n\n```PLAIN_TEXT\nto solve it, add:\n  arn:aws:iam::1:role/x\n```\nthank you";
  assert.deepEqual(splitFences(msg), [
    { code: false, text: "is this relevant?" },
    { code: true, text: "to solve it, add:\n  arn:aws:iam::1:role/x", lang: "PLAIN_TEXT" },
    { code: false, text: "thank you" },
  ]);
});

test("splitFences: no fence is one prose block; a fence that never closes takes the rest; empty parts are dropped", () => {
  assert.deepEqual(splitFences("hello\nworld"), [{ code: false, text: "hello\nworld" }]);
  assert.deepEqual(splitFences("look at this\n```\nline 1\nline 2"), [
    { code: false, text: "look at this" },
    { code: true, text: "line 1\nline 2", lang: "" },
  ]);
  assert.deepEqual(splitFences("```sh\nls\n```"), [{ code: true, text: "ls", lang: "sh" }]);
  assert.deepEqual(splitFences(""), []);
});

test("splitFences keeps inline backticks in prose and treats ```code on one line``` as a block too", () => {
  assert.deepEqual(splitFences("use `ls -la` ok"), [{ code: false, text: "use `ls -la` ok" }]);
  assert.deepEqual(splitFences("a ```echo hi``` b"), [
    { code: false, text: "a" }, { code: true, text: "echo hi", lang: "" }, { code: false, text: "b" },
  ]);
});

test("emojify: the placeholders Lark puts for a picture, a file, a video or a voice message are words, not [emoji]", () => {
  assert.equal(emojify("see [图片] here, plus [文件] and [视频] and [语音]"), "see [picture] here, plus [file] and [video] and [voice]");
});

test("emojify knows the codes seen in real messages (thanks, big laugh) and more of Lark's standard set", () => {
  assert.equal(emojify("[感谢][大笑]"), "🙏😆");
  assert.equal(emojify("[再见] [干杯] [闭嘴] [咒骂] [篮球]"), "👋 🍻 🤐 🤬 🏀");
  assert.equal(emojify("[某某表情]"), "[emoji]", "a code still not in the table stays [emoji]");
});

const lark = JSON.parse(readFileSync(new URL("./fixtures/lark-emoji-names.json", import.meta.url), "utf8")).names;

test("emojify covers every emoji name Lark has: none is left as its bracket or as [emoji]", () => {
  const missing = lark.filter((n) => { const r = emojify("[" + n + "]"); return r === "[" + n + "]" || r === "[emoji]"; });
  assert.deepEqual(missing, []);
});

test("emojify reads names with punctuation, Latin letters or digits, and still leaves ordinary brackets alone", () => {
  assert.equal(emojify("[什么？] [冲！] [萌虎打Call] [100分]"), "❓ 🏃 🐯 💯");
  assert.equal(emojify("[OK] [1] [2026] [Yes] [build ok]"), "[OK] [1] [2026] [Yes] [build ok]");
  assert.equal(emojify("[某某表情]"), "[emoji]");
});
