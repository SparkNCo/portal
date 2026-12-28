// @ts-nocheck
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { sendEmail } from "../lib/mailer.ts";
import { isTrack, sampleEmails } from "../lead-cadence/samples.ts";
import { reminderEmail, type ReminderKind } from "../lead-reminders/templates.ts";

// Sends test emails to `to` (required): a plain "It works" through SMTP, or
// samples of the lead emails, with invented data. No lead or booking is
// touched, and they go through the same sender as the real ones.
//   ?template=lead-reminders               the 3 call reminders (SPA-411)
//   ?template=lead-cadence&track=…         the 5 nurture emails (SPA-783),
//                                          assessment (default) or landing;
//                                          &highlight=true marks the AI parts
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

function samplesFor(template: string, track: string, highlight: boolean): Sample[] | null {
  if (template === "lead-reminders") {
    return REMINDER_KINDS.map((kind) => {
      const { subject, html } = reminderEmail(kind, SAMPLE_REMINDER);
      return { step: kind, subject: `${subject} [Sample ${kind}]`, html };
    });
  }
  if (template === "lead-cadence" && isTrack(track)) return sampleEmails(track, highlight);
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

    if (template) {
      const samples = samplesFor(
        template,
        url.searchParams.get("track") ?? "assessment",
        url.searchParams.get("highlight") === "true",
      );
      const body = samples
        ? await sendSamples(to, samples)
        : { success: false, error: "Use template=lead-reminders, or template=lead-cadence with track=assessment or landing" };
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
