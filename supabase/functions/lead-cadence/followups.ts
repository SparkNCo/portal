// @ts-nocheck
// SPA-783: who is in the follow-up cadence, and sending one of its emails.
// Shared by the scheduled run (index.ts) and the admin's list in Insights →
// Leads (lead/adminFollowups.ts).
import { supabase } from "../client.ts";
import { sendEmail } from "../lib/mailer.ts";
import { followupHtml } from "./templates.ts";

// While true, only leads whose email belongs to a portal user with
// sla_alerts = true are in the cadence (docs/LEAD_EMAIL_CADENCE.md).
export const TEST_MODE = true;

export const DAY = 86_400_000;
// Leads older than this aren't looked at.
const MAX_AGE_DAYS = 90;
const CHUNK = 200;

export const db = () => supabase.schema("marketing");
const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export async function rowsIn(table: string, columns: string, column: string, values: string[]) {
  const unique = [...new Set(values.filter(Boolean))];
  const rows = [];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await db().from(table).select(columns).in(column, unique.slice(i, i + CHUNK));
    if (error) throw new Error(`marketing.${table}: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
}

// The emails the cadence may write to in test mode: portal users with
// sla_alerts on (the same flag as the urgent-ticket emails).
async function testRecipients(): Promise<Set<string>> {
  const { data, error } = await supabase.schema("portal").from("users").select("email").eq("sla_alerts", true);
  if (error) throw new Error(`portal.users: ${error.message}`);
  return new Set((data ?? []).map((u) => lower(u.email)).filter(Boolean));
}

// The leads in the cadence right now: eligible, not stopped or unsubscribed,
// and with no call booked on any lead with their email. When one email has
// several leads (the assessment makes one per run), only the newest is in, with
// all of them in `lead_ids`: the cadence is per email, so it goes on from what
// the older ones already got.
export async function activeLeads(): Promise<any[]> {
  const { data: candidates, error } = await db()
    .from("leads")
    .select("lead_id, created_at, first_name, last_name, email, company, discovery_state, cadence_token")
    .eq("cadence_eligible", true)
    .is("cadence_stopped_at", null)
    .not("email", "is", null)
    .gte("created_at", new Date(Date.now() - MAX_AGE_DAYS * DAY).toISOString())
    .order("created_at", { ascending: false });
  if (error) throw new Error(`marketing.leads: ${error.message}`);

  const sameEmail = await rowsIn("leads", "lead_id, email, booking_status", "email", (candidates ?? []).map((l) => l.email));
  const booked = new Set(sameEmail.filter((l) => l.booking_status === "confirmed").map((l) => lower(l.email)));
  const allowed = TEST_MODE ? await testRecipients() : null;

  const idsByEmail = new Map<string, Set<string>>();
  for (const l of [...(candidates ?? []), ...sameEmail]) {
    const email = lower(l.email);
    idsByEmail.set(email, (idsByEmail.get(email) ?? new Set()).add(l.lead_id));
  }

  const seen = new Set<string>();
  return (candidates ?? [])
    .filter((l) => {
      const email = lower(l.email);
      if (!email || booked.has(email) || seen.has(email)) return false;
      if (allowed && !allowed.has(email)) return false;
      seen.add(email);
      return true;
    })
    .map((l) => ({ ...l, lead_ids: [...idsByEmail.get(lower(l.email))!] }));
}

// Which rows of followup_cadence_meta a lead follows. A new source needs its
// own rows there and a way to tell its leads apart here.
export const intakeOf = (lead: any, reviewed: boolean): string =>
  reviewed || lead.discovery_state === "technical_review" ? "assessment" : "landing";

// Sends an approved email. It's marked as sent before sending, so two runs
// can't both send it, and what goes out is the text as it was at that moment.
// If sending fails it goes back to waiting for approval, with the error.
// Null: it wasn't there to send (already sent, not approved, or not due yet).
export async function sendFollowup(
  id: string,
  lead: { email: string; cadence_token: string },
  onlyIfDue = true,
): Promise<{ sentAt: string } | { error: string } | null> {
  const sentAt = new Date().toISOString();
  let claim = db()
    .from("followup_emails")
    .update({ status: "sent", sent_at: sentAt, send_error: null, updated_at: sentAt })
    .eq("id", id)
    .eq("status", "approved");
  if (onlyIfDue) claim = claim.lte("scheduled_at", sentAt);
  const { data: email, error } = await claim.select("subject, body, resource, booking_link").maybeSingle();
  if (error) return { error: error.message };
  if (!email) return null;

  let message: string | null = null;
  try {
    const html = followupHtml(email, lead.cadence_token);
    const result = await sendEmail({ to: lead.email, subject: email.subject, html });
    message = result?.error?.message ?? null;
  } catch (err) {
    message = err?.message ?? String(err);
  }
  if (message === null) return { sentAt };

  const { error: undoError } = await db()
    .from("followup_emails")
    .update({
      status: "pending",
      sent_at: null,
      approved_at: null,
      approved_by: null,
      send_error: message,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (undoError) console.error("[lead-cadence] couldn't undo a failed send", id, undoError.message);
  return { error: message };
}
