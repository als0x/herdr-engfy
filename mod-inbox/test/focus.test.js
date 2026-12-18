import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS } from "../mod/config.js";
import { parseMrs, fetchServiceMrs } from "../mod/gitlab.js";
import { serviceLabels, pickRows, FOCUS_ALL, splitHeight, fracFromDrag, cleanFrac, MIN_BOTTOM, MIN_TOP, focusVisible } from "../mod/focus.js";

const mr = (o = {}) => ({
  id: 9001, iid: 214, project_id: 42, state: "opened", title: "Add retry to the export", draft: false, has_conflicts: false,
  author: { name: "Bob O'Neil" }, updated_at: "2026-12-18T10:00:00.000Z", web_url: "https://git.example.com/payments/api/-/merge_requests/214", ...o,
});

test("parseMrs makes a popup-ready item of each open MR", () => {
  const [it] = parseMrs([mr()], "payments/api");
  assert.equal(it.id, "fm:42:214");
  assert.equal(it.source, "gitlab");
  assert.equal(it.kind, "merge_request");
  assert.equal(it.title, "Add retry to the export");
  assert.equal(it.meta, "payments/api · Bob O'Neil");
  assert.equal(it.author, "Bob O'Neil");
  assert.equal(it.url, "https://git.example.com/payments/api/-/merge_requests/214");
  assert.equal(it.time, Date.parse("2026-12-18T10:00:00.000Z"));
  assert.equal(it.project, "payments/api");
  assert.deepEqual(it.ref, { project: 42, kind: "merge_requests", iid: 214, note: null });
  assert.equal(it.focus, true);
  assert.equal(it.read, true);
  assert.equal(it.draft, false);
  assert.equal(it.conflict, false);
});

test("parseMrs marks drafts and conflicts, and drops anything that is not an open MR or has no usable ids", () => {
  const out = parseMrs([mr({ draft: true, has_conflicts: true }), mr({ iid: 3, state: "merged" }), mr({ iid: "x" }), mr({ project_id: null }), null, "junk"], "p/s");
  assert.equal(out.length, 1);
  assert.equal(out[0].draft, true);
  assert.equal(out[0].conflict, true);
});

test("parseMrs tolerates missing author, title and date", () => {
  const [it] = parseMrs([mr({ author: null, title: undefined, updated_at: "nope" })], "p/s");
  assert.equal(it.title, "");
  assert.equal(it.meta, "p/s");
  assert.equal(it.author, "");
  assert.equal(it.time, 0);
});

test("parseMrs of something that is not a list is empty", () => {
  assert.deepEqual(parseMrs(null, "p/s"), []);
  assert.deepEqual(parseMrs({ message: "401" }, "p/s"), []);
});

test("fetchServiceMrs asks for the open MRs of the project, newest update first, and reads only", async () => {
  let call;
  const exec = async (cmd, args) => { call = { cmd, args }; return { code: 0, stdout: JSON.stringify([mr()]), stderr: "" }; };
  const cfg = { ...DEFAULTS, gitlab: { host: "git.example.com" } };
  const r = await fetchServiceMrs(exec, cfg, "payments/api");
  assert.equal(call.cmd, "glab");
  assert.equal(call.args[0], "api");
  assert.equal(call.args[1], "projects/payments%2Fapi/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=100");
  assert.deepEqual(call.args.slice(2), ["--hostname", "git.example.com"]);
  assert.ok(!call.args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a)));
  assert.equal(r.mrs.length, 1);
  assert.equal(r.mrs[0].project, "payments/api");
});

test("fetchServiceMrs reports a failure as an error, not as an empty list", async () => {
  const fail = async () => ({ code: 1, stdout: "", stderr: "404 Project Not Found" });
  assert.match((await fetchServiceMrs(fail, DEFAULTS, "a/b")).error, /404/);
  const junk = async () => ({ code: 0, stdout: "<html>", stderr: "" });
  assert.match((await fetchServiceMrs(junk, DEFAULTS, "a/b")).error, /not JSON/);
  const notList = async () => ({ code: 0, stdout: '{"message":"x"}', stderr: "" });
  assert.ok((await fetchServiceMrs(notList, DEFAULTS, "a/b")).error);
});

test("serviceLabels shows the last part of the path, and the whole path when two share it", () => {
  assert.deepEqual(serviceLabels(["payments/api", "web/storefront"]), [
    { path: "payments/api", label: "api" }, { path: "web/storefront", label: "storefront" },
  ]);
  assert.deepEqual(serviceLabels(["payments/api", "web/api", "infra/deploy"]), [
    { path: "payments/api", label: "payments/api" }, { path: "web/api", label: "web/api" }, { path: "infra/deploy", label: "deploy" },
  ]);
});

const row = (project, iid, time) => ({ id: `fm:1:${iid}`, project, time });

test("pickRows: All merges every loaded service, newest first; one service shows only its own", () => {
  const data = {
    "a/x": { state: "ok", mrs: [row("a/x", 1, 100), row("a/x", 2, 300)] },
    "b/y": { state: "ok", mrs: [row("b/y", 3, 200)] },
    "c/z": { state: "loading" },
  };
  assert.deepEqual(pickRows(data, FOCUS_ALL).rows.map((r) => r.id), ["fm:1:2", "fm:1:3", "fm:1:1"]);
  assert.deepEqual(pickRows(data, "b/y").rows.map((r) => r.id), ["fm:1:3"]);
});

test("pickRows reports loading while anything wanted has not arrived, and the errors of those that failed", () => {
  const data = { "a/x": { state: "ok", mrs: [] }, "b/y": { state: "error", error: "404" }, "c/z": { state: "loading" } };
  const all = pickRows(data, FOCUS_ALL);
  assert.equal(all.loading, true);
  assert.deepEqual(all.errors, [{ path: "b/y", error: "404" }]);
  const one = pickRows(data, "a/x");
  assert.equal(one.loading, false);
  assert.deepEqual(one.errors, []);
  assert.equal(pickRows({}, "a/x").loading, true); // nothing asked yet
});

test("pickRows caps what All shows", () => {
  const mrs = Array.from({ length: 150 }, (_, i) => row("a/x", i, i));
  const r = pickRows({ "a/x": { state: "ok", mrs }, "b/y": { state: "ok", mrs: mrs.map((m) => ({ ...m, id: "b" + m.id })) } }, FOCUS_ALL);
  assert.equal(r.rows.length, 200);
});

test("splitHeight gives the lower half's height in px: the share of the column, kept between the minimums", () => {
  assert.equal(splitHeight(0.5, 1000), 500);
  assert.equal(splitHeight(0.9, 1000), 1000 - MIN_TOP);
  assert.equal(splitHeight(0.05, 1000), MIN_BOTTOM);
});

test("splitHeight: before the column has a size there is no height, and in a column too small for both minimums it is a half", () => {
  assert.equal(splitHeight(0.5, 0), null);
  assert.equal(splitHeight(0.5, undefined), null);
  assert.equal(splitHeight(0.8, MIN_TOP + MIN_BOTTOM - 40), Math.round((MIN_TOP + MIN_BOTTOM - 40) / 2));
});

test("fracFromDrag: dragging the divider up makes the lower half taller, down shorter, within the minimums", () => {
  assert.equal(fracFromDrag(0.5, -100, 1000), 0.6);
  assert.equal(fracFromDrag(0.5, 100, 1000), 0.4);
  assert.equal(fracFromDrag(0.5, -10000, 1000), (1000 - MIN_TOP) / 1000);
  assert.equal(fracFromDrag(0.5, 10000, 1000), MIN_BOTTOM / 1000);
  assert.equal(fracFromDrag(0.37, -50, 0), 0.37); // no column size yet: nothing moves
});

test("cleanFrac accepts a share between 0.1 and 0.9 and falls back to half for anything else", () => {
  assert.equal(cleanFrac(0.3), 0.3);
  for (const bad of [undefined, null, "0.3", NaN, 0, 1, 0.05, 0.95, -1]) assert.equal(cleanFrac(bad), 0.5);
});

test("focusVisible: Services Focus is under All and GitLab, and hidden under Lark and Needs me", () => {
  assert.equal(focusVisible("all"), true);
  assert.equal(focusVisible("gitlab"), true);
  assert.equal(focusVisible("lark"), false);
  assert.equal(focusVisible("needs"), false);
  assert.equal(focusVisible(undefined), false);
});
