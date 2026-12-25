import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (await readFile(new URL("../functions/api/query.js", import.meta.url), "utf8"))
  .replace('import pg from "pg";', `const pg = { Pool: class {
    constructor(options) { this.options = options; }
    async connect() { return globalThis.__queryApiTestState.connect(); }
  } };`);
const apiUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const api = await import(apiUrl);

function setup({ query, lock = true } = {}) {
  const calls = [];
  globalThis.__queryApiTestState = {
    async connect() {
      return {
        async query(input, values) {
          const text = typeof input === "string" ? input : input.text;
          calls.push({ text, values, options: typeof input === "object" ? input : null });
          if (text.includes("pg_try_advisory_xact_lock")) return { rows: [{ acquired: lock }] };
          if (query && text.startsWith("SELECT * FROM (")) return query(input);
          if (text.includes("information_schema.columns")) return { rows: [] };
          return { rows: [], fields: [] };
        },
        release() {},
      };
    },
  };
  return calls;
}

function request(body, headers = {}) {
  return new Request("https://example.test/api/query", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const context = (req, configured = true) => ({
  request: req,
  env: configured ? { LEARNING_DB: { connectionString: "postgres://test.invalid/db" } } : {},
});


test("requires the server-side database binding", async () => {
  const response = await api.onRequestPost(context(request({ sql: "SELECT 1" }), false));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "database_unavailable");
});

test("rejects writes and multiple statements before connecting", async () => {
  const calls = setup();
  const write = await api.onRequestPost(context(request({ sql: "DELETE FROM games" })));
  const multi = await api.onRequestPost(context(request({ sql: "SELECT 1; SELECT 2" })));
  const lockFunction = await api.onRequestPost(context(request({ sql: "SELECT pg_advisory_xact_lock(1)" })));
  assert.equal(write.status, 400);
  assert.equal((await write.json()).error.code, "read_only_only");
  assert.equal(multi.status, 400);
  assert.equal((await multi.json()).error.code, "multiple_statements");
  assert.equal(lockFunction.status, 400);
  assert.equal((await lockFunction.json()).error.code, "read_only_only");
  assert.equal(calls.length, 0);
});

test("runs answer and judge in one read-only repeatable-read snapshot with bounded rows", async () => {
  const calls = setup({ query: () => ({ fields: [{ name: "answer" }], rows: [[7]] }) });
  const response = await api.onRequestPost(context(request({ sqls: ["SELECT 7 AS answer", "SELECT 7 AS answer"] })));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.results.length, 2);
  assert.deepEqual(payload.results[0], { columns: ["answer"], rows: [[7]] });
  assert.ok(calls.some((call) => call.text === "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"));
  assert.ok(calls.some((call) => call.text.includes("LIMIT 501") && call.options.rowMode === "array"));
  assert.equal(calls.filter((call) => call.text.startsWith("SELECT * FROM (")).length, 2);
  assert.ok(calls.some((call) => call.text === "COMMIT"));
});

test("rejects results above the row or column cap without returning partial data", async () => {
  for (const oversized of [
    { fields: [{ name: "value" }], rows: Array.from({ length: 501 }, (_, index) => [index]) },
    { fields: Array.from({ length: 101 }, (_, index) => ({ name: `column_${index}` })), rows: [[...Array(101).keys()]] },
  ]) {
    const calls = setup({ query: () => oversized });
    const response = await api.onRequestPost(context(request({ sql: "SELECT 1" })));
    assert.equal(response.status, 413);
    assert.equal((await response.json()).error.code, "result_too_large");
    assert.ok(calls.some((call) => call.text === "ROLLBACK"));
    assert.equal(calls.some((call) => call.text === "COMMIT"), false);
  }
});

test("maps PostgreSQL statement timeout without exposing driver details", async () => {
  const calls = setup({ query: () => {
    const error = new Error("internal statement timeout detail");
    error.code = "57014";
    throw error;
  } });
  const response = await api.onRequestPost(context(request({ sql: "SELECT pg_sleep(10)" })));
  assert.equal(response.status, 408);
  const body = await response.text();
  assert.match(body, /timeout/);
  assert.doesNotMatch(body, /internal statement timeout detail/);
  assert.ok(calls.some((call) => call.text === "ROLLBACK"));
});

test("logs only a validated SQLSTATE for unexpected database errors", async () => {
  const calls = setup({ query: () => {
    const error = new Error("secret host, SQL, and password detail");
    error.code = "42501";
    throw error;
  } });
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = await api.onRequestPost(context(request({ sql: "SELECT 1" })));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, "query_failed");
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(logged, [["[query-api] database operation failed", { sqlstate: "42501" }]]);
  assert.equal(JSON.stringify(logged).includes("secret"), false);
  assert.ok(calls.some((call) => call.text === "ROLLBACK"));
});

test("does not log arbitrary driver codes or error details", async () => {
  setup({ query: () => {
    const error = new Error("driver detail includes a hostname");
    error.code = "custom-secret-host";
    throw error;
  } });
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = await api.onRequestPost(context(request({ sql: "SELECT 1" })));
    assert.equal(response.status, 400);
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(logged, [["[query-api] database operation failed", { sqlstate: "unknown" }]]);
  assert.equal(JSON.stringify(logged).includes("custom-secret-host"), false);
  assert.equal(JSON.stringify(logged).includes("hostname"), false);
});

test("rejects a request when all global PostgreSQL concurrency slots are occupied", async () => {
  const calls = setup({ lock: false });
  const response = await api.onRequestPost(context(request({ sql: "SELECT 1" })));
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "busy");
  assert.ok(calls.some((call) => call.text === "ROLLBACK"));
  assert.equal(calls.filter((call) => call.text.includes("pg_try_advisory_xact_lock")).length, 4);
});

test("maps network failures without exposing driver details", async () => {
  setup();
  globalThis.__queryApiTestState.connect = async () => { const error = new Error("secret host detail"); error.code = "ECONNREFUSED"; throw error; };
  const response = await api.onRequestPost(context(request({ sql: "SELECT 1" })));
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.match(body, /database_unavailable/);
  assert.doesNotMatch(body, /secret host detail/);
});

test("keeps same-named tables from different schemas distinct in completion metadata", async () => {
  setup();
  let metadataQuery;
  globalThis.__queryApiTestState.connect = async () => ({
    async query(input) {
      const text = typeof input === "string" ? input : input.text;
      if (text.includes("pg_try_advisory_xact_lock")) return { rows: [{ acquired: true }] };
      if (text.includes("information_schema.columns")) {
        metadataQuery = text;
        return { rows: [
          { table_schema: "public", table_name: "games", table_type: "BASE TABLE", column_name: "id" },
          { table_schema: "archive", table_name: "games", table_type: "BASE TABLE", column_name: "legacy_id" },
        ] };
      }
      return { rows: [] };
    },
    release() {},
  });
  const response = await api.onRequestGet({ env: { LEARNING_DB: { connectionString: "postgres://test.invalid/db" } } });
  assert.equal(response.status, 200);
  assert.match(metadataQuery, /JOIN information_schema\.tables AS tables/);
  assert.match(metadataQuery, /tables\.table_type/);
  const schema = await response.json();
  assert.deepEqual(schema.tables.map((table) => table.name).sort(), ["archive.games", "public.games"]);
  assert.deepEqual(schema.columnsByTable["public.games"], ["id"]);
  assert.deepEqual(schema.columnsByTable["archive.games"], ["legacy_id"]);
});
