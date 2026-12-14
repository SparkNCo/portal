import { supabase } from "@/lib/supabase-client";
import { API_JSON_HEADERS } from "@/lib/api-headers";

// Calls to the `data-sources` edge function (Query, SPA-488). Everyone who can
// open the client's pages lists and adds connections; editing, deleting and
// refreshing one is for admins and whoever added it. The function checks that
// from the session token, so every call sends it.

const BASE_URL = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/data-sources`;

// The engines Query can connect to (`data_sources.type`).
export type DatabaseEngine = "postgres" | "sqlserver" | "mysql" | "firestore";

// `available: false` lists the engine but can't be picked. SQL Server is
// written but waits for Supabase's edge runtime to reach Deno 2.7 (see
// sqlServerUnavailable in supabase/functions/data-sources/engines.ts) —
// flip it once it does.
export const DATABASE_ENGINES: { value: DatabaseEngine; label: string; defaultPort: number; available: boolean }[] = [
  { value: "postgres", label: "PostgreSQL", defaultPort: 5432, available: true },
  { value: "mysql", label: "MySQL", defaultPort: 3306, available: true },
  { value: "sqlserver", label: "SQL Server", defaultPort: 1433, available: false },
  // Reached over HTTPS with a service account key: no host or port to type.
  { value: "firestore", label: "Firestore", defaultPort: 443, available: true },
];

export const engineLabel = (type: DatabaseEngine) =>
  DATABASE_ENGINES.find((e) => e.value === type)?.label ?? type;

// For Firestore, `password` is the service account key (JSON) and `database`
// the Firestore database id; host, port, username and SSL aren't used (the
// project and the account's email come from the key).
export type ConnectionDetails = {
  type: DatabaseEngine;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  // The server's CA certificate (PEM), for providers that sign with their
  // own (Aiven, AWS RDS, self-signed); "" for none. Only used with SSL.
  ssl_ca: string;
};

export type DataSource = {
  id: string;
  customer_id: string;
  name: string;
  type: DatabaseEngine;
  host: string;
  port: number;
  database_name: string;
  username: string;
  ssl: boolean;
  ssl_ca: string | null;
  schema_path: string | null;
  schema_refreshed_at: string | null;
  schema_error: string | null;
  // Who added it (null for older ones, or if that user was removed).
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Whether the caller may edit, delete and refresh it (admins, and whoever
  // added it). Only in the list.
  can_manage?: boolean;
};

// What asking a question needs to know of a connection.
export type QueryConnection = Pick<DataSource, "id" | "name" | "type"> & {
  // Its structure was read and the last read didn't fail: the AI writes from it.
  askable: boolean;
};

export const toQueryConnection = (d: DataSource): QueryConnection => ({
  id: d.id,
  name: d.name,
  type: d.type,
  askable: !!d.schema_path && !d.schema_error,
});

// A connection's structure as last read (supabase/functions/data-sources/introspect.ts).
export type DatabaseStructure = {
  dataSourceId: string;
  database: string;
  refreshedAt: string;
  tables: {
    schema: string;
    name: string;
    // Firestore: "collection", or "collection group" for a subcollection.
    kind: "table" | "view" | "materialized view" | "foreign table" | "collection" | "collection group";
    comment: string | null;
    // `values`: the only values a column allows (a SQL Server CHECK or a MySQL ENUM).
    columns: { name: string; type: string; nullable: boolean; comment: string | null; values?: string[] }[];
    primaryKey: string[];
    foreignKeys: { columns: string[]; references: { schema: string; table: string; columns: string[] } }[];
  }[];
  enums: { schema: string; name: string; values: string[] }[];
};

async function authHeaders() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return { ...API_JSON_HEADERS, Authorization: `Bearer ${session?.access_token ?? ""}` };
}

async function errorFrom(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null);
  return new Error(body?.error ?? fallback);
}

export async function listDataSources(slug: string): Promise<DataSource[]> {
  const res = await fetch(`${BASE_URL}?slug=${encodeURIComponent(slug)}`, { headers: await authHeaders() });
  if (!res.ok) throw await errorFrom(res, "Couldn't load the connections");
  return res.json();
}

// Null if the database answered; otherwise why it didn't. With `id`, tests
// that saved connection — an empty password then means its stored one.
// `slug`: the client a new connection is for.
export async function testDataSourceConnection(
  slug: string,
  details: ConnectionDetails,
  id?: string,
): Promise<string | null> {
  const res = await fetch(`${BASE_URL}/test`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify(id ? { ...details, id } : { ...details, slug }),
  });
  if (!res.ok) throw await errorFrom(res, "Couldn't test the connection");
  const body = (await res.json()) as { ok: boolean; error?: string };
  return body.ok ? null : (body.error ?? "Couldn't connect");
}

export async function createDataSource(
  slug: string,
  input: ConnectionDetails & { name: string },
): Promise<DataSource> {
  const res = await fetch(BASE_URL, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ ...input, slug }),
  });
  if (!res.ok) throw await errorFrom(res, "Couldn't save the connection");
  return res.json();
}

// An empty password keeps the current one.
export async function updateDataSource(
  id: string,
  input: ConnectionDetails & { name: string },
): Promise<DataSource> {
  const res = await fetch(`${BASE_URL}/${id}`, {
    method: "PATCH",
    headers: await authHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await errorFrom(res, "Couldn't save the changes");
  return res.json();
}

// Reads the connection's structure again. Resolves with the updated
// connection even when that fails — the reason is in `schema_error`.
export async function refreshDataSourceStructure(id: string): Promise<DataSource> {
  const res = await fetch(`${BASE_URL}/${id}/refresh-structure`, { method: "POST", headers: await authHeaders() });
  if (!res.ok) throw await errorFrom(res, "Couldn't read the structure");
  return res.json();
}

export async function fetchDataSourceStructure(id: string): Promise<DatabaseStructure> {
  const res = await fetch(`${BASE_URL}/${id}/structure`, { headers: await authHeaders() });
  if (!res.ok) throw await errorFrom(res, "Couldn't load its structure");
  return res.json();
}

export async function deleteDataSource(id: string): Promise<void> {
  const res = await fetch(`${BASE_URL}/${id}`, { method: "DELETE", headers: await authHeaders() });
  if (!res.ok) throw await errorFrom(res, "Couldn't delete the connection");
}
