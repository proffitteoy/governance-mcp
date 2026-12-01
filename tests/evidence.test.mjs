import test from "node:test";
import assert from "node:assert/strict";
import { createEvaluator } from "../src/evidence.mjs";

const old = { apiSha: "a".repeat(40), webSha: "b".repeat(40), checkSha: "c".repeat(40) };
const source = "https://github.com/example/synthetic/actions/runs/1/job/2";
const record = { ...old, status: "passed", source };
const evaluate = createEvaluator([record]);
test("reviewed old combination passes with its source", () => {
  assert.deepEqual(evaluate(old), { status: "passed", sources: [source] });
});
test("each revision independently invalidates coverage", () => {
  for (const key of Object.keys(old)) {
    assert.equal(evaluate({ ...old, [key]: "d".repeat(40) }, old).status, "target_uncovered");
  }
});
test("a caller cannot promote a reported result to CI", () => {
  assert.deepEqual(createEvaluator()(old, record), { status: "caller_report_unverified", sources: [] });
});
test("reviewed failure remains visible alongside success", () => {
  assert.equal(createEvaluator([record, { ...record, status: "failed" }])(old).status, "failed");
});
test("short revisions are rejected", () => {
  assert.throws(() => evaluate({ ...old, checkSha: "abc" }), TypeError);
});
