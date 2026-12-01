// @ts-nocheck
// Who may query a client's databases: everyone who can open its pages. Managing
// the connections themselves stays with admins (data-sources/index.ts).
import { supabase } from "../client.ts";
import { escapeIlike } from "../utils/slug.ts";
import { canAsk } from "../ask/access.ts";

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
