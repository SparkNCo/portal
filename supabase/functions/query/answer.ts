// @ts-nocheck
// One connection's answer: the AI's SQL (or one already written), run
// read-only against the client's database.
import { supabase } from "../client.ts";
import { AiBusyError } from "../lib/aiClient.ts";
import { runWithConcurrency } from "../utils/concurrency.ts";
import { SCHEMAS_BUCKET } from "../data-sources/columns.ts";
import { findDataSource, storedPassword } from "../data-sources/manageDataSources.ts";
import { configFor, engineFor } from "../data-sources/engines.ts";
import { generateQuery } from "./prompt.ts";
import type { StoredQuery } from "./historyEntry.ts";

const CONCURRENCY = 3;

// get schema from storage
async function loadStructure(schemaPath: string) {
  const { data, error } = await supabase.storage.from(SCHEMAS_BUCKET).download(schemaPath);
  if (error || !data) {
    throw new Error("Couldn't load the database's structure. Try Refresh structure.");
  }
  return JSON.parse(await data.text());
}

// The AI writes the SQL. Timed (also when it fails) so the logs show where a
// slow answer's time goes.
async function writeSql(structure: any, question: string, dataSource: any, columns: string[]) {
  const start = Date.now();
  try {
    const generated = await generateQuery(structure, question, dataSource.type, columns);
    console.log("[query] AI wrote the SQL", { id: dataSource.id, ms: Date.now() - start, tables: structure.tables?.length });
    return generated;
  } catch (err) {
    console.error("[query] AI call failed", { id: dataSource.id, ms: Date.now() - start, error: err?.message });
    throw err;
  }
}

async function loadDataSource(dataSourceId: string) {
  try {
    return await findDataSource(dataSourceId);
  } catch (err) {
    console.error("[query] loading the connection failed", { id: dataSourceId, error: err?.message });
    return null;
  }
}

// Checks the query (SQL, or a Firestore query: each engine its own) and runs
// it. Never throws: what goes wrong is the answer's `error`.
async function runSql(dataSource: any, sql: string, answer: any) {
  const engine = engineFor(dataSource.type);
  const checked = engine.check(sql);
  if ("error" in checked) {
    return { ...answer, sql, error: checked.error };
  }

  try {
    const config = configFor(dataSource, await storedPassword(dataSource.id));
    try {
      const sqlStart = Date.now();
      const result = await engine.run(config, checked.sql);
      console.log("[query] SQL ran", { id: dataSource.id, ms: Date.now() - sqlStart });
      return { ...answer, sql: checked.sql, ...result };
    } catch (err) {
      console.error("[query] running the SQL failed", { id: dataSource.id, code: err?.code, error: err?.message });
      return { ...answer, sql: checked.sql, error: engine.describeQueryError(err, config) };
    }
  } catch (err) {
    return { ...answer, sql: checked.sql, error: err?.message ?? "Couldn't connect to the database." };
  }
}

// A question asked of one connection. Never throws, so one bad database
// doesn't sink the others.
export async function answerFrom(dataSourceId: string, question: string, columns: string[]) {
  const dataSource = await loadDataSource(dataSourceId);
  if (!dataSource) {
    return { dataSourceId, dataSourceName: "", explanation: "", sql: "", error: "Connection not found" };
  }

  const base = { dataSourceId, dataSourceName: dataSource.name, explanation: "", sql: "" };
  if (!dataSource.schema_path) {
    return { ...base, error: "This connection's structure hasn't been read yet. Use Refresh structure first." };
  }

  let generated;
  try {
    generated = await writeSql(await loadStructure(dataSource.schema_path), question, dataSource, columns);
  } catch (err) {
    if (err instanceof AiBusyError) {
      return { ...base, error: err.message, aiBusy: true };
    }
    return { ...base, error: err?.message ?? "Couldn't write the SQL." };
  }

  const answer = { ...base, explanation: generated.explanation, sql: generated.sql };
  // Not an error: this database just doesn't hold what was asked.
  if (!generated.answerable) {
    return { ...answer, unanswerable: true, error: generated.explanation };
  }
  return await runSql(dataSource, generated.sql, answer);
}

// SQL already written, run again (as stored or edited): no AI involved.
export async function rerunOn(query: StoredQuery, customerId: string) {
  const base = {
    dataSourceId: query.dataSourceId,
    dataSourceName: query.dataSourceName,
    explanation: query.explanation,
    sql: query.sql,
  };
  if (query.status === "unanswerable") {
    return { ...base, unanswerable: true, error: query.explanation };
  }
  if (!query.sql) {
    return { ...base, error: "No SQL was written for this connection. Ask the question again." };
  }
  const dataSource = await loadDataSource(query.dataSourceId);
  if (!dataSource || dataSource.customer_id !== customerId) {
    return { ...base, error: "This connection was removed." };
  }
  return await runSql(dataSource, query.sql, { ...base, dataSourceName: dataSource.name });
}

// Kept in the order given, whatever order they finish in.
export async function answerAll<T>(items: T[], answer: (item: T) => Promise<any>) {
  const answers = new Array(items.length);
  await runWithConcurrency(
    items.map((item, index) => ({ item, index })),
    CONCURRENCY,
    async ({ item, index }) => {
      answers[index] = await answer(item);
    },
  );
  return answers;
}
