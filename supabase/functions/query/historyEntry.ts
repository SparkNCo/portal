// What's kept of an answered question (portal.query_history), and what a rerun
// makes of it. Only plain imports, so the unit tests can load it.
import { trimSql } from "./checkSql.ts";

export type StoredQuery = {
  dataSourceId: string;
  dataSourceName: string;
  explanation: string;
  sql: string;
  status: "ok" | "failed" | "unanswerable";
  rowCount: number | null;
  // Its SQL was changed by a person.
  edited: boolean;
};

type Answer = {
  dataSourceId: string;
  dataSourceName: string;
  explanation?: string;
  sql?: string;
  rows?: unknown[][];
  error?: string;
  unanswerable?: boolean;
};

export const MAX_SQL_LENGTH = 20_000;

function statusOf(answer: Answer): StoredQuery["status"] {
  if (answer.unanswerable) {
    return "unanswerable";
  }
  return answer.error ? "failed" : "ok";
}

// Never the rows, only how many: they're the client's data. The error isn't
// kept either (a database's message can quote a value).
export function toStoredQueries(answers: Answer[], editedIds: string[] = []): StoredQuery[] {
  return answers.map((a) => ({
    dataSourceId: a.dataSourceId,
    dataSourceName: a.dataSourceName,
    explanation: a.explanation ?? "",
    sql: a.sql ?? "",
    status: statusOf(a),
    rowCount: a.error ? null : (a.rows?.length ?? 0),
    edited: editedIds.includes(a.dataSourceId),
  }));
}

// The stored queries with the edited SQL in place, and which ones changed.
// SQL for a connection that wasn't asked is refused, not ignored.
export function applyEdits(
  queries: StoredQuery[],
  edits: unknown,
): { queries: StoredQuery[]; changedIds: string[] } | { error: string } {
  if (edits === undefined || edits === null) {
    return { queries, changedIds: [] };
  }
  if (typeof edits !== "object" || Array.isArray(edits)) {
    return { error: "Invalid SQL" };
  }
  const newSql = new Map<string, string>();
  for (const [id, sql] of Object.entries(edits as Record<string, unknown>)) {
    const original = queries.find((q) => q.dataSourceId === id);
    if (!original) {
      return { error: "That connection isn't part of this query" };
    }
    if (typeof sql !== "string" || !sql.trim()) {
      return { error: "Write the SQL to run" };
    }
    if (sql.length > MAX_SQL_LENGTH) {
      return { error: `Keep the SQL under ${MAX_SQL_LENGTH} characters` };
    }
    if (trimSql(sql) !== trimSql(original.sql)) {
      newSql.set(id, trimSql(sql));
    }
  }
  return {
    queries: queries.map((q) => {
      const sql = newSql.get(q.dataSourceId);
      // The explanation and "can't be answered" were about the old SQL.
      return sql === undefined ? q : { ...q, sql, explanation: "", status: "ok" as const, edited: true };
    }),
    changedIds: [...newSql.keys()],
  };
}
