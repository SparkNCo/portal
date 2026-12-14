// @ts-nocheck
// One adapter per database engine Query can connect to (`data_sources.type`).
// Everything engine-specific goes through here: testing a connection,
// reading the structure, running a generated query and explaining failures.
import { type ConnectionConfig, type DatabaseEngine, testConnection, withConnection } from "./postgresClient.ts";
import {
  describeConnectionError,
  describeMysqlError,
  describeMysqlQueryError,
  describeSqlServerError,
} from "./connectionErrors.ts";
import { readStructure } from "./introspect.ts";
import { readMysqlStructure, runMysqlQuery, testMysqlConnection } from "./mysql.ts";
import {
  describeSqlServerQueryError,
  readSqlServerStructure,
  runSqlServerQuery,
  testSqlServerConnection,
} from "./sqlserver.ts";
import {
  describeFirestoreError,
  describeFirestoreQueryError,
  readFirestoreStructure,
  runFirestoreQuery,
  testFirestoreConnection,
} from "./firestore.ts";
import { formatFirestoreQuery, parseFirestoreQuery } from "./firestoreQuery.ts";
import { describeQueryError, runQuery } from "../query/runQuery.ts";
import { checkSql } from "../query/checkSql.ts";

export type QueryResult = { columns: string[]; rows: unknown[][]; truncated: boolean };

export type Engine = {
  /** Null if the database answers; otherwise why it didn't. */
  test(config: ConnectionConfig): Promise<string | null>;
  readStructure(config: ConnectionConfig, dataSourceId: string): Promise<any>;
  /** The query as it will run (and be stored), or why it won't be sent. */
  check(query: string): { sql: string } | { error: string };
  /** Runs a checked query read-only, with the timeout and row cap. */
  run(config: ConnectionConfig, sql: string): Promise<QueryResult>;
  describeConnectionError(err: unknown, config: ConnectionConfig, fallbackPrefix?: string): string;
  describeQueryError(err: unknown, config: ConnectionConfig): string;
};

// The SQL Server driver needs Deno 2.7+: older runtimes' TLS can't carry its
// handshake (ECONNRESET), and Supabase's edge runtime is on Deno 2.1.4 as of
// October 2026. Until it's upgraded, SQL Server is refused with this reason
// instead of failing obscurely; once it is, it works with no code change.
// Locally Deno.version.deno is "2.1.4"; on Supabase it's like
// "supabase-edge-runtime-1.x (compatible with Deno v2.1.4)". The version is
// always the last word, so read that instead of regex-scanning the string.
function denoVersion(): [number, number] {
  const lastWord = String(Deno.version?.deno ?? "").trim().split(" ").pop() ?? "";
  const [major, minor] = lastWord.replace(/^v/, "").replace(/\)$/, "").split(".").map(Number);
  if (Number.isInteger(major) && Number.isInteger(minor)) {
    return [major, minor];
  }
  return [0, 0];
}

export function sqlServerUnavailable(): string | null {
  const [major, minor] = denoVersion();
  if (major > 2 || (major === 2 && minor >= 7)) return null;
  return "SQL Server connections aren't available yet: the portal's server runtime can't open them. PostgreSQL works.";
}

// Refuses every operation with the reason while the engine can't run here.
function guarded(engine: Engine, unavailable: () => string | null): Engine {
  const fail = () => {
    throw new Error(unavailable()!);
  };
  return {
    ...engine,
    test: async (config) => unavailable() ?? engine.test(config),
    readStructure: (config, id) => (unavailable() ? fail() : engine.readStructure(config, id)),
    run: (config, sql) => (unavailable() ? fail() : engine.run(config, sql)),
    describeConnectionError: (err, config, prefix) =>
      unavailable() ?? engine.describeConnectionError(err, config, prefix),
    describeQueryError: (err, config) => unavailable() ?? engine.describeQueryError(err, config),
  };
}

// A Firestore query (JSON, see firestoreQuery.ts) in place of SQL.
function checkFirestore(query: string): { sql: string } | { error: string } {
  const parsed = parseFirestoreQuery(query);
  return "error" in parsed ? parsed : { sql: formatFirestoreQuery(parsed.query) };
}

const ENGINES: Record<DatabaseEngine, Engine> = {
  postgres: {
    test: testConnection,
    readStructure: (config, id) => withConnection(config, (sql) => readStructure(sql, id, config.database)),
    check: checkSql,
    run: runQuery,
    describeConnectionError,
    describeQueryError,
  },
  sqlserver: guarded(
    {
      test: testSqlServerConnection,
      readStructure: readSqlServerStructure,
      check: checkSql,
      run: runSqlServerQuery,
      describeConnectionError: describeSqlServerError,
      describeQueryError: describeSqlServerQueryError,
    },
    sqlServerUnavailable,
  ),
  mysql: {
    test: testMysqlConnection,
    readStructure: readMysqlStructure,
    check: checkSql,
    run: runMysqlQuery,
    describeConnectionError: describeMysqlError,
    describeQueryError: describeMysqlQueryError,
  },
  firestore: {
    test: testFirestoreConnection,
    readStructure: readFirestoreStructure,
    check: checkFirestore,
    run: runFirestoreQuery,
    describeConnectionError: describeFirestoreError,
    describeQueryError: describeFirestoreQueryError,
  },
};

export function engineFor(type: DatabaseEngine | string | null | undefined): Engine {
  return ENGINES[(type ?? "postgres") as DatabaseEngine] ?? ENGINES.postgres;
}

// A saved connection (a portal.data_sources row) plus its password, as the
// config the engines take.
export function configFor(dataSource: any, password: string): ConnectionConfig {
  return {
    type: dataSource.type ?? "postgres",
    host: dataSource.host,
    port: dataSource.port,
    database: dataSource.database_name,
    username: dataSource.username,
    password,
    ssl: dataSource.ssl,
    ca: dataSource.ssl_ca ?? null,
  };
}
