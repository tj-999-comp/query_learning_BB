import { resultsMatch } from "./postgres_result_comparison.mjs";

export async function validateOneProblem(client, problem, sequence) {
  const savepoint = `problem_${sequence}`;
  try {
    await client.query(`SAVEPOINT ${savepoint}`);
    const answer = await client.query({ text: problem.answerSql, rowMode: "array" });
    const judge = await client.query({ text: problem.judgeSql, rowMode: "array" });
    const matched = resultsMatch(answer, judge, problem.resultSpec);
    await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    return { id: problem.id, status: matched ? "pass" : "answer_judge_mismatch" };
  } catch (error) {
    try { await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`); } catch { /* transaction may be unavailable */ }
    try { await client.query(`RELEASE SAVEPOINT ${savepoint}`); } catch { /* transaction may be unavailable */ }
    return { id: problem.id, status: "sql_error", sqlstate: error.code || "unknown" };
  }
}
