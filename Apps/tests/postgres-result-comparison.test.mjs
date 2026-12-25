import assert from "node:assert/strict";
import test from "node:test";
import { resultsMatch } from "../scripts/postgres_result_comparison.mjs";

const result = (fields, rows) => ({ fields: fields.map((name) => ({ name })), rows });

test("ignores output aliases while comparing positional values", () => {
  assert.equal(resultsMatch(result(["left_name"], [["A"]]), result(["right_name"], [["A"]])), true);
});

test("compares nulls only with nulls", () => {
  assert.equal(resultsMatch(result(["x"], [[null]]), result(["x"], [[null]])), true);
  assert.equal(resultsMatch(result(["x"], [[null]]), result(["x"], [["null"]])), false);
});

test("applies numeric tolerance to numeric driver strings", () => {
  assert.equal(resultsMatch(result(["x"], [["1.004"]]), result(["x"], [[1]]), { numericTolerance: 0.005 }), true);
  assert.equal(resultsMatch(result(["x"], [["1.01"]]), result(["x"], [[1]]), { numericTolerance: 0.005 }), false);
});

test("preserves duplicate rows and ignores order only when requested", () => {
  assert.equal(resultsMatch(result(["x"], [[1], [1], [2]]), result(["x"], [[2], [1], [1]])), true);
  assert.equal(resultsMatch(result(["x"], [[1], [1], [2]]), result(["x"], [[2], [1], [1]]), { rowOrder: "sensitive" }), false);
  assert.equal(resultsMatch(result(["x"], [[1], [1]]), result(["x"], [[1], [2]])), false);
});
