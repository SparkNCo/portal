// @ts-nocheck
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { sendEmail } from "../lib/mailer.ts";
import { reminderEmail, type ReminderKind } from "../lead-reminders/templates.ts";
import { db, intakeOf } from "../lead-cadence/followups.ts";
import { leadSnapshot } from "../lead-cadence/facts.ts";
import { writeEmail } from "../lead-cadence/generate.ts";
import { followupHtml } from "../lead-cadence/templates.ts";

// Sends test emails to `to` (required): a plain "It works" through SMTP, or
// samples of the lead emails. No lead or booking is touched, and they go
// through the same sender as the real ones.
//   ?template=lead-reminders   the 3 call reminders (SPA-411), with invented data
//   ?template=lead-cadence     the 5 follow-ups (SPA-783), written by the AI now
//                              from what the leads with that email told us.
//                              &intake=landing|assessment picks the steps;
//                              without it, the ones their newest lead follows.
//                              &steps=3 or &steps=3,4 writes only those, for
//                              when all five don't fit in the time limit.
const REMINDER_KINDS: ReminderKind[] = ["24h", "3h", "10m"];
const SAMPLE_REMINDER = {
  firstName: "Santi",
  localTime: "3:00 PM EST",
  meetingUrl: "https://app.cal.com/video/sample",
  rescheduleUrl: "https://cal.com/reschedule/sample",
};
// Resend takes 2 requests per second.
const SEND_GAP_MS = 600;

type Sample = { step: string; subject: string; html: string };

function samplesFor(template: string): Sample[] | null {
  if (template === "lead-reminders") {
    return REMINDER_KINDS.map((kind) => {
      const { subject, html } = reminderEmail(kind, SAMPLE_REMINDER);
      return { step: kind, subject: `${subject} [Sample ${kind}]`, html };
    });
  }
  return null;
}

async function sendSamples(to: string, samples: Sample[]) {
  const sent: string[] = [];
  const failed: { step: string; error: string }[] = [];
  for (const { step, subject, html } of samples) {
    if (sent.length + failed.length > 0) await new Promise((resolve) => setTimeout(resolve, SEND_GAP_MS));
    const result = await sendEmail({ to, subject, html });
    if (result.error) failed.push({ step, error: result.error.message });
    else sent.push(step);
  }
  return { success: failed.length === 0, to, sent, failed };
}

// The unsubscribe page answers "Invalid link" to it, so a test can't stop a
// real cadence.
const SAMPLE_TOKEN = "00000000-0000-0000-0000-000000000000";

// The steps their newest lead follows. Without leads, the form's.
async function intakeFor(email: string): Promise<string> {
  const { data: leads, error } = await db()
    .from("leads")
    .select("lead_id, discovery_state")
    .ilike("email", email.replace(/([\\%_])/g, "\\$1"))
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`marketing.leads: ${error.message}`);
  if (!leads?.length) return "landing";
  const { data: reviews, error: reviewsError } = await db()
    .from("technical_reviews")
    .select("lead_id")
    .eq("lead_id", leads[0].lead_id)
    .limit(1);
  if (reviewsError) throw new Error(`marketing.technical_reviews: ${reviewsError.message}`);
  return intakeOf(leads[0], !!reviews?.length);
}

// The whole cadence at once, without waiting, approval or saving anything.
// Each email goes out as soon as it's written, and the next one gets the ones
// before it, like in the real run (only those of this same call). It stops at
// the first that fails.
async function sendCadence(to: string, wantedIntake: string | null, wantedSteps: string | null) {
  const intake = wantedIntake ?? (await intakeFor(to));
  const { data: metas, error } = await db()
    .from("followup_cadence_meta")
    .select("id, order, delay, content, required_resources, intake")
    .eq("intake", intake)
    .order("order", { ascending: true });
  if (error) throw new Error(`marketing.followup_cadence_meta: ${error.message}`);
  if (!metas?.length) return { success: false, to, intake, sent: [], error: `No steps for intake "${intake}"` };
  const wanted = wantedSteps?.split(",").map((step) => Number(step.trim()));
  const unknown = wanted?.some((step) => !metas.some((meta) => meta.order === step));
  if (unknown) {
    return { success: false, to, intake, sent: [], error: `Use steps from ${metas.map((meta) => meta.order).join(", ")}, e.g. steps=3,4` };
  }

  const snapshot = await leadSnapshot(to);
  const firstName = String(snapshot.name ?? "").trim().split(/\s+/)[0] || "there";
  const previous: { subject: string; body: string }[] = [];
  const sent: { step: number; subject: string; resource: string | null; note: string | null }[] = [];
  for (const meta of metas.filter((m) => !wanted || wanted.includes(m.order))) {
    try {
      const email = await writeEmail(meta, firstName, snapshot, previous);
      const result = await sendEmail({
        to,
        subject: `${email.subject} [Test ${meta.order}/${metas.length}]`,
        html: followupHtml(email, SAMPLE_TOKEN),
      });
      if (result.error) throw new Error(result.error.message);
      previous.push(email);
      sent.push({ step: meta.order, subject: email.subject, resource: email.resource?.url ?? null, note: email.note });
    } catch (err) {
      return { success: false, to, intake, sent, failed: { step: meta.order, error: err?.message ?? String(err) } };
    }
  }
  return { success: true, to, intake, sent };
}

// The anon key is enough to call this, so it only writes to portal users:
// nobody can use it to email strangers.
async function canReceive(to: string): Promise<boolean> {
  const { data, error } = await supabase
    .schema("portal")
    .from("users")
    .select("email")
    .ilike("email", to.replace(/([\\%_])/g, "\\$1"))
    .limit(1);
  if (error) throw new Error(`portal.users: ${error.message}`);
  return !!data?.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const to = url.searchParams.get("to")?.trim();
    if (!to) {
      return new Response(JSON.stringify({ success: false, error: "Add ?to= with the email of a portal user" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!(await canReceive(to))) {
      return new Response(JSON.stringify({ success: false, error: "`to` must be the email of a portal user" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const template = url.searchParams.get("template");
    if (template === "lead-cadence") {
      const body = await sendCadence(to, url.searchParams.get("intake"), url.searchParams.get("steps"));
      return new Response(JSON.stringify(body), {
        status: body.success ? 200 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (template) {
      const samples = samplesFor(template);
      const body = samples
        ? await sendSamples(to, samples)
        : { success: false, error: "Use template=lead-reminders or template=lead-cadence" };
      return new Response(JSON.stringify(body), {
        status: !samples ? 400 : body.success ? 200 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const result = await sendEmail({
      to,
      subject: "SMTP fallback test — Spark/Co Portal",
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.5;">
          <h2>It works 📬</h2>
          <p>This email was sent via the nodemailer/Gmail SMTP fallback (lib/mailer.ts), not Resend.</p>
          <p style="margin-top:20px; font-size:12px; color:#666;">Sent at ${new Date().toISOString()}</p>
        </div>
      `,
      provider: "smtp",
    });

    if (result.error) {
      return new Response(JSON.stringify({ success: false, error: result.error }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true, to, id: result.data?.id }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[test-smtp-email]", error);
    return new Response(JSON.stringify({ success: false, error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
