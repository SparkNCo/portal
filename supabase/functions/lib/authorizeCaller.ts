// @ts-nocheck
// authorize(req, { roles, customer }) for edge functions (SPA-621): the
// caller from their bearer token, checked against lib/authorize.ts. Used by
// the MCP server; the other functions don't check callers yet.
//
//   const { caller, initiative } = await authorize(req, { roles: ["customer", "stakeholder"], customer: slug });
//
// Throws AuthorizeError (lib/authorize.ts): answer with its `status` and
// `message`.
import { supabase } from "../client.ts";
import {
  type AuthorizeOptions,
  authorizeWith,
  type Initiative,
  type LoadedCaller,
} from "./authorize.ts";

export { AuthorizeError, findInitiative } from "./authorize.ts";
export type { AllowedRole, AuthorizedCaller, Initiative, Role } from "./authorize.ts";

const SCHEMA = "portal";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toInitiative = (row: any): Initiative | null =>
  row?.customer_id && row.clientName
    ? {
      customerId: row.customer_id,
      name: row.clientName,
      linearSlug: row.linear_slug || null,
      mcpEnabled: row.mcp_enabled === true,
    }
    : null;

async function customersById(ids: string[]): Promise<Map<string, Initiative>> {
  const valid = [...new Set(ids.filter((id) => UUID_RE.test(id)))];
  if (valid.length === 0) return new Map();
  const { data, error } = await supabase.schema(SCHEMA)
    .from("customers")
    .select("customer_id, clientName, linear_slug, mcp_enabled")
    .in("customer_id", valid);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map(toInitiative).filter(Boolean).map((i) => [i.customerId, i]));
}

// A customer's own initiative.
async function customerInitiatives(customerId: string | null): Promise<Initiative[]> {
  if (!customerId) return [];
  const own = (await customersById([customerId])).get(customerId);
  return own ? [own] : [];
}

// A stakeholder's initiatives, in the order of users.assignment_id (the
// portal opens on the first). Each assignment points at the client's customer
// *user* (assignments.customer_id), whose customer_id is the client.
async function stakeholderInitiatives(userId: string, assignmentIds: string[]): Promise<Initiative[]> {
  if (assignmentIds.length === 0) return [];
  const { data: assignments, error } = await supabase.schema(SCHEMA)
    .from("assignments")
    .select("id, customer_id")
    .in("id", assignmentIds)
    .eq("user_id", userId)
    .eq("role", "stakeholder");
  if (error) throw new Error(error.message);
  const ordered = (assignments ?? []).sort(
    (a, b) => assignmentIds.indexOf(a.id) - assignmentIds.indexOf(b.id),
  );

  const customerUserIds = ordered.map((a) => a.customer_id).filter(Boolean);
  if (customerUserIds.length === 0) return [];
  const { data: customerUsers, error: usersError } = await supabase.schema(SCHEMA)
    .from("users")
    .select("id, customer_id")
    .in("id", customerUserIds);
  if (usersError) throw new Error(usersError.message);
  const clientOf = new Map((customerUsers ?? []).map((u) => [u.id, u.customer_id]));

  const clients = await customersById([...clientOf.values()].filter(Boolean));
  const seen = new Set<string>();
  const initiatives: Initiative[] = [];
  for (const a of ordered) {
    const initiative = clients.get(clientOf.get(a.customer_id));
    if (initiative && !seen.has(initiative.customerId)) {
      seen.add(initiative.customerId);
      initiatives.push(initiative);
    }
  }
  return initiatives;
}

// The caller behind a bearer token, or null when it isn't a signed-in user's
// (expired, revoked, the anon key…).
export async function loadCaller(token: string): Promise<LoadedCaller | null> {
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  const email = authData?.user?.email;
  if (authError || !email) return null;

  const { data: user, error } = await supabase.schema(SCHEMA)
    .from("users")
    .select("id, role, customer_id, assignment_id")
    .eq("email", email)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!user) return { id: authData.user.id, email, profile: null };

  let initiatives: Initiative[] = [];
  if (user.role === "customer") initiatives = await customerInitiatives(user.customer_id);
  else if (user.role === "stakeholder") initiatives = await stakeholderInitiatives(user.id, user.assignment_id ?? []);
  // Admins and developers: their access isn't per initiative here; callers
  // that allow them don't need the list yet.

  return { id: user.id, email, profile: { role: user.role, initiatives } };
}

export const authorize = (req: Request, options: AuthorizeOptions) => authorizeWith(req, options, loadCaller);
