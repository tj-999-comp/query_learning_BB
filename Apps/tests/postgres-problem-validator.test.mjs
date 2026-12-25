import assert from "node:assert/strict";
import test from "node:test";
import { safeSqlstate, validateOneProblem } from "../scripts/postgres_problem_validator.mjs";

test("rolls a failed problem back to its savepoint and continues with later problems", async () => {
  const calls = [];
  const client = {
    async query(input) {
      const text = typeof input === "string" ? input : input.text;
      calls.push(text);
      if (text === "BROKEN SQL") {
        const error = new Error("internal database details");
        error.code = "42601";
        throw error;
      }
      if (text === "SELECT 1") return { fields: [{ name: "x" }], rows: [[1]] };
      return { fields: [{ name: "x" }], rows: [[1]] };
    },
  };
  const failed = await validateOneProblem(client, { id: "bad", answerSql: "BROKEN SQL", judgeSql: "SELECT 1" }, 0);
  const passed = await validateOneProblem(client, { id: "good", answerSql: "SELECT 1", judgeSql: "SELECT 1" }, 1);
  assert.deepEqual(failed, { id: "bad", status: "sql_error", sqlstate: "42601" });
  assert.deepEqual(passed, { id: "good", status: "pass" });
  assert.ok(calls.includes("ROLLBACK TO SAVEPOINT problem_0"));
  assert.ok(calls.includes("SAVEPOINT problem_1"));
});

test("reports only a validated five-character SQLSTATE", async () => {
  assert.equal(safeSqlstate({ code: "42501" }), "42501");
  assert.equal(safeSqlstate({ code: "driver-secret-host" }), "unknown");
  assert.equal(safeSqlstate(new Error("contains internal details")), "unknown");

  const client = {
    async query(input) {
      if (typeof input === "object" && input.text === "BROKEN SQL") {
        const error = new Error("internal database details with host name");
        error.code = "driver-secret-host";
        throw error;
      }
      return { fields: [{ name: "x" }], rows: [[1]] };
    },
  };
  const outcome = await validateOneProblem(client, { id: "bad", answerSql: "BROKEN SQL", judgeSql: "SELECT 1" }, 0);
  assert.deepEqual(outcome, { id: "bad", status: "sql_error", sqlstate: "unknown" });
  assert.equal(JSON.stringify(outcome).includes("host"), false);
});
