import { test } from "node:test";
import assert from "node:assert/strict";
import { withDirectLark } from "../mod/shell.js";

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const harness = (probeOut = "/n/bin/node\n/n/bin/lark-cli\n") => {
  const slow = [], direct = [];
  return {
    slow, direct,
    slowExec: async (c, a, o) => { slow.push([c, ...a]); return c === "/bin/sh" ? ok(probeOut) : ok("slow"); },
    exec: async (c, a, o) => { direct.push([c, ...a]); return ok("direct"); },
  };
};

test("lark-cli runs straight through node once its location is known; the login shell is used only to find it", async () => {
  const h = harness();
  const run = withDirectLark(h.slowExec, h.exec);
  assert.equal((await run("lark-cli", ["im", "+x"])).stdout, "direct");
  assert.equal((await run("lark-cli", ["im", "+y"])).stdout, "direct");
  assert.deepEqual(h.direct, [["/n/bin/node", "/n/bin/lark-cli", "im", "+x"], ["/n/bin/node", "/n/bin/lark-cli", "im", "+y"]]);
  assert.equal(h.slow.length, 1); // the probe, once
  assert.equal(h.slow[0][0], "/bin/sh");
});

test("calls made at the same time share one probe", async () => {
  const h = harness();
  const run = withDirectLark(h.slowExec, h.exec);
  await Promise.all([run("lark-cli", ["a"]), run("lark-cli", ["b"]), run("lark-cli", ["c"])]);
  assert.equal(h.slow.length, 1);
});

test("everything else still goes through the shell", async () => {
  const h = harness();
  const run = withDirectLark(h.slowExec, h.exec);
  assert.equal((await run("glab", ["api", "todos"])).stdout, "slow");
  assert.deepEqual(h.slow, [["glab", "api", "todos"]]);
  assert.equal(h.direct.length, 0);
});

test("a probe that finds nothing usable falls back to the shell and is tried again later", async () => {
  const h = harness("not a path\n");
  const run = withDirectLark(h.slowExec, h.exec);
  assert.equal((await run("lark-cli", ["a"])).stdout, "slow");
  assert.equal((await run("lark-cli", ["b"])).stdout, "slow");
  assert.equal(h.slow.filter((c) => c[0] === "/bin/sh").length, 2);
});

test("if the located program can no longer be started, the shell takes over and the location is looked up again", async () => {
  let broken = true;
  const h = harness();
  const run = withDirectLark(h.slowExec, async (c, a) => { if (broken) { broken = false; throw new Error("ENOENT"); } return h.exec(c, a); });
  assert.equal((await run("lark-cli", ["a"])).stdout, "slow");
  assert.equal((await run("lark-cli", ["b"])).stdout, "direct");
  assert.equal(h.slow.filter((c) => c[0] === "/bin/sh").length, 2);
});

test("a program given by absolute path (mkdir) runs directly: it needs no shell to be found", async () => {
  const h = harness();
  const run = withDirectLark(h.slowExec, h.exec);
  assert.equal((await run("/bin/mkdir", ["-p", "/x"])).stdout, "direct");
  assert.deepEqual(h.direct, [["/bin/mkdir", "-p", "/x"]]);
  assert.equal(h.slow.length, 0);
});

test("options such as the working directory reach lark-cli", async () => {
  let seen = null;
  const run = withDirectLark(async () => ok("/n/bin/node\n/n/bin/lark-cli\n"), async (c, a, o) => { seen = o; return ok("x"); });
  await run("lark-cli", ["a"], { cwd: "/tmp/x" });
  assert.deepEqual(seen, { cwd: "/tmp/x" });
});
