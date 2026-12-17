import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessage, MAX_BODY, looseCardTitle } from "../mod/content.js";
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

const ACTIONS = "[回复](https://applink.feishu.cn/a?x=1) [查看评论](https://applink.feishu.cn/b?y=2)";

test("a Base reply card is translated, with or without a name, and its card title too", () => {
  const named = parseMessage(m("interactive", `<card title="新增回复">\n@Rina Sari(ou_x1) 回复了记录 [Move invoice](https://t.larksuite.com/record/abc) 中的评论：oke sudah\n${ACTIONS}\n</card>`));
  assert.equal(named.card.title, "New reply");
  assert.equal(named.card.md, "Rina Sari replied to a comment on Move invoice: oke sudah\n[Reply](https://applink.feishu.cn/a?x=1) [View comment](https://applink.feishu.cn/b?y=2)");
  const unnamed = parseMessage(m("interactive", `<card title="新增回复">\n@ou_f3c7306aad1dd50d2413 回复了记录 [Move invoice](https://t.larksuite.com/record/abc) 中的评论：oke\n</card>`));
  assert.equal(unnamed.card.md, "Someone replied to a comment on Move invoice: oke");
});

test("the titles of the other Base cards are translated and the action links of a mention keep working", () => {
  const mention = parseMessage(m("interactive", `<card title="评论提及">\n@Rina Sari(ou_x1) 在记录 [Move invoice](https://t.larksuite.com/record/abc) 的评论中提及了你： cek\n${ACTIONS}\n</card>`));
  assert.equal(mention.card.title, "Comment mention");
  assert.match(mention.card.md, /^Rina Sari mentioned you in a comment on Move invoice: cek\n\[Reply\]\(.*\) \[View comment\]\(.*\)$/);
  assert.equal(parseMessage(m("interactive", '<card title="新增评论">\nx\n</card>')).card.title, "New comment");
  assert.equal(parseMessage(m("interactive", '<card title="Halo">\nx\n</card>')).card.title, "Halo");
});

test("a Base card in the list title has no action links and no Chinese", () => {
  const t = cardText(`<card title="新增回复">\n@ou_f3c7306aad1dd50d2413 回复了记录 [Move invoice](https://t.larksuite.com/record/abc) 中的评论：oke\n${ACTIONS}\n</card>`);
  assert.equal(t, "Someone replied to a comment on Move invoice: oke");
  assert.equal(cardText(`<card>@Rina Sari(ou_x1) 在记录 [R](https://t.larksuite.com/record/abc) 中新增了一条评论：ya\n${ACTIONS}\n</card>`), "Rina Sari commented on R: ya");
});

test("a comment or mention with no name, and a mention later in the text, are still translated", () => {
  const body = "[Move invoice](https://t.larksuite.com/record/abc)";
  assert.equal(cardText(`<card>@ou_f3c7306aad1dd50d2413 在记录 ${body} 中新增了一条评论：ya @Dimas(ou_y2) cek</card>`), "Someone commented on Move invoice: ya Dimas cek");
  assert.equal(cardText(`<card>@ou_f3c7306aad1dd50d2413 在记录 ${body} 的评论中提及了你：tolong</card>`), "Someone mentioned you in a comment on Move invoice: tolong");
});

const TASK = "[\\[MSite\\] Handle Egift](https://applink.larksuite.com/client/todo/detail?guid=1)";

test("Lark Task cards (Tasks Assistant): a new comment, a reply to someone's comment and being added as follower are English", () => {
  const comment = parseMessage(m("interactive", `<card title="Comment added">\n@Eka Putra(ou_x1) 在 ${TASK} 中添加了一条评论：\n@Jihan(ou_x2) bisa cek flow nya\n</card>`));
  assert.equal(comment.card.md, "Eka Putra commented on [MSite] Handle Egift: Jihan bisa cek flow nya");
  const reply = parseMessage(m("interactive", `<card title="Comment reply">\n@Jihan Qurrotul 'Aini(ou_x2) 在 ${TASK} 中回复了 @Eka Putra(ou_x1) 的评论： @Eka Putra(ou_x1) oke siap\n</card>`));
  assert.equal(reply.card.md, "Jihan Qurrotul 'Aini replied to Eka Putra's comment on [MSite] Handle Egift: Eka Putra oke siap");
  const follow = parseMessage(m("interactive", `<card title="Subscriber changed">\n@Jihan(ou_x2) 将你添加为关注人：${TASK}\n</card>`));
  assert.equal(follow.card.md, "Jihan added you as a follower: [MSite] Handle Egift");
});

test("Lark Task cards in a one-line title have no Chinese either, with or without a name for the author", () => {
  assert.equal(cardText(`<card title="Comment added">\n@Eka(ou_x1) 在 ${TASK} 中添加了一条评论：\nbisa\n</card>`), "Eka commented on [MSite] Handle Egift: bisa");
  assert.equal(cardText(`<card>@ou_f3c7306aad1dd50d2413 在 ${TASK} 中回复了 @ou_aa11 的评论： ya</card>`), "Someone replied to Someone's comment on [MSite] Handle Egift: ya");
});

test("looseCardTitle: a title stored before the translation (links already cut to their text) is translated too", () => {
  assert.equal(looseCardTitle("Tasks Assistant: Eka Putra 在 [MSite] Handle Egift Physical Swap to Point Exc... 中添加了一条评论： Jihan Qur…"),
    "Tasks Assistant: Eka Putra commented on [MSite] Handle Egift Physical Swap to Point Exc...: Jihan Qur…");
  assert.equal(looseCardTitle("Bot: Jihan 在 Show Redemption 中回复了 Devi 的评论： oke"), "Bot: Jihan replied to Devi's comment on Show Redemption: oke");
  assert.equal(looseCardTitle("Bot: Jihan 将你添加为关注人：Show Redemption"), "Bot: Jihan added you as a follower: Show Redemption");
  assert.equal(looseCardTitle("Bot: Rina 在记录 Move invoice 的评论中提及了你： cek"), "Bot: Rina mentioned you in a comment on Move invoice: cek");
  assert.equal(looseCardTitle("Bot: Rina 在记录 Move invoice 中新增了一条评论：ya"), "Bot: Rina commented on Move invoice: ya");
  assert.equal(looseCardTitle("Bot: Rina 回复了记录 Move invoice 中的评论：oke"), "Bot: Rina replied to a comment on Move invoice: oke");
  assert.equal(looseCardTitle("Rina: halo, apa kabar"), "Rina: halo, apa kabar");
});
