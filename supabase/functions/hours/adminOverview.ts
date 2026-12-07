// @ts-nocheck
// GET /hours?scope=all&from=YYYY-MM-DD&to=YYYY-MM-DD — Admin → Hours: every
// developer's logged hours in the range, plus who the developers are and
// their weekly allocation per project, so the page can compare logged with
// assigned. Admins only, checked here from the caller's session token (the
// other GET routes only guard the UI).
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";

const SCHEMA = "portal";
const PAGE_SIZE = 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Same as getAssignmentsByDeveloper: only UUIDs match customers.customer_id.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// PostgREST returns at most 1000 rows per request: read the range in pages.
async function entriesBetween(from: string, to: string) {
  const rows = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await supabase
      .schema(SCHEMA)
      .from("hours_logged")
      .select("id, developer_id, developer_email, project_slug, project_name, hours, worked_on, tickets, issue_ids, summary, created_at")
      .gte("worked_on", from)
      .lte("worked_on", to)
      .order("worked_on", { ascending: false })
      .order("created_at", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

// Developer assignments with the project slug Log Hours saves
// (linear_slug, else clientName). assignments.customer_id is the client's
// user row; that user's customer_id is the customers row.
async function developerAllocations() {
  const { data: assignments, error } = await supabase
    .schema(SCHEMA)
    .from("assignments")
    .select("user_id, customer_id, allocation")
    .eq("role", "developer");
  if (error) throw new Error(error.message);
  if (!assignments.length) return [];

  const customerUserIds = [...new Set(assignments.map((a) => a.customer_id).filter(Boolean))];
  const { data: customerUsers, error: usersError } = await supabase
    .schema(SCHEMA)
    .from("users")
    .select("id, customer_id")
    .in("id", customerUserIds);
  if (usersError) throw new Error(usersError.message);

  const clientIds = [...new Set(customerUsers.map((u) => u.customer_id).filter((id) => id && UUID_RE.test(id)))];
  const { data: clients, error: clientsError } = clientIds.length
    ? await supabase.schema(SCHEMA).from("customers").select("customer_id, linear_slug, clientName").in("customer_id", clientIds)
    : { data: [], error: null };
  if (clientsError) throw new Error(clientsError.message);

  const clientById = Object.fromEntries(clients.map((c) => [c.customer_id, c]));
  const clientByUser = Object.fromEntries(customerUsers.map((u) => [u.id, clientById[u.customer_id]]));

  return assignments
    .map((a) => {
      const client = clientByUser[a.customer_id];
      if (!client?.clientName) return null;
      return {
        developer_id: a.user_id,
        project_slug: client.linear_slug ?? client.clientName,
        project_name: client.clientName,
        allocation: a.allocation ?? 0,
      };
    })
    .filter(Boolean);
}

// Developers with hours in the range or an assignment, named as on Admin → Users.
async function developersById(ids: string[]) {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .schema(SCHEMA)
    .from("users")
    .select("id, email, userName, firstName, lastName")
    .in("id", ids);
  if (error) throw new Error(error.message);
  return data.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.userName || [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email,
  }));
}

export async function handleAdminOverview(req: Request): Promise<Response> {
  const caller = await resolveCaller(req, SCHEMA);
  if (!caller) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (caller.role !== "admin") return Response.json({ error: "Admins only" }, { status: 403 });

  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || from > to) {
    return Response.json({ error: "from and to must be dates (YYYY-MM-DD), from on or before to" }, { status: 400 });
  }

  const [entries, allocations] = await Promise.all([entriesBetween(from, to), developerAllocations()]);
  const developerIds = [...new Set([...entries.map((e) => e.developer_id), ...allocations.map((a) => a.developer_id)])];
  const developers = await developersById(developerIds);

  return Response.json({ from, to, entries, allocations, developers });
}
