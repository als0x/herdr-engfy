import { test } from "node:test";
import assert from "node:assert/strict";
import { matchSpace } from "../mod/spaces.js";

const spaces = [
  { id: "s1", folder: "/Users/x/billing-api" },
  { id: "s2", folder: null },
  { id: "s3", folder: "/Users/x/web-dashboard/" },
];

test("matches the last path segment of the project to a space folder name", () => {
  assert.equal(matchSpace("grp/billing-api", spaces), "s1");
  assert.equal(matchSpace("grp/web-dashboard", spaces), "s3");
});

test("no match, null project and null folders give null", () => {
  assert.equal(matchSpace("grp/other", spaces), null);
  assert.equal(matchSpace(null, spaces), null);
  assert.equal(matchSpace("grp/billing-api", [{ id: "s2", folder: null }]), null);
});
