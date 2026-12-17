// @ts-nocheck
// Turns a plain-text question into SQL (SPA-492). The AI only ever sees the
// database's structure (tables, columns, keys, enum values) — never its data.
import { requestJson } from "../lib/aiClient.ts";
import { buildColumnsPrompt, buildPrompt, cleanPlan, describeStructure, type ResultPlan, type Structure } from "./describeStructure.ts";
import { buildFirestorePrompt, describeFirestoreStructure } from "./firestorePrompt.ts";
import { relevantStructure } from "./relevantStructure.ts";

export type GeneratedQuery = {
  answerable: boolean;
  sql: string;
  explanation: string;
};

export async function generateQuery(
  structure: Structure,
  question: string,
  engine = "postgres",
  // Result column names every connection should use (see planResult).
  columns?: string[],
): Promise<GeneratedQuery> {
  const today = new Date().toISOString().slice(0, 10);
  const firestore = engine === "firestore";
  // On a large database, only the part related to the question.
  const relevant = relevantStructure(structure, question, firestore ? describeFirestoreStructure : describeStructure);
  // Firestore gets a JSON query, not SQL (firestorePrompt.ts).
  const prompt = firestore
    ? buildFirestorePrompt(relevant.structure, question, today, columns, relevant.omitted)
    : buildPrompt(relevant.structure, question, today, engine, columns, relevant.omitted);
  const generated = await requestJson<GeneratedQuery>(prompt, {
    name: "sql_query",
    schema: {
      type: "object",
      properties: {
        answerable: { type: "boolean" },
        sql: { type: "string" },
        explanation: { type: "string" },
      },
      required: ["answerable", "sql", "explanation"],
      additionalProperties: false,
    },
  });
  // Answered as plain JSON (when the tool call failed), a Firestore query can
  // come back as an object instead of text: the check reads it as text.
  if (generated?.sql && typeof generated.sql === "object") {
    generated.sql = JSON.stringify(generated.sql);
  }
  return generated;
}

// When one question goes to several connections, decides the answer's
// columns once — from the question alone (no structure, no data) — so each
// connection's query names them the same way and the rows line up in one
// table. Also how that table is sorted and how many rows it keeps ("top 10"
// across every connection, not 10 from each). Empty columns when it can't
// (the queries then name columns freely).
export async function planResult(question: string): Promise<ResultPlan> {
  const planned = await requestJson<unknown>(buildColumnsPrompt(question), {
    name: "result_plan",
    schema: {
      type: "object",
      properties: {
        columns: { type: "array", items: { type: "string" } },
        orderBy: { type: ["string", "null"] },
        descending: { type: "boolean" },
        limit: { type: ["integer", "null"] },
      },
      required: ["columns", "orderBy", "descending", "limit"],
      additionalProperties: false,
    },
  });
  return cleanPlan(planned);
}
