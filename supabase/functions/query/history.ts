// @ts-nocheck
// Past questions and their SQL (portal.query_history). Everyone sees their
// own; admins, all of the client's.
import { supabase } from "../client.ts";
import type { StoredQuery } from "./historyEntry.ts";

const PAGE_SIZE = 20;
const table = () => supabase.schema("portal").from("query_history");

type Entry = {
  customer_id: string;
  user_id: string;
  question: string;
  queries: StoredQuery[];
  plan: unknown;
  edited_from?: string | null;
};

// Best-effort: an answer is never lost because it couldn't be stored.
export async function saveEntry(entry: Entry): Promise<string | null> {
  const { data, error } = await table().insert(entry).select("id").single();
  if (error) {
    console.error("[query] storing the query failed (non-fatal)", error.message);
    return null;
  }
  return data.id;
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

// Newest first. `before`: the created_at of the last one already shown.
export async function listEntries(customerId: string, caller, before: string | null) {
  let query = table()
    .select("id, question, queries, edited_from, created_at, last_run_at, user:users(email, userName)")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (caller.role !== "admin") query = query.eq("user_id", caller.id);
  if (before) query = query.lt("created_at", before);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return { items: (data ?? []).slice(0, PAGE_SIZE), hasMore: (data ?? []).length > PAGE_SIZE };
}
