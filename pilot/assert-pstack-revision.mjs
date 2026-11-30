import assert from "node:assert/strict";
import library from "../skill-library.json" with { type: "json" };

export function assertPstackRevision(revision) {
  const expected = library.sources.pstack.revision;
  assert.match(expected, /^[a-f0-9]{40}$/);
  assert.equal(revision, expected, "pstack source revision differs from the checkout manifest");
}
