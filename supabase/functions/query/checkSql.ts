// @ts-nocheck
// The guard in front of the client's database (SPA-492): only one SELECT
// (or WITH … SELECT) is ever sent, written by the AI or edited by a person.
// It's a first filter: what really limits a query is the READ ONLY
// transaction and what the connection's own database user may read. No
// imports, so the unit tests can load it.

// A SELECT can still reach beyond the tables with these: the server's files,
// other servers, other sessions.
const FORBIDDEN =
  /\b(?:outfile|dumpfile|load_file|pg_read_file|pg_read_binary_file|pg_ls_\w+|pg_stat_file|lo_import|lo_export|lo_get|dblink\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|openrowset|opendatasource|openquery)\b/i;

// The SQL without surrounding spaces and trailing semicolons.
export function trimSql(sql: string): string {
  let end = sql.length;
  while (end > 0 && /[;\s]/.test(sql[end - 1])) end--;
  return sql.slice(0, end).trim();
}

// The SQL without trailing semicolons, or why it can't be run.
export function checkSql(sql: string): { sql: string } | { error: string } {
  const trimmed = trimSql(sql);
  if (!trimmed) return { error: "There's no SQL to run." };
  if (trimmed.includes(";")) return { error: "The SQL has more than one statement, so it wasn't run." };
  if (!/^(select|with)\b/i.test(trimmed)) return { error: "The SQL isn't a SELECT query, so it wasn't run." };
  // MySQL runs what's inside these comments.
  if (/\/\*M?!/i.test(trimmed)) return { error: "The SQL has an executable comment (/*! … */), so it wasn't run." };
  const forbidden = FORBIDDEN.exec(trimmed);
  if (forbidden) return { error: `Query doesn't run ${forbidden[0]}, so the SQL wasn't run.` };
  return { sql: trimmed };
}
