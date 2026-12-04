import { supabase } from "@/lib/supabase-client";
import { API_JSON_HEADERS } from "@/lib/api-headers";

// The `query` edge function (SPA-492): a plain-text question asked of every
// listed connection of a client at once, and the past ones, to run again. For
// everyone who can open the client's pages, checked from the session token.

export type QueryResultTable = {
  columns: string[];
  rows: unknown[][];
  truncated?: boolean;
};

// One connection's answer (supabase/functions/query/combineAnswers.ts).
export type ConnectionAnswer = {
  dataSourceId: string;
  dataSourceName: string;
  explanation: string;
  sql: string;
  columns?: string[];
  rows?: unknown[][];
  truncated?: boolean;
  error?: string;
  // This database doesn't hold what was asked — not a failure.
  unanswerable?: boolean;
};

export type QueryAnswer = {
  // The stored query, to run it again; null when it couldn't be stored.
  id: string | null;
  question: string;
  answers: ConnectionAnswer[];
  // Set when 2+ connections answered: all their rows in one table, with a
  // leading "Connection" column and every column any of them returned.
  combined: QueryResultTable | null;
};

// A past question (supabase/functions/query/historyEntry.ts): its SQL per
// connection, never its rows.
export type StoredQuery = {
  dataSourceId: string;
  dataSourceName: string;
  explanation: string;
  sql: string;
  status: "ok" | "failed" | "unanswerable";
  rowCount: number | null;
  edited: boolean;
};

export type QueryHistoryEntry = {
  id: string;
  question: string;
  queries: StoredQuery[];
  edited_from: string | null;
  created_at: string;
  last_run_at: string;
  user: { email: string | null; userName: string | null } | null;
};

export type QueryHistoryPage = { items: QueryHistoryEntry[]; hasMore: boolean };

// Edited SQL by connection id.
export type SqlEdits = Record<string, string>;

async function request<T>(path: string, init: RequestInit, failure: string): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/query${path}`, {
    ...init,
    headers: { ...API_JSON_HEADERS, Authorization: `Bearer ${session?.access_token ?? ""}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? failure);
  }
  return res.json();
}

export function askQuestion(dataSourceIds: string[], question: string): Promise<QueryAnswer> {
  return request(
    "",
    { method: "POST", body: JSON.stringify({ dataSourceIds, question }) },
    "Couldn't answer the question",
  );
}

// A past query again, without the AI. With edited SQL it's stored as a new one.
export function rerunQuery(id: string, sql?: SqlEdits): Promise<QueryAnswer> {
  return request("/run", { method: "POST", body: JSON.stringify({ id, sql }) }, "Couldn't run the query");
}

export function fetchQueryHistory(slug: string, before?: string): Promise<QueryHistoryPage> {
  const params = new URLSearchParams({ slug, ...(before && { before }) });
  return request(`?${params.toString()}`, { method: "GET" }, "Couldn't load the past queries");
}
