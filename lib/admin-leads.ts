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
//   emails    marketing.followup_emails: the follow-up emails, sent or
//             waiting (SPA-783, lead-cadence function), with the cadence's
//             state on the lead (cadence_eligible, cadence_stopped_at/_by)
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
  // SPA-783. Missing from a `lead` function deployed before it.
  cadence_eligible?: boolean;
  cadence_stopped_at?: string | null;
  cadence_stopped_by?: string | null;
};
export type ReviewRow = { lead_id: string; created_at: string; completed_at: string | null; overall_score: number | null };
export type ProposalRow = { proposal_id: string | null; lead_id: string | null; created_at: string; stage: string | null; signed_at: string | null };
export type AccountRow = { customer_id: string; clientName: string | null; created_at: string; proposal_id: string | null };
export type EmailStatus = "pending" | "approved" | "sent";
export type EmailRow = {
  lead_id: string;
  step: number;
  intake: string;
  subject: string;
  status: EmailStatus;
  scheduled_at: string;
  sent_at: string | null;
  // The lead's email, lowercase: the cadence goes on across its leads.
  address: string;
};
// marketing.followup_cadence_meta: `delay` is days since the previous email.
export type CadenceStep = { order: number; delay: number; content: string; intake: string };

export type LeadsOverview = {
  leads: LeadRow[];
  reviews: ReviewRow[];
  proposals: ProposalRow[];
  accounts: AccountRow[];
  emails?: EmailRow[];
  cadenceSteps?: CadenceStep[];
  truncated: boolean;
};

// off: created before the cadence existed · booked: booked a call, so it
// doesn't get them · stopped: by an admin or unsubscribed · done: all sent.
export type CadenceStatus = "active" | "stopped" | "booked" | "off" | "done";

export type LeadCadence = {
  status: CadenceStatus;
  stoppedAt: string | null;
  // An admin's email, or "unsubscribed".
  stoppedBy: string | null;
  // Its emails in order: the ones written, then the steps still to come
  // (`status` null).
  steps: { step: number; label: string; subject: string | null; status: EmailStatus | null; at: string | null }[];
  sentCount: number;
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
  cadence: LeadCadence;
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
  const emailsBy = groupBy(o.emails ?? [], (e) => e.address);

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
    // Only a confirmed booking, as in lead-cadence: a formatted_date alone is
    // a date picked in the form, not a booked call.
    const booked = (l.booking_status ?? "").toLowerCase() === "confirmed";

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
    const cadence = leadCadence(
      l,
      booked,
      reviews.length > 0,
      emailsBy.get((l.email ?? "").trim().toLowerCase()) ?? [],
      o.cadenceSteps ?? [],
    );
    for (const e of o.emails ?? []) {
      // Only this lead's own, unlike the cadence.
      if (e.lead_id === l.lead_id && e.status === "sent") {
        events.push({ step: "lead", label: `Email ${e.step} sent`, at: e.sent_at, detail: e.subject });
      }
    }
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
      cadence,
    };
  });
}

// `emails`: the ones for this email address, from any of its leads.
export function leadCadence(
  l: LeadRow,
  booked: boolean,
  assessed: boolean,
  emails: EmailRow[],
  cadenceSteps: CadenceStep[],
): LeadCadence {
  // One per step: the latest, if a step went to two of their leads.
  const byStep = new Map([...emails].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at)).map((e) => [e.step, e]));
  const written = [...byStep.values()].sort((a, b) => a.step - b.step);
  const last = written.at(-1);
  const intake = emails.find((e) => e.lead_id === l.lead_id)?.intake ?? (assessed ? "assessment" : "landing");
  const content = (step: number, from: string) => cadenceSteps.find((s) => s.order === step && s.intake === from)?.content;
  const steps: LeadCadence["steps"] = [
    ...written.map((e) => ({
      step: e.step,
      label: content(e.step, e.intake) ?? e.subject,
      subject: e.subject,
      status: e.status,
      at: e.sent_at ?? e.scheduled_at,
    })),
    ...cadenceSteps
      .filter((s) => s.intake === intake && s.order > (last?.step ?? 0))
      .sort((a, b) => a.order - b.order)
      .map((s) => ({ step: s.order, label: s.content, subject: null, status: null, at: null })),
  ];
  const sentCount = written.filter((e) => e.status === "sent").length;
  let status: CadenceStatus = "active";
  if (l.cadence_eligible === false && sentCount === 0) status = "off";
  else if (l.cadence_stopped_at) status = "stopped";
  else if (booked) status = "booked";
  else if (sentCount > 0 && sentCount === steps.length) status = "done";
  return { status, stoppedAt: l.cadence_stopped_at ?? null, stoppedBy: l.cadence_stopped_by ?? null, steps, sentCount };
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

// SPA-783: stop (or resume) a lead's email cadence, for every lead with its email.
export async function setLeadCadence(leadId: string, stop: boolean, accessToken: string): Promise<void> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/lead/admin-cadence`, {
    method: "POST",
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY!,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ lead_id: leadId, stop }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? "Couldn't change the email cadence");
}

// SPA-783: a follow-up email waiting to go out, as /lead/admin-followups
// returns it. The links are added when it's sent, so they aren't in `body`.
export type Followup = {
  id: string;
  lead_id: string;
  step: number;
  intake: string;
  // The cadence step's description, what the AI wrote it from.
  about: string | null;
  subject: string;
  body: string;
  resource: { kind: string; title: string; url: string } | null;
  booking_link: boolean;
  note: string | null;
  send_error: string | null;
  status: "pending" | "approved";
  scheduled_at: string;
  approved_by: string | null;
  updated_at: string;
  lead: { first_name: string | null; last_name: string | null; email: string | null; company: string | null };
};
export type FollowupAction = "save" | "approve" | "send_now";
export type FollowupChange = { id: string; action: FollowupAction; subject: string; body: string; scheduled_at?: string };

async function followupsRequest(accessToken: string, change?: FollowupChange) {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/lead/admin-followups`, {
    method: change ? "POST" : "GET",
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY!,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: change ? JSON.stringify(change) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? "Something went wrong with the follow-up emails");
  return body;
}

export async function fetchFollowups(accessToken: string): Promise<{ followups: Followup[]; testMode: boolean }> {
  const body = await followupsRequest(accessToken);
  // As in fetchAdminLeads: an older `lead` function answers with something else.
  if (!Array.isArray(body?.followups)) {
    throw new Error("The follow-up emails aren't available: deploy the latest `lead` function.");
  }
  return body;
}

export async function changeFollowup(change: FollowupChange, accessToken: string): Promise<void> {
  await followupsRequest(accessToken, change);
}
