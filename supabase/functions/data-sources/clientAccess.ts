// @ts-nocheck
// Who may use a client's databases: everyone who can open its pages asks them,
// sees and adds connections. Changing one (edit, delete, refresh its
// structure) is for admins and whoever added it.
import { supabase } from "../client.ts";
import { escapeIlike } from "../utils/slug.ts";
import { canAsk } from "../ask/access.ts";

export const noAccess = () =>
  Response.json({ error: "You don't have access to this project's databases" }, { status: 403 });

// The client a route slug names: its clientName or, for older links, its
// linear_slug.
export async function findCustomerId(slug: string): Promise<string | null> {
  for (const column of ["clientName", "linear_slug"]) {
    const { data, error } = await supabase
      .schema("portal")
      .from("customers")
      .select("customer_id")
      .ilike(column, escapeIlike(slug.trim()))
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data?.customer_id) return data.customer_id;
  }
  return null;
}

export async function canQueryCustomer(caller, customerId: string): Promise<boolean> {
  return await canAsk(caller, { customerId });
}

// The client at `slug`, if the caller can open it; null otherwise (the same
// for one that doesn't exist).
export async function accessibleCustomerId(caller, slug: string): Promise<string | null> {
  const customerId = slug ? await findCustomerId(slug) : null;
  if (!customerId || !(await canQueryCustomer(caller, customerId))) {
    return null;
  }
  return customerId;
}

// Edit, delete, refresh the structure, test with the stored password.
export function canManage(caller, dataSource): boolean {
  return caller.role === "admin" || (!!dataSource.created_by && dataSource.created_by === caller.id);
}
