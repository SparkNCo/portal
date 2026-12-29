// @ts-nocheck
// GET /lead/admin-overview?from=YYYY-MM-DD&to=YYYY-MM-DD — Admin → Insights →
// Leads (SPA-610), read-only. Admins only (checked from the caller's session
// token; the rest of this function is the marketing site's and doesn't ask).
//
// The leads created in the range (UTC days), and every later step joined by
// lead_id:
// - reviews: their assessments (marketing.technical_reviews, /assessment)
// - proposals: marketing.proposals
// - accounts: the portal clients a proposal turned into
//   (portal.customers.proposal_id)
// - emails: their follow-up emails, sent or waiting (marketing.followup_emails,
//   SPA-783), with each lead's cadence state on its row. The cadence is per
//   email address, so they include the ones of other leads with the same one
// - cadenceSteps: the cadence itself (marketing.followup_cadence_meta)
// The funnel and each lead's timeline are built from these on the page
// (lib/admin-leads.ts, unit-tested).
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { corsHeaders } from "../utils/headers.ts";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Well past the marketing site's volume for a year.
const MAX_LEADS = 5000;
// Ids per `in` filter: keeps each request URL short.
const CHUNK = 200;

const json = (body: unknown, status = 200) => Response.json(body, { status });

// The route as index.ts serves it: CORS headers, errors as JSON 500s.
export async function adminLeadsOverviewRoute(req: Request): Promise<Response> {
  try {
    const res = await adminLeadsOverview(req);
    return new Response(res.body, {
      status: res.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[lead/admin-overview]", err);
    return new Response(JSON.stringify({ error: String(err?.message ?? err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}

// The day after an ISO date, for an exclusive upper bound.
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

// Rows whose `column` is one of `values`, a chunk of ids per request.
async function rowsIn(schema: string, table: string, columns: string, column: string, values: string[]) {
  const unique = [...new Set(values.filter(Boolean))];
  const rows = [];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await supabase.schema(schema).from(table).select(columns).in(column, unique.slice(i, i + CHUNK));
    if (error) throw new Error(`${schema}.${table}: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
}

export async function adminLeadsOverview(req: Request): Promise<Response> {
  const caller = await resolveCaller(req, "portal");
  if (!caller) return json({ error: "Unauthorized" }, 401);
  if (caller.role !== "admin") return json({ error: "Admins only" }, 403);

  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || from > to) {
    return json({ error: "from and to must be dates (YYYY-MM-DD), from on or before to" }, 400);
  }

  const { data: leads, error } = await supabase
    .schema("marketing")
    .from("leads")
    .select(
      "lead_id, created_at, first_name, last_name, email, company, industry, budget_min, budget_max, role, stage, build_scale, booking_status, formatted_date, selected_date, selected_time, cadence_eligible, cadence_stopped_at, cadence_stopped_by",
    )
    .gte("created_at", `${from}T00:00:00Z`)
    .lt("created_at", `${nextDay(to)}T00:00:00Z`)
    .order("created_at", { ascending: false })
    .limit(MAX_LEADS);
  if (error) throw new Error(`marketing.leads: ${error.message}`);

  const leadIds = (leads ?? []).map((l) => l.lead_id);
  // Every lead with one of these addresses, also outside the range.
  const sameEmail = await rowsIn("marketing", "leads", "lead_id, email, created_at", "email", (leads ?? []).map((l) => l.email));
  const address = (email: string | null) => (email ?? "").trim().toLowerCase();
  const addressById = new Map([...(leads ?? []), ...sameEmail].map((l) => [l.lead_id, address(l.email)]));
  const newestByAddress = new Map<string, string>();
  for (const l of [...(leads ?? []), ...sameEmail].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    newestByAddress.set(address(l.email), l.lead_id);
  }
  const [reviews, proposals, allEmails, cadence] = await Promise.all([
    rowsIn("marketing", "technical_reviews", "lead_id, created_at, completed_at, overall_score", "lead_id", leadIds),
    rowsIn("marketing", "proposals", "proposal_id, lead_id, created_at, stage, signed_at", "lead_id", leadIds),
    rowsIn("marketing", "followup_emails", "lead_id, step, intake, subject, status, scheduled_at, sent_at", "lead_id", [
      ...addressById.keys(),
    ]),
    supabase.schema("marketing").from("followup_cadence_meta").select("order, delay, content, intake"),
  ]);
  if (cadence.error) throw new Error(`marketing.followup_cadence_meta: ${cadence.error.message}`);
  // An unsent email only counts on the newest lead: older ones don't go out.
  const emails = allEmails
    .map((e) => ({ ...e, address: addressById.get(e.lead_id) }))
    .filter((e) => e.status === "sent" || newestByAddress.get(e.address) === e.lead_id);
  const accounts = await rowsIn(
    "portal",
    "customers",
    "customer_id, clientName, created_at, proposal_id",
    "proposal_id",
    proposals.map((p) => p.proposal_id),
  );

  return json({
    leads: leads ?? [],
    reviews,
    proposals,
    accounts,
    emails,
    cadenceSteps: cadence.data ?? [],
    truncated: (leads ?? []).length >= MAX_LEADS,
  });
}
