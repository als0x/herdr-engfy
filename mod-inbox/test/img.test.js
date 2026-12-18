import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadImage, sweepImages, IMG_DIR } from "../mod/img.js";

const HOME = "/Users/me/.config/herdr-app";
const okOut = JSON.stringify({ ok: true, data: { saved_path: HOME + "/inbox/img/img_v3_aaa.png", size_bytes: 10 } });
const recorder = (res) => { const calls = []; return { calls, exec: async (c, a) => { calls.push([c, ...a]); return c === "/bin/mkdir" ? { code: 0, stdout: "", stderr: "" } : res; } }; };

test("downloadImage makes a private folder, then runs lark-cli with that folder as its working directory", async () => {
  const calls = [];
  const exec = async (c, a, o) => { calls.push([c, a, o]); return c === "lark-cli" ? { code: 0, stdout: okOut, stderr: "" } : { code: 0, stdout: "", stderr: "" }; };
  const r = await downloadImage(exec, HOME, "om_abc", "img_v3_aaa");
  assert.deepEqual(r, { path: "inbox/img/img_v3_aaa.png" });
  assert.deepEqual(calls[0], ["/bin/mkdir", ["-m", "700", "-p", "--", HOME + "/" + IMG_DIR], undefined]);
  assert.deepEqual(calls[1], ["lark-cli", ["im", "+messages-resources-download", "--message-id", "om_abc", "--file-key", "img_v3_aaa", "--type", "image", "--output", "img_v3_aaa.png", "--as", "user", "--format", "json"], { cwd: HOME + "/" + IMG_DIR }]);
});

test("downloadImage stops at a folder it cannot make", async () => {
  const calls = [];
  const exec = async (c, a) => { calls.push(c); return { code: 1, stdout: "", stderr: "mkdir: Permission denied" }; };
  assert.deepEqual(await downloadImage(exec, HOME, "om_abc", "img_v3_aaa"), { error: "mkdir: Permission denied" });
  assert.deepEqual(calls, ["/bin/mkdir"]);
});

test("downloadImage refuses ids that are not plain keys, before running anything", async () => {
  const { exec, calls } = recorder({ code: 0, stdout: okOut, stderr: "" });
  for (const [m, k] of [["om_a;rm", "img_1"], ["om_a", "../etc/passwd"], ["om_a", "file_v3_x"], ["", "img_1"], ["om_a", "img_1/../x"]]) {
    assert.match((await downloadImage(exec, HOME, m, k)).error, /invalid/);
  }
  assert.equal(calls.length, 0);
});

test("downloadImage reports a lark-cli error, a failed exit and unreadable output", async () => {
  const denied = recorder({ code: 1, stdout: JSON.stringify({ ok: false, error: { message: "no permission" } }), stderr: "" });
  assert.deepEqual(await downloadImage(denied.exec, HOME, "om_a", "img_1"), { error: "no permission" });
  const crash = recorder({ code: 2, stdout: "", stderr: "boom" });
  assert.deepEqual(await downloadImage(crash.exec, HOME, "om_a", "img_1"), { error: "boom" });
  const junk = recorder({ code: 0, stdout: "not json", stderr: "" });
  assert.match((await downloadImage(junk.exec, HOME, "om_a", "img_1")).error, /could not be read/);
  const noPath = recorder({ code: 0, stdout: JSON.stringify({ ok: true, data: {} }), stderr: "" });
  assert.match((await downloadImage(noPath.exec, HOME, "om_a", "img_1")).error, /could not be read/);
});

test("sweepImages removes every file in the folder and survives a missing folder or a file that cannot go", async () => {
  const removed = [];
  const fs = { readdir: async () => ["a.png", "b.png"], unlink: async (p) => { removed.push(p); } };
  await sweepImages(fs, HOME);
  assert.deepEqual(removed, [HOME + "/" + IMG_DIR + "/a.png", HOME + "/" + IMG_DIR + "/b.png"]);
  await sweepImages({ readdir: async () => { throw new Error("ENOENT"); }, unlink: async () => {} }, HOME);
  const some = [];
  await sweepImages({ readdir: async () => ["a", "b"], unlink: async (p) => { if (p.endsWith("/a")) throw new Error("busy"); some.push(p); } }, HOME);
  assert.equal(some.length, 1);
});

const withMime = (mime, mvCode = 0) => {
  const calls = [];
  const exec = async (c, a, o) => {
    calls.push([c, ...a]);
    if (c === "lark-cli") return { code: 0, stdout: okOut, stderr: "" };
    if (c === "/usr/bin/file") return { code: 0, stdout: mime + "\n", stderr: "" };
    return { code: c === "/bin/mv" ? mvCode : 0, stdout: "", stderr: "" };
  };
  return { calls, exec };
};

test("downloadImage gives the file the extension its content has (a JPEG saved as .png is renamed)", async () => {
  const { exec, calls } = withMime("image/jpeg");
  const r = await downloadImage(exec, HOME, "om_abc", "img_v3_aaa");
  assert.deepEqual(r, { path: "inbox/img/img_v3_aaa.jpg" });
  assert.deepEqual(calls.find((c) => c[0] === "/usr/bin/file"), ["/usr/bin/file", "--mime-type", "-b", HOME + "/" + IMG_DIR + "/img_v3_aaa.png"]);
  assert.deepEqual(calls.find((c) => c[0] === "/bin/mv"), ["/bin/mv", "--", HOME + "/" + IMG_DIR + "/img_v3_aaa.png", HOME + "/" + IMG_DIR + "/img_v3_aaa.jpg"]);
});

test("a PNG, an unknown type, or a failed rename leaves the .png name alone", async () => {
  for (const [mime, mv] of [["image/png", 0], ["application/octet-stream", 0], ["image/gif", 1]]) {
    const { exec, calls } = withMime(mime, mv);
    const r = await downloadImage(exec, HOME, "om_abc", "img_v3_aaa");
    assert.deepEqual(r, { path: "inbox/img/img_v3_aaa.png" }, mime);
    if (mime !== "image/gif") assert.equal(calls.some((c) => c[0] === "/bin/mv"), false);
  }
});

import { fitBox } from "../mod/img.js";

test("downloadImage also returns the picture's size when macOS can read it, so the popup can reserve the right box", async () => {
  const calls = [];
  const exec = async (c, a) => {
    calls.push([c, ...a]);
    if (c === "lark-cli") return { code: 0, stdout: okOut, stderr: "" };
    if (c === "/usr/bin/sips") return { code: 0, stdout: "/x/img_v3_aaa.png\n  pixelWidth: 1170\n  pixelHeight: 2532\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const r = await downloadImage(exec, HOME, "om_abc", "img_v3_aaa");
  assert.deepEqual(r, { path: "inbox/img/img_v3_aaa.png", width: 1170, height: 2532 });
  assert.deepEqual(calls.find((c) => c[0] === "/usr/bin/sips"), ["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", HOME + "/" + IMG_DIR + "/img_v3_aaa.png"]);
  const broken = async (c) => (c === "lark-cli" ? { code: 0, stdout: okOut, stderr: "" } : c === "/usr/bin/sips" ? { code: 1, stdout: "", stderr: "no" } : { code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await downloadImage(broken, HOME, "om_abc", "img_v3_aaa"), { path: "inbox/img/img_v3_aaa.png" });
});

test("fitBox scales a picture down to fit a square, keeps its proportions, never enlarges, and falls back to the square", () => {
  assert.deepEqual(fitBox(1170, 2532, 240), { w: 111, h: 240 });
  assert.deepEqual(fitBox(1600, 900, 240), { w: 240, h: 135 });
  assert.deepEqual(fitBox(100, 50, 240), { w: 100, h: 50 }, "a small picture keeps its size");
  assert.deepEqual(fitBox(undefined, undefined, 240), { w: 240, h: 240 });
  assert.deepEqual(fitBox(0, 10, 240), { w: 240, h: 240 });
  assert.deepEqual(fitBox(10000, 1, 240), { w: 240, h: 1 }, "never less than one pixel");
});
