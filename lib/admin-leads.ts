// Admin → Insights → Leads (SPA-610): the fetch and the pure logic the tab
// draws: each lead's steps, from the marketing site to a portal account, and
// the funnel. Tested in tests/unit/admin-leads.spec.ts.
//
// Where each step comes from (supabase/functions/lead/adminOverview.ts):
//   lead      marketing.leads.created_at (contact form, landing page or
//             /assessment: every way in creates one)
//   assessed  marketing.technical_reviews (lead_id): started / completed
//   call      marketing.leads.booking_status "confirmed", for formatted_date
//             (confirm-consult). When it was booked isn't recorded, only
//             the date of the call.
//   proposal  marketing.proposals (lead_id): created, signed_at
//   account   portal.customers.proposal_id
// Where a lead came from (UTM, Meta ads) isn't recorded yet: the marketing
// site doesn't capture it (phase 2).

export type LeadRow = {
  lead_id: string;
  created_at: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  company: string | null;
  industry: string | null;
  budget_min: number | null;
  budget_max: number | null;
  role: string | null;
  stage: string | null;
  build_scale: string | null;
  booking_status: string | null;
  formatted_date: string | null;
  selected_date: string | null;
  selected_time: string | null;
};
export type ReviewRow = { lead_id: string; created_at: string; completed_at: string | null; overall_score: number | null };
export type ProposalRow = { proposal_id: string | null; lead_id: string | null; created_at: string; stage: string | null; signed_at: string | null };
export type AccountRow = { customer_id: string; clientName: string | null; created_at: string; proposal_id: string | null };

export type LeadsOverview = {
  leads: LeadRow[];
  reviews: ReviewRow[];
  proposals: ProposalRow[];
  accounts: AccountRow[];
  truncated: boolean;
};

export type StepId = "lead" | "assessed" | "call" | "proposal" | "signed" | "account";

// In funnel order.
export const STEPS: { id: StepId; label: string }[] = [
  { id: "lead", label: "Leads" },
  { id: "assessed", label: "Took the assessment" },
  { id: "call", label: "Booked a call" },
  { id: "proposal", label: "Got a proposal" },
  { id: "signed", label: "Signed the proposal" },
  { id: "account", label: "Has a portal account" },
];

// One dated event on a lead's timeline.
export type LeadEvent = { step: StepId; label: string; at: string | null; detail?: string };

export type Lead = {
  id: string;
  name: string;
  email: string | null;
  company: string | null;
  createdAt: string;
  // How it came in, as far as the data says (no UTM yet).
  via: "Assessment" | "Contact form";
  budget: string | null;
  steps: Record<StepId, boolean>;
  // The furthest step reached.
  furthest: StepId;
  events: LeadEvent[];
  // Its portal client, when it became one.
  account: string | null;
};

// Oldest first; undated ones last.
function byDate(a: { at: string | null }, b: { at: string | null }): number {
  if (a.at && b.at) return a.at.localeCompare(b.at);
  if (a.at) return -1;
  return b.at ? 1 : 0;
}

const earliest = <T extends { created_at: string }>(rows: T[]): T | undefined =>
  [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];

const groupBy = <T, K>(rows: T[], key: (row: T) => K | null | undefined): Map<K, T[]> => {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k == null) continue;
    map.set(k, [...(map.get(k) ?? []), row]);
  }
  return map;
};

// "Jane Doe", else the email, else the company, else "Unnamed lead".
export function leadName(l: Pick<LeadRow, "first_name" | "last_name" | "email" | "company">): string {
  const name = [l.first_name, l.last_name].map((s) => s?.trim()).filter(Boolean).join(" ");
  return name || l.email?.trim() || l.company?.trim() || "Unnamed lead";
}

// "$5k–$10k / month"-style range as the marketing form asks it; null if unset.
export function budgetLabel(min: number | null, max: number | null): string | null {
  const k = (n: number) => (n >= 1000 ? `$${Math.round(n / 100) / 10}k` : `$${n}`);
  if (min == null && max == null) return null;
  if (min != null && max != null) return min === max ? k(min) : `${k(min)}–${k(max)}`;
  return min != null ? `${k(min)}+` : `up to ${k(max!)}`;
}

// The call's date: formatted_date (a timestamp), else the picked date and
// time as the form saved them.
export function callAt(l: Pick<LeadRow, "formatted_date" | "selected_date" | "selected_time">): string | null {
  if (l.formatted_date) return l.formatted_date;
  const picked = [l.selected_date, l.selected_time].map((s) => s?.trim()).filter(Boolean).join(" ");
  return picked || null;
}

export function buildLeads(o: LeadsOverview): Lead[] {
  const reviewsBy = groupBy(o.reviews, (r) => r.lead_id);
  const proposalsBy = groupBy(o.proposals, (p) => p.lead_id);
  const accountBy = new Map(o.accounts.filter((a) => a.proposal_id).map((a) => [a.proposal_id!, a]));

  return o.leads.map((l) => {
    const reviews = reviewsBy.get(l.lead_id) ?? [];
    const review = earliest(reviews);
    const completed = reviews
      .map((r) => r.completed_at)
      .filter((d): d is string => !!d)
      .sort((a, b) => a.localeCompare(b))[0];
    const proposals = proposalsBy.get(l.lead_id) ?? [];
    const proposal = earliest(proposals);
    const signed = proposals
      .map((p) => p.signed_at)
      .filter((d): d is string => !!d)
      .sort((a, b) => a.localeCompare(b))[0];
    const account = earliest(proposals.flatMap((p) => (p.proposal_id && accountBy.get(p.proposal_id) ? [accountBy.get(p.proposal_id)!] : [])));
    const call = callAt(l);
    const booked = (l.booking_status ?? "").toLowerCase() === "confirmed" || !!l.formatted_date;

    const steps: Record<StepId, boolean> = {
      lead: true,
      assessed: reviews.length > 0,
      call: booked,
      proposal: proposals.length > 0,
      signed: !!signed,
      account: !!account,
    };
    const score = reviews.find((r) => r.overall_score != null)?.overall_score;

    const events: LeadEvent[] = [{ step: "lead", label: "Became a lead", at: l.created_at }];
    if (review) {
      events.push({ step: "assessed", label: "Started the assessment", at: review.created_at });
      if (completed) {
        events.push({ step: "assessed", label: "Finished the assessment", at: completed, detail: score != null ? `Score ${score}/100` : undefined });
      }
    }
    if (booked) events.push({ step: "call", label: "Call booked", at: call, detail: call ? "Date of the call" : "No date saved" });
    if (proposal) events.push({ step: "proposal", label: "Proposal created", at: proposal.created_at, detail: proposal.stage ?? undefined });
    if (signed) events.push({ step: "signed", label: "Proposal signed", at: signed });
    if (account) events.push({ step: "account", label: "Portal account created", at: account.created_at, detail: account.clientName ?? undefined });
    events.sort(byDate);

    return {
      id: l.lead_id,
      name: leadName(l),
      email: l.email,
      company: l.company,
      createdAt: l.created_at,
      via: reviews.length > 0 ? "Assessment" : "Contact form",
      budget: budgetLabel(l.budget_min, l.budget_max),
      steps,
      furthest: [...STEPS].reverse().find((s) => steps[s.id])!.id,
      events,
      account: account?.clientName ?? null,
    };
  });
}

// How many leads reached each step, and what share of all the leads that is.
export function funnel(leads: Lead[]): { id: StepId; label: string; count: number; share: number }[] {
  const total = leads.length;
  return STEPS.map((s) => {
    const count = leads.filter((l) => l.steps[s.id]).length;
    return { ...s, count, share: total ? count / total : 0 };
  });
}

export async function fetchAdminLeads(from: string, to: string, accessToken: string): Promise<LeadsOverview> {
  const params = new URLSearchParams({ from, to });
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/lead/admin-overview?${params}`, {
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY!,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? "Failed to load leads");
  // A `lead` function deployed without this route answers with the
  // marketing site's lead list instead: say so rather than crash the page.
  const lists = ["leads", "reviews", "proposals", "accounts"] as const;
  if (!body || lists.some((k) => !Array.isArray(body[k]))) {
    throw new Error("The leads overview isn't available: deploy the latest `lead` function.");
  }
  return body as LeadsOverview;
}
