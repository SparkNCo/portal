// @ts-nocheck
// SPA-783: everything we've collected about a lead, in one object for the AI
// that picks the article or case study and writes the email. The same steps
// for every lead, wherever they came from.
import { db, rowsIn } from "./followups.ts";
import { questionnaire } from "../technical-review/engine/questionnaire.ts";
import { CHECKS } from "../technical-review/engine/catalog.ts";

// The assessment's worries ("Are you worried your app will…"), as the
// marketing site shows them (AssessmentFlow.tsx CONCERN_OPTIONS).
const CONCERNS: Record<string, string> = {
  not_ready_for_launch: "not be ready for launch",
  no_users: "struggle to get users",
  get_hacked: "get hacked",
  break_on_features: "break when you add features",
  go_down_silently: "go down silently",
  slow_with_users: "slow down with a lot of users",
  cost_too_much: "cost too much to run",
  no_revenue: "not generate revenue",
  leak_user_data: "leak your users' data",
  fail_enterprise_review: "fail an enterprise review",
  messy_for_ai: "get too messy for AI to handle",
  lose_data: "lose data with no backup",
  fail_compliance: "be out of compliance (GDPR, HIPAA, SOC 2)",
  risky_ai: "give wrong or risky AI answers",
  ship_slowly: "ship features too slowly",
  churning_users: "lose users after signup",
  hard_to_use: "become hard to use over time",
  glitch_on_mobile: "glitch on mobile",
  hard_to_hand_off: "be hard to hand to a new developer",
  investor_diligence: "fail investor due diligence",
  bad_reviews: "get bad reviews",
  bots_and_spam: "get abused by bots or spammers",
  vendor_locked: "get vendor locked",
  nobody_will_pay: "solve a problem nobody will pay for",
  miss_user_needs: "miss what users actually need",
  confusing_for_new_users: "be unintuitive for new users",
};

const ROLES: Record<string, string> = {
  founder: "a founder",
  cto: "a CTO / head of engineering",
  product: "a product owner",
  operations: "someone in operations",
};

// Question ID → text and option labels, to give the AI readable answers.
function questionIndex(): Map<string, { text: string; options?: { value: string; label: string }[] }> {
  const index = new Map();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const q = node as any;
    if (typeof q.id === "string" && typeof q.text === "string") index.set(q.id, { text: q.text, options: q.options });
    Object.values(q).forEach(walk);
  };
  walk(questionnaire());
  walk(Object.values(CHECKS));
  return index;
}

function readableAnswers(answers: Record<string, unknown>): string[] {
  const index = questionIndex();
  const label = (id: string, value: unknown) => {
    const opts = index.get(id)?.options ?? [];
    const one = (v: unknown) => opts.find((o) => o.value === v)?.label ?? String(v);
    return Array.isArray(value) ? value.map(one).join(", ") : one(value);
  };
  return Object.entries(answers ?? {})
    .filter(([id, value]) => !id.startsWith("intro_") && value != null && value !== "" && !(Array.isArray(value) && !value.length))
    .map(([id, value]) => `${index.get(id)?.text ?? id} → ${label(id, value)}`);
}

const isEmpty = (value: unknown) =>
  value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);

// 0 to 0 is what the form saves when nobody picked one.
const range = (min: unknown, max: unknown) => (Number(min ?? 0) === 0 && Number(max ?? 0) === 0 ? null : { min: min ?? null, max: max ?? null });

// The same email can have several leads (the form, then the assessment): they
// are read together, and the newest one that has a value wins. What nobody
// filled in is null, so the object always has the same fields.
//
// Left out on purpose, since they don't help to write and the AI provider has
// no use for them: the email address, IDs, tokens, and booking and sending
// states.
export async function leadSnapshot(email: string): Promise<Record<string, unknown>> {
  const { data: leads, error } = await db()
    .from("leads")
    .select(
      "lead_id, created_at, first_name, last_name, company, industry, role, stage, description, build_scale, budget_min, budget_max, estimateTime_min, estimateTime_max, features",
    )
    .ilike("email", email.trim().replace(/([\\%_])/g, "\\$1"))
    .order("created_at", { ascending: false });
  if (error) throw new Error(`marketing.leads: ${error.message}`);
  const reviews = await rowsIn(
    "technical_reviews",
    "created_at, role, stage, concerns, answers, completed_at, overall_score, area_scores, critical_flags, blind_spots, idea_gaps",
    "lead_id",
    (leads ?? []).map((l) => l.lead_id),
  );
  // Newest first, like the leads.
  reviews.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const newest = (rows: any[], column: string) => rows.map((row) => row[column]).find((value) => !isEmpty(value)) ?? null;
  // Both ends from the same lead.
  const newestRange = (min: string, max: string) =>
    (leads ?? []).map((l) => range(l[min], l[max])).find((value) => value !== null) ?? null;

  // The assessment asks for these too, and says it better than the form.
  const role = newest(reviews, "role") ?? newest(leads ?? [], "role");
  const stage = newest(reviews, "stage") ?? newest(leads ?? [], "stage");
  const name = [newest(leads ?? [], "first_name"), newest(leads ?? [], "last_name")].filter(Boolean).join(" ");
  const worries = newest(reviews, "concerns");
  const answers = readableAnswers(Object.assign({}, ...[...reviews].reverse().map((r) => r.answers ?? {})));
  // The results go together, from one assessment.
  const finished = reviews.find((r) => r.completed_at) ?? null;

  return {
    name: name || null,
    company: newest(leads ?? [], "company"),
    industry: newest(leads ?? [], "industry"),
    role: ROLES[role] ?? role,
    stage,
    project: {
      description: newest(leads ?? [], "description"),
      scale: newest(leads ?? [], "build_scale"),
      features: (newest(leads ?? [], "features") ?? []).map((f: any) => ({ title: f.title, description: f.description })),
      monthly_budget_usd: newestRange("budget_min", "budget_max"),
      timeline_months: newestRange("estimateTime_min", "estimateTime_max"),
    },
    assessment: {
      status: finished ? "finished" : reviews.length > 0 ? "started, not finished" : "not taken",
      worries: (worries ?? []).map((c: string) => CONCERNS[c] ?? c),
      answers,
      overall_score: finished?.overall_score ?? null,
      area_scores: (finished?.area_scores ?? []).map((a: any) => ({ area: a.label ?? a.area, score: a.score, status: a.status })),
      critical_flags: (finished?.critical_flags ?? []).map((f: any) => f.title ?? f),
      blind_spots: finished?.blind_spots ?? [],
      idea_gaps: finished?.idea_gaps ?? [],
    },
  };
}
