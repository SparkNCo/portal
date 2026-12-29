// @ts-nocheck
// SPA-783: what the AI is told about a lead: their assessment, or what they
// typed in the landing page form.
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

export function leadFacts(lead: any, review: any | null): Record<string, unknown> {
  const role = review?.role ?? lead.role ?? null;
  const base = {
    stage: review?.stage ?? lead.stage ?? "unknown",
    role: ROLES[role] ?? role ?? "unknown",
    company: lead.company ?? undefined,
    industry: lead.industry ?? undefined,
    project_description: lead.description ?? undefined,
  };
  if (!review) return base;
  return {
    ...base,
    worries: (review.concerns ?? []).map((c: string) => CONCERNS[c] ?? c),
    finished_the_assessment: !!review.completed_at,
    answers: readableAnswers(review.answers),
    ...(review.completed_at && {
      critical_flags: review.critical_flags,
      blind_spots: review.blind_spots,
      idea_gaps: review.idea_gaps,
    }),
  };
}
