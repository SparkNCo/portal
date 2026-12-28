// @ts-nocheck
// SPA-783 preview: the new templates (docs/LEAD_EMAIL_TEMPLATES.md) with
// their AI parts written for a real lead, so Kabir can see what the AI
// writes before the templates go into the daily run.
//
//   POST /lead-cadence/preview { lead_email, to, highlight? }   (service role key only)
//
// Takes the newest lead with `lead_email` (assessment version if it has a
// technical review, landing otherwise), writes the AI parts in one request,
// and sends the five emails to `to`, just as the lead would get them. Add
// `highlight: true` to mark the AI parts. Nothing is recorded and the lead's cadence is
// untouched.
import { supabase } from "../client.ts";
import { sendEmail } from "../lib/mailer.ts";
import { aiEnabled, requestJson } from "../lib/aiClient.ts";
import { questionnaire } from "../technical-review/engine/questionnaire.ts";
import { CHECKS } from "../technical-review/engine/catalog.ts";
import { aiPartsRequest, newEmails, type AiParts } from "./newTemplates.ts";
import { DEFAULT_STAGE, SITE, isStage, layout, type Stage, type Track } from "./templates.ts";

const db = () => supabase.schema("marketing");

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

// Supabase itself checks the key: only a service key may list the Auth users.
// Comparing it to the function's own variables isn't enough, since the project
// can have more than one valid service key (legacy and new format).
async function isServiceKey(key: string): Promise<boolean> {
  if (!key) return false;
  const res = await fetch(`${Deno.env.get("PROJECT_URL")}/auth/v1/admin/users?per_page=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  await res.body?.cancel();
  return res.ok;
}

export async function preview(req: Request, json: (data: unknown, status?: number) => Response): Promise<Response> {
  const key = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!(await isServiceKey(key))) return json({ error: "Service role key required" }, 401);
  if (!aiEnabled()) return json({ error: "AI is not configured" }, 503);

  const { lead_email, to, highlight } = await req.json().catch(() => ({}));
  if (typeof lead_email !== "string" || typeof to !== "string" || !to.includes("@")) {
    return json({ error: "Send { lead_email, to }" }, 400);
  }

  const { data: leads, error } = await db()
    .from("leads")
    .select("lead_id, created_at, first_name, email, role, stage, description, industry, company, discovery_state")
    .ilike("email", lead_email.trim().replace(/([\\%_])/g, "\\$1"))
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const lead = leads?.[0];
  if (!lead) return json({ error: "No lead with that email" }, 404);

  const { data: reviews, error: reviewError } = await db()
    .from("technical_reviews")
    .select("role, stage, concerns, answers, completed_at, overall_score, critical_flags, blind_spots, idea_gaps")
    .eq("lead_id", lead.lead_id)
    .order("created_at", { ascending: false })
    .limit(1);
  if (reviewError) throw new Error(reviewError.message);
  const review = reviews?.[0] ?? null;

  const track: Track = review ? "assessment" : "landing";
  const stage: Stage = [review?.stage, lead.stage].find(isStage) ?? DEFAULT_STAGE;
  const role = review?.role ?? lead.role ?? null;
  const facts = review
    ? {
        stage,
        role: ROLES[role] ?? role ?? "unknown",
        company: lead.company ?? undefined,
        worries: (review.concerns ?? []).map((c: string) => CONCERNS[c] ?? c),
        finished_the_assessment: !!review.completed_at,
        answers: readableAnswers(review.answers),
        ...(review.completed_at && {
          critical_flags: review.critical_flags,
          blind_spots: review.blind_spots,
          idea_gaps: review.idea_gaps,
        }),
      }
    : {
        stage,
        role: role ?? "unknown",
        company: lead.company ?? undefined,
        industry: lead.industry ?? undefined,
        project_description: lead.description ?? "(none given)",
      };

  const { prompt, spec } = aiPartsRequest(track, facts, stage);
  const parts = await requestJson<AiParts>(prompt, spec);
  if (track === "assessment" && !parts.issue) parts.issue = "run into problems";
  const name = String(lead.first_name ?? "").trim().split(/\s+/)[0] || "there";

  const sent: string[] = [];
  const failed: { step: string; error: string }[] = [];
  for (const email of newEmails(track, name, stage, parts, highlight === true)) {
    // Resend takes 2 requests per second.
    if (sent.length + failed.length > 0) await new Promise((resolve) => setTimeout(resolve, 600));
    const { subject } = email;
    const html = layout(subject, email.subject, email.rows, `${SITE}/unsubscribe`);
    const result = await sendEmail({ to: to.trim(), subject, html }).catch((err) => ({ error: { message: err?.message ?? String(err) } }));
    if (result?.error) failed.push({ step: email.label, error: result.error.message });
    else sent.push(email.label);
  }
  return json({ track, lead_id: lead.lead_id, stage, parts, sent, failed });
}
