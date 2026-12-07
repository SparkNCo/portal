// @ts-nocheck
// Query (SPA-492): a plain-text question about a client's databases.
//   POST /query { dataSourceIds, question }
//   GET  /query?slug=[&before=]        — past questions and their SQL
//   POST /query/run { id, sql? }       — one of them again, without the AI;
//                                        `sql`: { dataSourceId: edited SQL }
// The question is asked of every listed connection at once. For each, the AI
// writes SQL from that connection's stored structure (never its data), and
// it runs read-only against the client's database. Responds with one answer
// per connection, plus `combined`: all their rows in one table. With several
// connections the result columns are planned first, so they line up.
// For everyone who can open the client's pages, checked from the session token.
import { serveWithCors } from "../utils/serve.ts";
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { aiEnabled } from "../lib/aiClient.ts";
import { canQueryCustomer, findCustomerId } from "../data-sources/clientAccess.ts";
import { planResult } from "./prompt.ts";
import type { ResultPlan } from "./describeStructure.ts";
import { combineAnswers } from "./combineAnswers.ts";
import { answerAll, answerFrom, rerunOn } from "./answer.ts";
import { applyEdits, toStoredQueries } from "./historyEntry.ts";
import { findEntry, listEntries, saveEntry, updateAfterRun } from "./history.ts";

const MAX_QUESTION_LENGTH = 2000;
// One AI call per connection — enough for a client's databases without
// flooding the AI provider from a single question.
const MAX_CONNECTIONS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same answer for what doesn't exist and what isn't theirs: nothing about
// other clients leaks through here.
const noAccess = () => Response.json({ error: "You don't have access to this project's databases" }, { status: 403 });
const badRequest = (error: string) => Response.json({ error }, { status: 400 });

// Several connections: the result columns are decided once, so every query
// names them the same way, along with how the combined rows are sorted and
// cut (planResult). Best-effort — if that call fails, each connection names
// its columns freely and the merge still works, just with more columns.
const NO_PLAN: ResultPlan = { columns: [], orderBy: null, descending: false, limit: null };

async function sharedPlan(question: string): Promise<ResultPlan> {
  const start = Date.now();
  try {
    const plan = await planResult(question);
    console.log("[query] planned the result", { ms: Date.now() - start, plan });
    return plan;
  } catch (err) {
    console.error("[query] planning the result failed (non-fatal)", { ms: Date.now() - start, error: err?.message });
    return NO_PLAN;
  }
}

function parseIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const ids = [...new Set(value.filter((v) => typeof v === "string" && UUID_RE.test(v)))];
  return ids.length > 0 ? ids : null;
}

// The one client all these connections belong to, or null.
async function customerOf(ids: string[]): Promise<string | null> {
  const { data, error } = await supabase.schema("portal").from("data_sources").select("id, customer_id").in("id", ids);
  if (error) throw new Error(error.message);
  const customers = new Set((data ?? []).map((d) => d.customer_id));
  return data?.length === ids.length && customers.size === 1 ? data[0].customer_id : null;
}

async function ask(req: Request, caller): Promise<Response> {
  const body = await req.json().catch(() => null);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) return badRequest("Ask a question");
  if (question.length > MAX_QUESTION_LENGTH) {
    return badRequest(`Keep the question under ${MAX_QUESTION_LENGTH} characters`);
  }
  const ids = parseIds(body?.dataSourceIds);
  if (!ids) return badRequest("Pick at least one connection");
  if (ids.length > MAX_CONNECTIONS) return badRequest(`Ask at most ${MAX_CONNECTIONS} connections at once`);

  const customerId = await customerOf(ids);
  if (!customerId || !(await canQueryCustomer(caller, customerId))) return noAccess();

  if (!aiEnabled()) {
    return Response.json({ error: "AI isn't configured for the portal (no AI_API_KEY)." }, { status: 503 });
  }

  const plan = ids.length > 1 ? await sharedPlan(question) : NO_PLAN;
  const answers = await answerAll(ids, (id) => answerFrom(id, question, plan.columns));

  // The AI provider was busy for every connection: one readable 503, and
  // nothing worth storing.
  if (answers.every((a) => a.aiBusy)) {
    return Response.json({ error: answers[0].error }, { status: 503 });
  }

  const id = await saveEntry({
    customer_id: customerId,
    user_id: caller.id,
    question,
    queries: toStoredQueries(answers),
    plan,
  });
  return Response.json({ id, question, answers, combined: combineAnswers(answers, plan) });
}

async function rerun(req: Request, caller): Promise<Response> {
  const body = await req.json().catch(() => null);
  if (typeof body?.id !== "string" || !UUID_RE.test(body.id)) return badRequest("Missing query");

  // Anyone on the client's pages runs any of its past queries.
  const entry = await findEntry(body.id);
  if (!entry || !(await canQueryCustomer(caller, entry.customer_id))) {
    return noAccess();
  }

  const edited = applyEdits(entry.queries ?? [], body.sql);
  if ("error" in edited) return badRequest(edited.error);

  const plan = entry.plan ?? NO_PLAN;
  const answers = await answerAll(edited.queries, (query) => rerunOn(query, entry.customer_id));

  const editedIds = edited.queries.filter((q) => q.edited).map((q) => q.dataSourceId);
  const queries = toStoredQueries(answers, editedIds);
  let id = entry.id;
  const changed = edited.changedIds.length > 0;
  if (changed || entry.user_id !== caller.id) {
    // A new entry, the caller's: the original stays as it was, to be run again
    // too (an edit, or someone else's query). One that didn't run isn't kept.
    // Someone else's query run again by the caller reuses the caller's own
    // entry for that question, if they have one (saveEntry).
    const ran = answers.some((a) => !a.error && (!changed || edited.changedIds.includes(a.dataSourceId)));
    if (ran) {
      id = await saveEntry({
        customer_id: entry.customer_id,
        user_id: caller.id,
        question: entry.question,
        queries,
        plan: entry.plan,
        edited_from: changed ? entry.id : null,
      });
    }
  } else {
    await updateAfterRun(entry.id, queries);
  }
  return Response.json({ id, question: entry.question, answers, combined: combineAnswers(answers, plan) });
}

async function history(url: URL, caller): Promise<Response> {
  const slug = url.searchParams.get("slug")?.trim();
  if (!slug) return badRequest("Missing client");
  const before = url.searchParams.get("before");
  if (before && Number.isNaN(Date.parse(before))) return badRequest("Invalid date");

  const customerId = await findCustomerId(slug);
  if (!customerId || !(await canQueryCustomer(caller, customerId))) return noAccess();
  return Response.json(await listEntries(customerId, before));
}

serveWithCors("query API Error", async (req) => {
  const caller = await resolveCaller(req, "portal");
  if (!caller) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  // The first segment after /query: none, or "run".
  const action = (url.pathname.split("/query")[1] ?? "").split("/").find(Boolean);
  if (!action && req.method === "GET") return await history(url, caller);
  if (!action && req.method === "POST") return await ask(req, caller);
  if (action === "run" && req.method === "POST") return await rerun(req, caller);
  return Response.json({ error: "Not found" }, { status: 404 });
});
