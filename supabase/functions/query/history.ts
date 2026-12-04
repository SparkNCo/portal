// @ts-nocheck
// Past questions and their SQL (portal.query_history). Everyone who can open
// the client's pages sees all of its, with who asked.
import { supabase } from "../client.ts";
import type { StoredQuery } from "./historyEntry.ts";

const PAGE_SIZE = 5;
const table = () => supabase.schema("portal").from("query_history");

type Entry = {
  customer_id: string;
  user_id: string;
  question: string;
  queries: StoredQuery[];
  plan: unknown;
  edited_from?: string | null;
};

// For ilike: the question matched as plain text, case aside.
const likeLiteral = (text: string) => text.replaceAll(/[\\%_]/g, (c) => `\\${c}`);

// The caller's own unedited entry for this same question, if there is one.
async function findSameQuestion(entry: Entry): Promise<string | null> {
  const { data, error } = await table()
    .select("id")
    .eq("customer_id", entry.customer_id)
    .eq("user_id", entry.user_id)
    .is("edited_from", null)
    .ilike("question", likeLiteral(entry.question))
    .order("last_run_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return data?.[0]?.id ?? null;
}

// Best-effort: an answer is never lost because it couldn't be stored.
// The same question asked again by the same person updates their entry
// (new SQL, run now) instead of listing it twice. Edited SQL is always a new
// entry, so the original stays as it was.
export async function saveEntry(entry: Entry): Promise<string | null> {
  try {
    const sameId = entry.edited_from ? null : await findSameQuestion(entry);
    if (sameId) {
      const { error } = await table()
        .update({ queries: entry.queries, plan: entry.plan, last_run_at: new Date().toISOString() })
        .eq("id", sameId);
      if (error) throw new Error(error.message);
      return sameId;
    }
    const { data, error } = await table().insert(entry).select("id").single();
    if (error) throw new Error(error.message);
    return data.id;
  } catch (err) {
    console.error("[query] storing the query failed (non-fatal)", err?.message);
    return null;
  }
}

export async function updateAfterRun(id: string, queries: StoredQuery[]) {
  const { error } = await table().update({ queries, last_run_at: new Date().toISOString() }).eq("id", id);
  if (error) console.error("[query] updating the stored query failed (non-fatal)", error.message);
}

export async function findEntry(id: string) {
  const { data, error } = await table()
    .select("id, customer_id, user_id, question, queries, plan")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// Last run first (asking again or rerunning moves one to the top).
// `before`: the last_run_at of the last one already shown.
export async function listEntries(customerId: string, before: string | null) {
  let query = table()
    .select("id, question, queries, edited_from, created_at, last_run_at, user:users(email, userName)")
    .eq("customer_id", customerId)
    .order("last_run_at", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (before) query = query.lt("last_run_at", before);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return { items: (data ?? []).slice(0, PAGE_SIZE), hasMore: (data ?? []).length > PAGE_SIZE };
}
