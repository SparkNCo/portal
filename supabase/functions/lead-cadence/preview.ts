// @ts-nocheck
// SPA-783 preview: the new templates (docs/LEAD_EMAIL_TEMPLATES.md) with
// their AI parts written for a real lead, so Kabir can see what the AI
// writes before the templates go into the daily run.
//
//   POST /lead-cadence/preview { lead_email, to }   (service role key only)
//
// Takes the newest lead with `lead_email` (assessment version if it has a
// technical review, landing otherwise), writes the AI parts in one request,
// and sends the five emails to `to`, subjects starting with [Preview]. The
// AI parts are highlighted. Nothing is recorded and the lead's cadence is
// untouched.
import { supabase } from "../client.ts";
import { sendEmail } from "../lib/mailer.ts";
import { aiEnabled, requestJson } from "../lib/aiClient.ts";
import { questionnaire } from "../technical-review/engine/questionnaire.ts";
import { CHECKS } from "../technical-review/engine/catalog.ts";
import {
  BOOKING_URL,
  DEFAULT_STAGE,
  SITE,
  STAGE_PROBLEM,
  STORIES,
  a,
  button,
  escapeHtml,
  isStage,
  layout,
  p,
  sign,
  type Stage,
} from "./templates.ts";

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

const STAGE_PHRASE: Record<Stage, string> = {
  idea: "turning an idea into a first version",
  building: "getting a product into users' hands",
  mvp: "making an MVP hold up as it grows",
  scaling: "keeping a growing system reliable",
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

type AiParts = {
  issue: string;
  project: string;
  day1: string;
  day4_found: string;
  day4: string;
  day8: string;
  day14: string;
  day21: string;
};

async function writeAiParts(track: "assessment" | "landing", facts: Record<string, unknown>, stage: Stage): Promise<AiParts> {
  const story = STORIES[stage];
  const assessment = track === "assessment";
  const instructions = assessment
    ? `- issue: pick the ONE worry from "worries" that is most relevant given their answers. Return it exactly as written in the list.
- project: "" (not used).
- day1: 2–3 sentences. One practical tip on that worry for them at their stage, something they could do this week.
- day4_found: 1–2 sentences. The main gap their answers point to, written to them ("your …"), plain and specific, no scores.
- day4: 2–3 sentences. Follows this fixed paragraph: "${STAGE_PROBLEM[stage]}" Say how that problem connects to the worry you picked, and the first thing worth fixing.
- day8: 1–2 sentences. Follows a few industry benchmark figures (not known to you). Say which of the gaps in their answers is most worth closing first. Don't write any number.
- day14: 1 sentence. Follows this customer story: "${story.story}" Say why it's relevant to their worry.
- day21: 1–2 sentences. The most important gap in their answers, tied to the worry you picked. It's followed by an invitation to a 30-minute call.`
    : `- issue: "" (not used).
- project: a short noun phrase summarizing their project from the description, to complete "Thanks for reaching out about …" (e.g. "a booking app for physiotherapy clinics"). No period.
- day1: 2–3 sentences. One practical tip for them building that project at their stage, something they could do this week.
- day4_found: "" (not used).
- day4: 2–3 sentences. Follows this fixed paragraph: "${STAGE_PROBLEM[stage]}" Say how that problem tends to show up in a project like theirs, and the first thing worth checking.
- day8: 1–2 sentences. Follows a few industry benchmark figures (not known to you). Say what such numbers tend to mean for a project like theirs. Don't write any number.
- day14: 1 sentence. Follows this customer story: "${story.story}" Say why it's relevant to their project.
- day21: 1–2 sentences. The first thing we'd want to look at in their project and why, so a call has a clear starting point. It's followed by an invitation to a 30-minute call.`;

  return await requestJson<AiParts>(
    `You write short parts of nurture emails from Kabir, founder of Spark/Co, a software studio, to a lead who hasn't booked a call yet. Each part is dropped into a fixed template.

Rules: write to the lead ("you", "your"), in plain English, warm and specific to what we know about them. No greeting, no sign-off, no sales language, no scores, no made-up facts or figures. Don't repeat the template's fixed text.

What we know about the lead:
${JSON.stringify(facts, null, 2)}

Write these fields:
${instructions}`,
    {
      name: "cadence_preview_parts",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["issue", "project", "day1", "day4_found", "day4", "day8", "day14", "day21"],
        properties: Object.fromEntries(
          ["issue", "project", "day1", "day4_found", "day4", "day8", "day14", "day21"].map((k) => [k, { type: "string" }]),
        ),
      },
    },
  );
}

// An AI part, highlighted so the reviewer sees what was generated.
const ai = (text: string) =>
  `<tr><td style="font-size:14px;line-height:24px;color:#000;padding:8px 10px;margin-bottom:12px;background:#fff6d6;border-left:3px solid #f5b400;"><span style="font-size:11px;font-weight:bold;color:#a07400;">AI</span><br />${escapeHtml(text)}</td></tr><tr><td style="height:12px;"></td></tr>`;

const FIGURES = p("<em>[2–3 benchmark figures with their source: from Kabir]</em>");

function emails(track: "assessment" | "landing", name: string, stage: Stage, parts: AiParts) {
  const hey = p(`Hey ${escapeHtml(name)},`);
  const story = STORIES[stage];
  const issue = escapeHtml(parts.issue);
  const project = escapeHtml(parts.project);
  const resource = p(`We wrote more about how we approach it here: ${a(`${SITE}/blog`, "on our blog")}`);
  const cases = p(`There are a few more on our site: ${a(`${SITE}/case-studies`, "case studies")}.`);
  const fixedCall = (text: string) => p(text);
  if (track === "assessment") {
    return [
      {
        label: "Day 1",
        subject: `About your worry that your app will ${parts.issue}`,
        rows: [
          hey,
          p(`Thanks for taking the Spark assessment. You told us you're worried your app will ${issue}, and that's one of the most common worries we hear.`),
          ai(parts.day1),
          resource,
          sign("Talk soon,"),
        ],
      },
      {
        label: "Day 4",
        subject: "The problem we see most at your stage",
        rows: [hey, ai(parts.day4_found), p(STAGE_PROBLEM[stage]), ai(parts.day4), sign()],
      },
      {
        label: "Day 8",
        subject: "How teams like yours compare",
        rows: [hey, p(`A few numbers from teams ${STAGE_PHRASE[stage]}:`), FIGURES, ai(parts.day8), sign()],
      },
      {
        label: "Day 14",
        subject: `How ${story.client} got there`,
        rows: [hey, p("A short story that might sound familiar."), p(escapeHtml(story.story)), ai(parts.day14), cases, sign()],
      },
      {
        label: "Day 21",
        subject: "Want to go through your assessment together?",
        rows: [
          hey,
          ai(parts.day21),
          fixedCall(
            "If you'd like, we can go through it together in a 30-minute call: what it found, what to fix first, and whether we're the right people to help. No pitch deck, no commitment. If we're not a fit, I'll tell you.",
          ),
          button(BOOKING_URL, "Book a call"),
          sign("Talk soon,"),
        ],
      },
    ];
  }
  return [
    {
      label: "Day 1",
      subject: "A resource for what you're building",
      rows: [hey, p(`Thanks for reaching out about ${project}.`), ai(parts.day1), resource, sign("Talk soon,")],
    },
    {
      label: "Day 4",
      subject: "The problem we see most at your stage",
      rows: [
        hey,
        p(STAGE_PROBLEM[stage]),
        ai(parts.day4),
        p(`If you'd like a structured look at where you stand, our free assessment takes about 10 minutes: ${a(`${SITE}/assessment`, "take the assessment")}`),
        sign(),
      ],
    },
    {
      label: "Day 8",
      subject: "How teams like yours compare",
      rows: [hey, p(`A few numbers from teams ${STAGE_PHRASE[stage]}:`), FIGURES, ai(parts.day8), sign()],
    },
    {
      label: "Day 14",
      subject: `How ${story.client} got there`,
      rows: [hey, p("A short story that might sound familiar."), p(escapeHtml(story.story)), ai(parts.day14), cases, sign()],
    },
    {
      label: "Day 21",
      subject: "Want a second pair of eyes?",
      rows: [
        hey,
        ai(parts.day21),
        fixedCall(
          "If you'd like to talk it through, I'm happy to. In a 30-minute call we'll look at where you are and what a sensible next step would be. No pitch deck, no commitment. If we're not a fit, I'll tell you.",
        ),
        button(BOOKING_URL, "Book a call"),
        sign("Talk soon,"),
      ],
    },
  ];
}

export async function preview(req: Request, json: (data: unknown, status?: number) => Response): Promise<Response> {
  const key = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!key || key !== Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) return json({ error: "Service role key required" }, 401);
  if (!aiEnabled()) return json({ error: "AI is not configured" }, 503);

  const { lead_email, to } = await req.json().catch(() => ({}));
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

  const track = review ? "assessment" : "landing";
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

  const parts = await writeAiParts(track, facts, stage);
  if (track === "assessment" && !parts.issue) parts.issue = "run into problems";
  const name = String(lead.first_name ?? "").trim().split(/\s+/)[0] || "there";

  const sent: string[] = [];
  const failed: { step: string; error: string }[] = [];
  for (const email of emails(track, name, stage, parts)) {
    const subject = `[Preview ${email.label} · ${track}] ${email.subject}`;
    const html = layout(subject, email.subject, email.rows, `${SITE}/unsubscribe`);
    const result = await sendEmail({ to: to.trim(), subject, html }).catch((err) => ({ error: { message: err?.message ?? String(err) } }));
    if (result?.error) failed.push({ step: email.label, error: result.error.message });
    else sent.push(email.label);
  }
  return json({ track, lead_id: lead.lead_id, stage, parts, sent, failed });
}
