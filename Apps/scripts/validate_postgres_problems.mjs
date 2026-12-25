import { readFile, writeFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const databaseUrl = process.env.LEARNING_DATABASE_URL;
if (!databaseUrl) {
  console.error("LEARNING_DATABASE_URL is required; provide a protected STG read-only connection.");
  process.exit(2);
}
const writeStatus = process.argv.includes("--write-status");
const requested = new Set(process.argv.slice(2).filter((value) => !value.startsWith("--")));
const problems = JSON.parse(await readFile(new URL("../data/problems.json", import.meta.url), "utf8"));
const selected = requested.size ? problems.filter((problem) => requested.has(problem.id)) : problems;
if (requested.size && selected.length !== requested.size) {
  console.error("One or more requested problem IDs were not found.");
  process.exit(2);
}

function normalized(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return Number(value);
  return value;
}

function closeEnough(actual, expected, tolerance) {
  if (actual === null || expected === null) return actual === expected;
  const actualNumber = typeof actual === "number" ? actual : /^-?\d+(?:\.\d+)?$/.test(actual) ? Number(actual) : NaN;
  const expectedNumber = typeof expected === "number" ? expected : /^-?\d+(?:\.\d+)?$/.test(expected) ? Number(expected) : NaN;
  if (Number.isFinite(actualNumber) && Number.isFinite(expectedNumber)) return Math.abs(actualNumber - expectedNumber) <= tolerance;
  return String(actual) === String(expected);
}

function resultsMatch(actual, expected, spec) {
  if (actual.fields.length !== expected.fields.length || actual.rows.length !== expected.rows.length) return false;
  const tolerance = Number.isFinite(spec?.numericTolerance) ? spec.numericTolerance : 0;
  const rows = (result) => result.rows.map((row) => result.fields.map((field) => normalized(row[field.name])));
  const left = rows(actual);
  const right = rows(expected);
  if (spec?.rowOrder === "sensitive") {
    return left.every((row, index) => row.every((value, column) => closeEnough(value, right[index][column], tolerance)));
  }
  const unmatched = [...right.keys()];
  for (const row of left) {
    const index = unmatched.find((candidate) => row.every((value, column) => closeEnough(value, right[candidate][column], tolerance)));
    if (index === undefined) return false;
    unmatched.splice(unmatched.indexOf(index), 1);
  }
  return unmatched.length === 0;
}

const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
const outcomes = [];
try {
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  for (const problem of selected) {
    try {
      const answer = await client.query(problem.answerSql);
      const judge = await client.query(problem.judgeSql);
      const matched = resultsMatch(answer, judge, problem.resultSpec);
      outcomes.push({ id: problem.id, status: matched ? "pass" : "answer_judge_mismatch" });
    } catch (error) {
      outcomes.push({ id: problem.id, status: "sql_error", sqlstate: error.code || "unknown" });
    }
  }
  await client.query("ROLLBACK");
} catch (error) {
  try { await client.query("ROLLBACK"); } catch { /* connection may not be established */ }
  console.error(`PostgreSQL validation could not complete (SQLSTATE ${error.code || "unknown"}).`);
  process.exitCode = 2;
} finally {
  await client.end().catch(() => {});
}

for (const outcome of outcomes) console.log(`${outcome.id}\t${outcome.status}${outcome.sqlstate ? `\t${outcome.sqlstate}` : ""}`);
const failures = outcomes.filter((outcome) => outcome.status !== "pass").length;
console.log(`Validated ${outcomes.length} problems; ${failures} failed.`);
if (writeStatus && !failures && outcomes.length) {
  const status = {
    verifiedProblemIds: outcomes.map((outcome) => outcome.id),
    verifiedAt: new Date().toISOString(),
    environment: process.env.LEARNING_DB_ENVIRONMENT || "STG",
  };
  await writeFile(new URL("../data/postgres-problem-status.json", import.meta.url), `${JSON.stringify(status, null, 2)}\n`);
  console.log(`Wrote compatibility status for ${outcomes.length} problems.`);
}
if (failures) process.exitCode = 1;
