import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { quote, wrapExec } from "../mod/shell.js";

// A real exec, like herdr's: runs a program and returns {code, stdout, stderr}.
const realExec = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }));
});
const sh = wrapExec(realExec, "/bin/sh", ["-c"]);

test("quote wraps in single quotes and survives embedded quotes", () => {
  assert.equal(quote("abc"), "'abc'");
  assert.equal(quote("it's"), "'it'\\''s'");
});

test("stdout of the inner command comes back unchanged", async () => {
  const r = await sh("printf", ["%s", '[{"a":1}]']);
  assert.deepEqual(r, { code: 0, stdout: '[{"a":1}]', stderr: "" });
});

test("arguments with spaces, quotes and shell characters are passed literally", async () => {
  const nasty = `it's "x" $HOME; echo pwned`;
  const r = await sh("printf", ["%s", nasty]);
  assert.equal(r.stdout, nasty);
});

test("the inner exit code and stderr are reported, not the shell's", async () => {
  const r = await sh("sh", ["-c", "echo oops >&2; exit 3"]);
  assert.equal(r.code, 3);
  assert.match(r.stderr, /oops/);
  assert.equal(r.stdout, "");
});

test("a program that cannot be found is a non-zero result with the shell's message", async () => {
  const r = await sh("definitely-not-a-program-xyz", []);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /not found|no such/i);
});

test("noise the shell prints before the command does not leak into stdout", async () => {
  const noisy = wrapExec(realExec, "/bin/sh", ["-c"], "echo 'welcome to my shell'; ");
  const r = await noisy("printf", ["%s", "[1]"]);
  assert.equal(r.stdout, "[1]");
});

test("a result without our markers falls back to the raw exec result", async () => {
  const raw = async () => ({ code: 7, stdout: "x", stderr: "y" });
  assert.deepEqual(await wrapExec(raw, "/bin/zsh")("glab", []), { code: 7, stdout: "x", stderr: "y" });
});

test("the options (timeout) are forwarded", async () => {
  let seen;
  await wrapExec(async (_c, _a, o) => { seen = o; return { code: 0, stdout: "", stderr: "" }; }, "/bin/zsh")("glab", [], { timeout: 1234 });
  assert.deepEqual(seen, { timeout: 1234 });
});
