// @ts-nocheck
// SPA-783: the follow-up emails for leads who haven't booked a call.
//
//   POST /lead-cadence               the run, every 15 minutes (pg_cron,
//                                    migration 20261229120000_followup_cadence.sql)
//   POST /lead-cadence/unsubscribe   { token }: the lead stops it, from the
//                                    marketing site's /unsubscribe page
//
// Each run sends the emails an admin approved whose time has come, then
// writes the next one (generate.ts) for every lead with none waiting. That
// draft waits in Insights → Leads: without approval it's never sent.
// The steps are the rows of marketing.followup_cadence_meta; who gets them,
// and TEST_MODE, are in followups.ts. More in docs/LEAD_EMAIL_CADENCE.md.
import { corsHeaders } from "../utils/headers.ts";
import { AiBusyError, aiEnabled } from "../lib/aiClient.ts";
import { DAY, TEST_MODE, activeLeads, db, intakeOf, rowsIn, sendFollowup } from "./followups.ts";
import { leadSnapshot } from "./facts.ts";
import { writeEmail, type Meta } from "./generate.ts";

const HOUR = 3_600_000;
// Time to finish the assessment (or book a call) before a new lead's first
// draft, also when the same person already got some emails.
const FIRST_DRAFT_AFTER = 2 * HOUR;
// A lead who never got the first email doesn't start weeks later.
const CATCH_UP_DAYS = 2;
// No new draft is started after this: the rest wait for the next run.
const DRAFTING_BUDGET_MS = 60_000;
// Resend takes 2 requests per second.
const SEND_GAP_MS = 600;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// The step to write next and when it should go out, or null if there's none
// (all sent, the lead just came in, or it's too late for the first).
// `emails`: the ones sent to that email address, from any of its leads.
export function nextStep(createdAt: number, emails: { step: number; sent_at: string }[], metas: Meta[], now: number) {
  if (now - createdAt < FIRST_DRAFT_AFTER) return null;
  const lastStep = Math.max(0, ...emails.map((e) => e.step));
  const meta = metas.filter((m) => m.order > lastStep).sort((a, b) => a.order - b.order)[0];
  if (!meta) return null;
  const started = emails.length > 0;
  const at = (started ? Math.max(...emails.map((e) => Date.parse(e.sent_at))) : createdAt) + meta.delay * DAY;
  if (!started && now - at > CATCH_UP_DAYS * DAY) return null;
  // Already past: a day from now, so there's time to review it.
  return { meta, scheduledAt: new Date(at > now ? at : now + DAY).toISOString() };
}

async function run(): Promise<Response> {
  const started = Date.now();
  const leads = await activeLeads();
  const emails = await rowsIn(
    "followup_emails",
    "id, lead_id, step, subject, body, status, scheduled_at, sent_at",
    "lead_id",
    leads.flatMap((l) => l.lead_ids),
  );
  const leadById = new Map(leads.map((l) => [l.lead_id, l]));

  const sent: { lead_id: string; step: number }[] = [];
  const drafted: { lead_id: string; step: number }[] = [];
  const failed: { lead_id: string; step: number; error: string }[] = [];

  // 1. Send what's approved and due. Not what an older lead of the same person
  // left waiting: a new one replaces it below.
  const due = emails.filter((e) => leadById.has(e.lead_id) && e.status === "approved" && Date.parse(e.scheduled_at) <= started);
  for (const [i, email] of due.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, SEND_GAP_MS));
    const result = await sendFollowup(email.id, leadById.get(email.lead_id));
    if (!result) continue;
    if ("error" in result) {
      failed.push({ lead_id: email.lead_id, step: email.step, error: result.error });
      continue;
    }
    email.status = "sent";
    email.sent_at = result.sentAt;
    sent.push({ lead_id: email.lead_id, step: email.step });
  }

  // 2. Write the next one for the leads with none waiting.
  const free = leads.filter((l) => !emails.some((e) => e.lead_id === l.lead_id && e.status !== "sent"));
  if (free.length > 0 && aiEnabled()) {
    const { data: metas, error } = await db()
      .from("followup_cadence_meta")
      .select("id, order, delay, content, required_resources, intake");
    if (error) throw new Error(`marketing.followup_cadence_meta: ${error.message}`);
    // Only to know which steps they follow (intakeOf).
    const reviews = await rowsIn("technical_reviews", "lead_id", "lead_id", free.map((l) => l.lead_id));
    const reviewed = new Set(reviews.map((r) => r.lead_id));

    for (const lead of free) {
      if (Date.now() - started > DRAFTING_BUDGET_MS) break;
      const intake = intakeOf(lead, reviewed.has(lead.lead_id));
      const theirs = emails.filter((e) => lead.lead_ids.includes(e.lead_id));
      const previous = theirs.filter((e) => e.status === "sent").sort((a, b) => a.sent_at.localeCompare(b.sent_at));
      const next = nextStep(Date.parse(lead.created_at), previous, (metas ?? []).filter((m) => m.intake === intake), Date.now());
      if (!next) continue;
      const step = next.meta.order;
      try {
        const firstName = String(lead.first_name ?? "").trim().split(/\s+/)[0] || "there";
        const draft = await writeEmail(next.meta, firstName, await leadSnapshot(lead.email), previous);
        const replaced = theirs.filter((e) => e.status !== "sent").map((e) => e.id);
        if (replaced.length > 0) {
          const { error: deleteError } = await db().from("followup_emails").delete().in("id", replaced).neq("status", "sent");
          if (deleteError) throw new Error(deleteError.message);
        }
        const { error: insertError } = await db()
          .from("followup_emails")
          .insert({ ...draft, lead_id: lead.lead_id, meta_id: next.meta.id, step, intake, scheduled_at: next.scheduledAt });
        // 23505: another run wrote it first.
        if (insertError && insertError.code !== "23505") throw new Error(insertError.message);
        if (!insertError) drafted.push({ lead_id: lead.lead_id, step });
      } catch (err) {
        failed.push({ lead_id: lead.lead_id, step, error: err?.message ?? String(err) });
        // The next run tries again.
        if (err instanceof AiBusyError) break;
      }
    }
  }

  if (failed.length > 0) console.error("[lead-cadence] failed", failed);
  return json({ testMode: TEST_MODE, aiEnabled: aiEnabled(), candidates: leads.length, sent, drafted, failed });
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
    return await run();
  } catch (err) {
    console.error("[lead-cadence]", err);
    return json({ error: err?.message ?? String(err) }, 500);
  }
});
