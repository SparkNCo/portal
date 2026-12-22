// @ts-nocheck
// SPA-783: the nurture email cadence for leads who haven't booked a call.
//
//   POST /lead-cadence               the daily run (pg_cron, migration
//                                    20261222120000_lead_email_cadence.sql)
//   POST /lead-cadence/unsubscribe   { token }: the lead stops it, from the
//                                    marketing site's /unsubscribe page
//   POST /lead-cadence/preview       { lead_email, to }: the new templates
//                                    with AI parts, sent to `to` (preview.ts)
//
// Each run, every lead that's still in the cadence gets its next step once
// enough days have passed since the previous email (templates.ts STEPS;
// the first counts from when the lead was created), at most one email per
// run. The first email goes out only up to CATCH_UP_DAYS late, so an old
// lead doesn't start the cadence weeks later.
//
// Out of the cadence: leads created before it existed (cadence_eligible),
// stopped ones (by an admin on Insights → Leads, or unsubscribed), and any
// email that has booked a call. When one email has several leads (the
// assessment makes one per run), only the newest gets it.
//
// The marketing.lead_emails row is written before sending (unique per lead
// and step), so a step can't go out twice; it's removed when sending fails.
//
// TEST MODE (docs/LEAD_EMAIL_CADENCE.md): while TEST_MODE is true, only leads
// whose email belongs to a portal user with sla_alerts = true get the
// emails. The team tests it by filling the form or the assessment with
// their own email. No real lead gets anything until it's turned off.
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { sendEmail } from "../lib/mailer.ts";
import { aiEnabled, requestJson } from "../lib/aiClient.ts";
import { preview } from "./preview.ts";
import { STEPS, cadenceEmail, hasTodo, isStage, type StepId, type Track } from "./templates.ts";

const SITE = "https://buildwithspark.co";
const DAY = 86_400_000;
const CATCH_UP_DAYS = 2;
// Leads older than this aren't looked at: the whole cadence is 21 days plus
// whatever the steps wait.
const MAX_AGE_DAYS = 90;
const CHUNK = 200;
// Until Kabir approves the copy: see the comment at the top.
const TEST_MODE = true;

const db = () => supabase.schema("marketing");

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

async function rowsIn(table: string, columns: string, column: string, values: string[]) {
  const unique = [...new Set(values.filter(Boolean))];
  const rows = [];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await db().from(table).select(columns).in(column, unique.slice(i, i + CHUNK));
    if (error) throw new Error(`marketing.${table}: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
}

// The step due now: the first one not sent yet, once its gap since the
// previous email (since the lead was created, for the first) has passed.
// `sent`: step → when it was sent (ms).
export function dueStep(createdAt: number, sent: Map<string, number>, now: number): (typeof STEPS)[number] | null {
  const i = STEPS.findIndex((s) => !sent.has(s.id));
  if (i === -1) return null;
  const step = STEPS[i];
  const previous = i === 0 ? null : STEPS[i - 1];
  const from = previous ? sent.get(previous.id) : createdAt;
  if (from == null) return null;
  const gap = step.day - (previous?.day ?? 0);
  const days = Math.floor((now - from) / DAY);
  if (days < gap) return null;
  if (!previous && days - gap > CATCH_UP_DAYS) return null;
  return step;
}

// 1–2 sentences on what their assessment found, written once and kept on the
// review. Null without AI, or when it fails (the emails read fine without).
async function reviewSummary(review: any): Promise<string | null> {
  if (review.cadence_summary) return review.cadence_summary;
  if (!aiEnabled()) return null;
  try {
    const facts = {
      stage: review.stage,
      role: review.role,
      overall_score: review.overall_score,
      area_scores: review.area_scores,
      critical_flags: review.critical_flags,
      blind_spots: review.blind_spots,
      idea_gaps: review.idea_gaps,
    };
    const result = await requestJson<{ summary: string }>(
      `Someone took a technical review of their software project. Summarize what it found in one or two short sentences, written to them ("your …"), plain and specific, no scores, no sales language, no greeting. It is quoted in an email after "From your technical review:".

Results:
${JSON.stringify(facts)}`,
      {
        name: "cadence_review_summary",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["summary"],
          properties: { summary: { type: "string" } },
        },
      },
    );
    const summary = String(result?.summary ?? "").trim().replace(/\s+/g, " ");
    if (!summary || summary.length > 400) return null;
    await db().from("technical_reviews").update({ cadence_summary: summary }).eq("id", review.id);
    return summary;
  } catch (err) {
    console.error("[lead-cadence] summary failed (non-fatal)", review.id, err);
    return null;
  }
}

// The emails the cadence may write to in test mode: portal users with
// sla_alerts on (the same flag as the urgent-ticket emails).
async function testRecipients(): Promise<Set<string>> {
  const { data, error } = await supabase.schema("portal").from("users").select("email").eq("sla_alerts", true);
  if (error) throw new Error(`portal.users: ${error.message}`);
  return new Set((data ?? []).map((u) => lower(u.email)).filter(Boolean));
}

async function run(): Promise<Response> {
  const now = Date.now();
  const since = new Date(now - MAX_AGE_DAYS * DAY).toISOString();

  // Candidates: in the cadence, with an email, recent enough for a step.
  const { data: candidates, error } = await db()
    .from("leads")
    .select("lead_id, created_at, first_name, email, role, stage, booking_status, discovery_state, cadence_token")
    .eq("cadence_eligible", true)
    .is("cadence_stopped_at", null)
    .not("email", "is", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`marketing.leads: ${error.message}`);

  // Anyone whose email booked a call, on any of their leads, is out.
  const sameEmail = await rowsIn("leads", "lead_id, email, booking_status", "email", (candidates ?? []).map((l) => l.email));
  const booked = new Set(sameEmail.filter((l) => l.booking_status === "confirmed").map((l) => lower(l.email)));

  const allowed = TEST_MODE ? await testRecipients() : null;

  // The newest lead per email (ordered newest first).
  const seen = new Set<string>();
  const leads = (candidates ?? []).filter((l) => {
    const email = lower(l.email);
    if (!email || booked.has(email) || seen.has(email)) return false;
    if (allowed && !allowed.has(email)) return false;
    seen.add(email);
    return true;
  });
  if (leads.length === 0) return json({ testMode: TEST_MODE, candidates: 0, sent: [], skipped: [], failed: [] });

  const leadIds = leads.map((l) => l.lead_id);
  const [sentRows, reviews] = await Promise.all([
    rowsIn("lead_emails", "lead_id, step, sent_at", "lead_id", leadIds),
    rowsIn(
      "technical_reviews",
      "id, lead_id, created_at, role, stage, overall_score, area_scores, critical_flags, blind_spots, idea_gaps, cadence_summary",
      "lead_id",
      leadIds,
    ),
  ]);
  const sentByLead = new Map<string, Map<string, number>>();
  for (const row of sentRows) {
    if (!sentByLead.has(row.lead_id)) sentByLead.set(row.lead_id, new Map());
    sentByLead.get(row.lead_id)!.set(row.step, Date.parse(row.sent_at));
  }
  // Their latest review.
  const reviewByLead = new Map<string, any>();
  for (const r of reviews.sort((a, b) => a.created_at.localeCompare(b.created_at))) reviewByLead.set(r.lead_id, r);

  const sent: { lead_id: string; step: StepId }[] = [];
  const skipped: { lead_id: string; step: StepId; reason: string }[] = [];
  const failed: { lead_id: string; step: StepId; error: string }[] = [];

  for (const lead of leads) {
    const step = dueStep(Date.parse(lead.created_at), sentByLead.get(lead.lead_id) ?? new Map(), now);
    if (!step) continue;

    const review = reviewByLead.get(lead.lead_id) ?? null;
    const track: Track = review || lead.discovery_state === "technical_review" ? "assessment" : "landing";
    const stage = [review?.stage, lead.stage].find(isStage) ?? null;
    const summary = track === "assessment" && review && step.id !== "day1" ? await reviewSummary(review) : null;
    const email = cadenceEmail(step.id, track, {
      firstName: String(lead.first_name ?? "").trim().split(/\s+/)[0] || "there",
      role: review?.role ?? lead.role ?? null,
      stage,
      summary,
      unsubscribeUrl: `${SITE}/unsubscribe?token=${lead.cadence_token}`,
    });
    if (hasTodo(email)) {
      skipped.push({ lead_id: lead.lead_id, step: step.id, reason: "draft copy ([TODO] in the text)" });
      continue;
    }

    // Claimed before sending: the unique (lead_id, step) stops a second send.
    const { error: claimError } = await db()
      .from("lead_emails")
      .insert({ lead_id: lead.lead_id, step: step.id, track, subject: email.subject });
    if (claimError) {
      if (claimError.code !== "23505") failed.push({ lead_id: lead.lead_id, step: step.id, error: claimError.message });
      continue;
    }

    const result = await sendEmail({ to: lead.email, subject: email.subject, html: email.html }).catch((err) => ({
      error: { message: err?.message ?? String(err) },
    }));
    if (result?.error) {
      await db().from("lead_emails").delete().eq("lead_id", lead.lead_id).eq("step", step.id);
      failed.push({ lead_id: lead.lead_id, step: step.id, error: result.error.message });
      continue;
    }
    sent.push({ lead_id: lead.lead_id, step: step.id });
  }

  if (failed.length > 0) console.error("[lead-cadence] failed", failed);
  return json({ testMode: TEST_MODE, candidates: leads.length, sent, skipped, failed });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The lead stops the cadence from the link in an email. Every lead with that
// email stops, so a newer one doesn't start it again.
async function unsubscribe(req: Request): Promise<Response> {
  const { token } = await req.json().catch(() => ({}));
  if (typeof token !== "string" || !UUID.test(token)) return json({ error: "Invalid link" }, 400);

  const { data: lead, error } = await db().from("leads").select("lead_id, email").eq("cadence_token", token).maybeSingle();
  if (error) throw new Error(error.message);
  if (!lead) return json({ error: "Invalid link" }, 404);

  const stop = { cadence_stopped_at: new Date().toISOString(), cadence_stopped_by: "unsubscribed" };
  const { error: updateError } = lead.email
    ? await db().from("leads").update(stop).ilike("email", lead.email.replace(/([\\%_])/g, "\\$1")).is("cadence_stopped_at", null)
    : await db().from("leads").update(stop).eq("lead_id", lead.lead_id);
  if (updateError) throw new Error(updateError.message);
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const path = new URL(req.url).pathname;
    if (path.endsWith("/unsubscribe")) return await unsubscribe(req);
    if (path.endsWith("/preview")) return await preview(req, json);
    return await run();
  } catch (err) {
    console.error("[lead-cadence]", err);
    return json({ error: err?.message ?? String(err) }, 500);
  }
});
