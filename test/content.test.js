import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessage, MAX_BODY } from "../mod/content.js";
import { cardText } from "../mod/lark.js";

const m = (msg_type, content) => ({ msg_type, content });

test("plain text keeps its line breaks and is capped at 4000 characters", () => {
  assert.deepEqual(parseMessage(m("text", "baris satu\r\nbaris dua\n\n\n\nbaris tiga  ")), { text: "baris satu\nbaris dua\n\nbaris tiga" });
  const long = parseMessage(m("text", "x".repeat(6000))).text;
  assert.equal([...long].length, MAX_BODY);
  assert.ok(long.endsWith("…"));
  assert.equal(MAX_BODY, 4000);
});

test("a post's embedded images come out as keys and leave the text", () => {
  const r = parseMessage(m("post", "Halo team\nstaging error\n![Image](img_v3_aaa)\nmohon dicek\n![Image](img_v3_bbb)"));
  assert.deepEqual(r, { text: "Halo team\nstaging error\n\nmohon dicek", images: ["img_v3_aaa", "img_v3_bbb"] });
});

test("an image message is just its key", () => {
  assert.deepEqual(parseMessage(m("image", "[Image: img_v3_aaa]")), { images: ["img_v3_aaa"] });
});

test("videos, files and audio become a labelled file, never fetched", () => {
  assert.deepEqual(parseMessage(m("media", '<video key="file_v3_x" name="demo.mov" duration="12s" cover_image_key="img_v3_c"/>')), { file: { kind: "Video", name: "demo.mov", duration: "12s" } });
  assert.deepEqual(parseMessage(m("file", '<file key="file_v3_x" name="laporan.pdf" size="2048"/>')), { file: { kind: "File", name: "laporan.pdf" } });
  assert.deepEqual(parseMessage(m("audio", '<audio key="file_v3_x" duration="3s"/>')), { file: { kind: "Audio", name: "", duration: "3s" } });
});

test("a bot card gives its title and its markdown body with line breaks kept", () => {
  const r = parseMessage(m("interactive", '<card title="Deploy &amp; migrasi selesai">\n**Versi** 2.14.0\n- migrasi: 3 dari 3\n- waktu: 4m\n\n[Lihat pipeline](https://ci.example.com/p/1)\n</card>'));
  assert.deepEqual(r, { card: { title: "Deploy & migrasi selesai", md: "**Versi** 2.14.0\n- migrasi: 3 dari 3\n- waktu: 4m\n\n[Lihat pipeline](https://ci.example.com/p/1)" } });
});

test("a card without a title still renders, mentions lose their open id, and Base comment cards read as English", () => {
  assert.deepEqual(parseMessage(m("interactive", "<card>halo @Rina(ou_abc123) cek ini</card>")), { card: { md: "halo Rina cek ini" } });
  const base = "<card>@Rina Sari(ou_x1) 在记录 [Move invoice](https://t.larksuite.com/record/abc) 的评论中提及了你：cek lagi ya</card>";
  assert.deepEqual(parseMessage(m("interactive", base)), { card: { md: "Rina Sari mentioned you in a comment on Move invoice: cek lagi ya" } });
});

test("an empty or unknown message gives an empty result", () => {
  assert.deepEqual(parseMessage(m("text", "")), {});
  assert.deepEqual(parseMessage({}), {});
  assert.deepEqual(parseMessage(m("system", "Dimas joined the group")), { text: "Dimas joined the group" });
});

test("HTML paragraphs in text become line breaks and entities are decoded", () => {
  assert.deepEqual(parseMessage(m("text", "<p>Halo Siang Team</p><p>tnc di promo &amp; checkout</p><p>jadi&nbsp;gitu<br/>ya</p>")), { text: "Halo Siang Team\ntnc di promo & checkout\njadi gitu\nya" });
});

test("[Media: key], [File: key] and [Audio: key] markers inside a post become a file and leave the text", () => {
  assert.deepEqual(parseMessage(m("post", "[Media: file_v3_example_0001-0002]\ntitip cek, tombol klaim")), { text: "titip cek, tombol klaim", file: { kind: "Video", name: "" } });
  assert.deepEqual(parseMessage(m("post", "[File: file_v3_x]\nlaporan")), { text: "laporan", file: { kind: "File", name: "" } });
});

test("Chinese emoji codes show as emoji in a popup message and in the list title", () => {
  assert.deepEqual(parseMessage(m("text", "cuma method reguler aja [笑哭]")), { text: "cuma method reguler aja 😂" });
  assert.equal(cardText("pake herdr tui [泪奔]"), "pake herdr tui 😭");
  assert.equal(parseMessage(m("interactive", '<card title="Halo">\nok [赞]\n</card>')).card.md, "ok 👍");
});
