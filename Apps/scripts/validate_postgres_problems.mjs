import { readFile, writeFile } from "node:fs/promises";
import { safeSqlstate, validateOneProblem } from "./postgres_problem_validator.mjs";

const databaseUrl = process.env.LEARNING_DATABASE_URL;
if (!databaseUrl) {
  console.error("LEARNING_DATABASE_URL is required; provide a protected STG read-only connection.");
  process.exit(2);
}
const { default: pg } = await import("pg");
const { Client } = pg;
const writeStatus = process.argv.includes("--write-status");
const requested = new Set(process.argv.slice(2).filter((value) => !value.startsWith("--")));
const problems = JSON.parse(await readFile(new URL("../data/problems.json", import.meta.url), "utf8"));
const selected = requested.size ? problems.filter((problem) => requested.has(problem.id)) : problems;
if (requested.size && selected.length !== requested.size) {
  console.error("One or more requested problem IDs were not found.");
  process.exit(2);
}


const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000 });
const outcomes = [];
try {
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  for (const problem of selected) outcomes.push(await validateOneProblem(client, problem, outcomes.length));
  await client.query("ROLLBACK");
} catch (error) {
  try { await client.query("ROLLBACK"); } catch { /* connection may not be established */ }
  console.error(`PostgreSQL validation could not complete (SQLSTATE ${safeSqlstate(error)}).`);
  process.exitCode = 2;
} finally {
  await client.end().catch(() => {});
}

for (const outcome of outcomes) console.log(`${outcome.id}\t${outcome.status}${outcome.sqlstate ? `\t${outcome.sqlstate}` : ""}`);
const failures = outcomes.filter((outcome) => outcome.status !== "pass").length;
console.log(`Validated ${outcomes.length} problems; ${failures} failed.`);
if (writeStatus && !failures && outcomes.length) {
  if (process.env.LEARNING_DB_ENVIRONMENT !== "STG") {
    console.error("Set LEARNING_DB_ENVIRONMENT=STG before writing the UI compatibility status.");
    process.exitCode = 2;
  } else {
    let previous = { verifiedProblemIds: [] };
    try { previous = JSON.parse(await readFile(new URL("../data/postgres-problem-status.json", import.meta.url), "utf8")); } catch { /* start with no verified IDs */ }
    const verifiedAt = new Date().toISOString();
    const verificationByProblem = { ...(previous.verificationByProblem || {}) };
    for (const outcome of outcomes) verificationByProblem[outcome.id] = { verifiedAt, environment: "STG" };
    const status = {
      verifiedProblemIds: [...new Set([...(previous.verifiedProblemIds || []), ...outcomes.map((outcome) => outcome.id)])].sort(),
      verifiedAt,
      environment: "STG",
      verificationByProblem,
    };
    await writeFile(new URL("../data/postgres-problem-status.json", import.meta.url), `${JSON.stringify(status, null, 2)}\n`);
    console.log(`Wrote compatibility status for ${outcomes.length} problems.`);
  }
}
if (failures) process.exitCode = 1;
