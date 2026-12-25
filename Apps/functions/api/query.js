import pg from "pg";

const { Pool } = pg;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SQL_BYTES = 48 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 100;
const QUERY_TIMEOUT_MS = 3000;
const CONNECTION_TIMEOUT_MS = 2000;
const MAX_CONCURRENT_QUERIES = 4;
const ADVISORY_LOCK_NAMESPACE = 1366598471;
let activeQueries = 0;
let pool;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "private, no-store",
    },
  });
}

function failure(code, message, status) {
  return json({ error: { code, message } }, status);
}

function maskSql(sql) {
  let output = "";
  for (let index = 0; index < sql.length;) {
    const char = sql[index];
    const next = sql[index + 1];
    if (char === "-" && next === "-") {
      while (index < sql.length && sql[index] !== "\n") index += 1;
      output += " ";
    } else if (char === "/" && next === "*") {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql[index] === "/" && sql[index + 1] === "*") { depth += 1; index += 2; }
        else if (sql[index] === "*" && sql[index + 1] === "/") { depth -= 1; index += 2; }
        else index += 1;
      }
      if (depth !== 0) throw new Error("invalid_sql");
      output += " ";
    } else if (char === "'" || char === '"' || char === "`") {
      const delimiter = char;
      index += 1;
      let closed = false;
      while (index < sql.length) {
        if (sql[index] === delimiter && sql[index + 1] === delimiter) index += 2;
        else if (sql[index] === delimiter) { index += 1; closed = true; break; }
        else if (sql[index] === "\\" && delimiter === "'") index += 2;
        else index += 1;
      }
      if (!closed) throw new Error("invalid_sql");
      output += " ";
    } else if (char === "$" && /^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/.test(sql.slice(index))) {
      const match = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/)[0];
      const end = sql.indexOf(match, index + match.length);
      if (end < 0) throw new Error("invalid_sql");
      index = end + match.length;
      output += " ";
    } else {
      output += char;
      index += 1;
    }
  }
  return output;
}

function validateSql(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("invalid_sql");
  if (new TextEncoder().encode(input).byteLength > MAX_SQL_BYTES) throw new Error("sql_too_large");
  const masked = maskSql(input).trim();
  const withoutFinalTerminator = masked.replace(/;\s*$/, "").trim();
  if (!withoutFinalTerminator || withoutFinalTerminator.includes(";")) throw new Error("multiple_statements");
  if (!/^(SELECT|WITH)\b/i.test(withoutFinalTerminator)) throw new Error("read_only_only");
  if (/\b(INSERT|UPDATE|DELETE|MERGE|CALL|DO|COPY|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|SET|RESET|SHOW|VACUUM|ANALYZE|REFRESH|LOCK|INTO|NEXTVAL|SETVAL|PG_ADVISORY_[A-Z_]+)\b/i.test(withoutFinalTerminator)) {
    throw new Error("read_only_only");
  }
  return input.trim().replace(/;\s*$/, "");
}


async function acquireGlobalQuerySlot(client) {
  for (let slot = 0; slot < MAX_CONCURRENT_QUERIES; slot += 1) {
    const result = await client.query(
      "SELECT pg_try_advisory_xact_lock($1, $2) AS acquired",
      [ADVISORY_LOCK_NAMESPACE, slot],
    );
    if (result.rows[0]?.acquired === true) return true;
  }
  return false;
}

function getPool(context) {
  const connectionString = context.env.LEARNING_DB?.connectionString;
  if (!connectionString) return null;
  if (!pool || pool.options.connectionString !== connectionString) {
    pool?.end().catch(() => {});
    pool = new Pool({
      connectionString,
      max: 2,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      idleTimeoutMillis: 10_000,
    });
  }
  return pool;
}

function publicError(error) {
  if (error?.code === "57014") return failure("timeout", "SQLの実行時間が上限を超えました。", 408);
  if (typeof error?.code === "string" && (/^08/.test(error.code) || ["57P01", "57P02", "57P03", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"].includes(error.code))) {
    return failure("database_unavailable", "学習用データベースに接続できません。", 503);
  }
  const diagnosticCode = typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
    ? error.code
    : "unknown";
  console.error("[query-api] database operation failed", { sqlstate: diagnosticCode });
  return failure("query_failed", "SQLを実行できませんでした。入力内容を確認してください。", 400);
}

export async function onRequestPost(context) {
  const length = Number(context.request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) return failure("input_too_large", "SQLの入力サイズが上限を超えました。", 413);
  if (!(context.request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
    return failure("invalid_input", "JSON形式でSQLを送信してください。", 415);
  }
  let body;
  try {
    const bytes = await context.request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return failure("input_too_large", "SQLの入力サイズが上限を超えました。", 413);
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return failure("invalid_input", "リクエスト形式が正しくありません。", 400);
  }
  let sqls;
  try {
    const requestedSqls = Array.isArray(body?.sqls) ? body.sqls : [body?.sql];
    if (requestedSqls.length < 1 || requestedSqls.length > 2) throw new Error("invalid_sql");
    sqls = requestedSqls.map(validateSql);
  } catch (error) {
    const messages = {
      sql_too_large: ["input_too_large", "SQLの入力サイズが上限を超えました。", 413],
      multiple_statements: ["multiple_statements", "複数のSQLを一度に実行できません。", 400],
      read_only_only: ["read_only_only", "読み取り用のSELECT文のみ実行できます。", 400],
    };
    const [code, message, status] = messages[error.message] || ["invalid_sql", "SQLの形式を確認してください。", 400];
    return failure(code, message, status);
  }
  const db = getPool(context);
  if (!db) return failure("database_unavailable", "学習用データベースに接続できません。", 503);
  if (activeQueries >= MAX_CONCURRENT_QUERIES) return failure("busy", "実行要求が集中しています。少し待ってから再実行してください。", 429);

  activeQueries += 1;
  let client;
  try {
    client = await db.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SELECT set_config('statement_timeout', $1, true)", [`${QUERY_TIMEOUT_MS}ms`]);
    await client.query("SELECT set_config('lock_timeout', $1, true)", ["500ms"]);
    if (!(await acquireGlobalQuerySlot(client))) {
      await client.query("ROLLBACK");
      return failure("busy", "実行要求が集中しています。少し待ってから再実行してください。", 429);
    }
    const results = [];
    for (const sql of sqls) {
      const result = await client.query({
        text: `SELECT * FROM (${sql}) AS learning_result LIMIT ${MAX_ROWS + 1}`,
        query_timeout: QUERY_TIMEOUT_MS + 500,
        rowMode: "array",
      });
      if (result.fields.length > MAX_COLUMNS || result.rows.length > MAX_ROWS) {
        await client.query("ROLLBACK");
        return failure("result_too_large", "結果の行数または列数が上限を超えました。", 413);
      }
      results.push({
        columns: result.fields.map((field) => field.name),
        rows: result.rows,
      });
    }
    await client.query("COMMIT");
    return json({ results });
  } catch (error) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch { /* discard rollback details */ }
    }
    return publicError(error);
  } finally {
    client?.release();
    activeQueries -= 1;
  }
}

export async function onRequestGet(context) {
  const db = getPool(context);
  if (!db) return failure("database_unavailable", "学習用データベースに接続できません。", 503);
  if (activeQueries >= MAX_CONCURRENT_QUERIES) return failure("busy", "実行要求が集中しています。少し待ってから再実行してください。", 429);
  activeQueries += 1;
  let client;
  try {
    client = await db.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SELECT set_config('statement_timeout', $1, true)", [`${QUERY_TIMEOUT_MS}ms`]);
    if (!(await acquireGlobalQuerySlot(client))) {
      await client.query("ROLLBACK");
      return failure("busy", "実行要求が集中しています。少し待ってから再実行してください。", 429);
    }
    const result = await client.query(
      "SELECT columns.table_schema, columns.table_name, tables.table_type, columns.column_name "
        + "FROM information_schema.columns AS columns "
        + "JOIN information_schema.tables AS tables "
        + "ON tables.table_catalog = columns.table_catalog "
        + "AND tables.table_schema = columns.table_schema "
        + "AND tables.table_name = columns.table_name "
        + "WHERE columns.table_schema NOT IN ('pg_catalog', 'information_schema') "
        + "ORDER BY columns.table_schema, columns.table_name, columns.ordinal_position",
    );
    const schema = { tables: [], columnsByTable: {} };
    const groups = new Map();
    const counts = new Map();
    for (const row of result.rows) {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!groups.has(key)) groups.set(key, { ...row, columns: [] });
      groups.get(key).columns.push(row.column_name);
    }
    for (const table of groups.values()) counts.set(table.table_name, (counts.get(table.table_name) || 0) + 1);
    for (const [key, table] of groups) {
      const name = counts.get(table.table_name) > 1 ? key : table.table_name;
      schema.tables.push({ name, type: table.table_type === "VIEW" ? "view" : "table" });
      schema.columnsByTable[name] = table.columns;
    }
    await client.query("COMMIT");
    return json(schema);
  } catch (error) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch { /* discard rollback details */ }
    }
    return publicError(error);
  } finally {
    client?.release();
    activeQueries -= 1;
  }
}
