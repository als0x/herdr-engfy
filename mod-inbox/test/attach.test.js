import { test } from "node:test";
import assert from "node:assert/strict";
import { attachKind, makeAttachment, addAttachments, parsePicked, MAX_ATTACHMENTS } from "../mod/attach.js";

test("attachKind: pictures Lark takes as images are images, anything else is a file, extension case ignored", () => {
  for (const f of ["a.png", "b.JPG", "c.jpeg", "d.gif", "e.webp", "f.bmp", "g.heic", "h.tiff"]) assert.equal(attachKind(f), "image", f);
  for (const f of ["report.pdf", "data.csv", "archive.zip", "noext", "picture.svg", "photo.png.exe"]) assert.equal(attachKind(f), "file", f);
});

test("makeAttachment: absolute path split into the folder (the cwd lark-cli needs) and the file name", () => {
  assert.deepEqual(makeAttachment("/Users/x/Desktop/Laporan Q3.pdf"), { path: "/Users/x/Desktop/Laporan Q3.pdf", dir: "/Users/x/Desktop", name: "Laporan Q3.pdf", kind: "file" });
  assert.equal(makeAttachment("/a/b.png").kind, "image");
  assert.equal(makeAttachment("/b.png").dir, "/");
});

test("makeAttachment: relative paths, folders, empty names and control characters are refused", () => {
  assert.equal(makeAttachment("report.pdf"), null);
  assert.equal(makeAttachment("/a/folder/"), null);
  assert.equal(makeAttachment(""), null);
  assert.equal(makeAttachment("/a/b\nc.png"), null);
  assert.equal(makeAttachment("/a/../b.png"), null, "no .. in the path");
  assert.equal(makeAttachment(undefined), null);
});

test("addAttachments: new files are added at the end, the same file once, at most MAX_ATTACHMENTS, refused paths reported", () => {
  const r1 = addAttachments([], ["/a/1.png", "/a/2.pdf", "relative.txt"]);
  assert.deepEqual(r1.list.map((a) => a.name), ["1.png", "2.pdf"]);
  assert.deepEqual(r1.skipped, ["relative.txt"]);
  const r2 = addAttachments(r1.list, ["/a/2.pdf", "/a/3.zip"]);
  assert.deepEqual(r2.list.map((a) => a.name), ["1.png", "2.pdf", "3.zip"]);
  const many = addAttachments([], Array.from({ length: MAX_ATTACHMENTS + 3 }, (_, i) => `/a/f${i}.txt`));
  assert.equal(many.list.length, MAX_ATTACHMENTS);
  assert.equal(many.skipped.length, 3);
});

test("parsePicked: the dialog's output is one path per line", () => {
  assert.deepEqual(parsePicked("/a/b.png\n/c/d e.pdf\n\n"), ["/a/b.png", "/c/d e.pdf"]);
  assert.deepEqual(parsePicked(""), []);
  assert.deepEqual(parsePicked(undefined), []);
});
