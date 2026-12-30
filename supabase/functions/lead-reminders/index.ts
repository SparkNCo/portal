// @ts-nocheck
// SPA-411: reminder emails before a lead's discovery call: 24 hours, 3 hours
// and 10 minutes before it. pg_cron calls this every 5 minutes
// (migration 20261221120000_lead_call_reminders.sql).
//
// cal.com is the source of truth for when the call is: each run lists the
// upcoming bookings there, so a call the lead rescheduled is reminded at its
// new time (the lead row is updated and its reminders start over) and one
// they canceled isn't reminded at all (it's no longer upcoming).
//
// Each reminder goes once: its *_sent_at column is claimed before sending,
// so two runs at once can't both send it.
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { sendEmail } from "../lib/mailer.ts";
import { reminderEmail, type ReminderKind } from "./templates.ts";

const CAL_BASE = "https://api.cal.com/v2";
const DEFAULT_TIME_ZONE = "America/Toronto";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// When each one goes, by the time left before the call (min < left <= max).
// The cron runs every 5 minutes, so each window is wider than that. A call
// booked after a window passed doesn't get that reminder ("tomorrow" would
// be wrong a few hours before it).
const REMINDERS: { kind: ReminderKind; column: string; min: number; max: number }[] = [
  { kind: "24h", column: "reminder_24h_sent_at", min: 20 * HOUR, max: 24 * HOUR },
  { kind: "3h", column: "reminder_3h_sent_at", min: 30 * MINUTE, max: 3 * HOUR },
  { kind: "10m", column: "reminder_10m_sent_at", min: 0, max: 12 * MINUTE },
];

const LEAD_COLUMNS =
  "lead_id, first_name, email, booking_uid, time_zone, formatted_date, scheduling_url, reminder_24h_sent_at, reminder_3h_sent_at, reminder_10m_sent_at";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

// The account's bookings that start in the next 25 hours and aren't canceled.
async function upcomingBookings(now: Date): Promise<any[]> {
  const params = new URLSearchParams({
    status: "upcoming",
    afterStart: now.toISOString(),
    beforeEnd: new Date(now.getTime() + 25 * HOUR).toISOString(),
    take: "100",
  });
  const res = await fetch(`${CAL_BASE}/bookings?${params}`, {
    headers: { Authorization: `Bearer ${Deno.env.get("CAL_KEY")}`, "cal-api-version": "2024-08-13" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`cal.com bookings: ${res.status} ${JSON.stringify(body?.error ?? body)}`);
  }
  return (body?.data ?? []).filter((b: any) => b?.uid && b?.start && b?.status !== "cancelled" && b?.status !== "rejected");
}

// The leads those bookings are for: by the booking's uid, or by the
// attendee's email (a rescheduled booking has a new uid).
async function leadsFor(bookings: any[]): Promise<any[]> {
  const uids = bookings.map((b) => b.uid);
  const emails = [...new Set(bookings.flatMap((b) => (b.attendees ?? []).map((a: any) => a.email).filter(Boolean)))];
  const queries = [
    supabase.schema("marketing").from("leads").select(LEAD_COLUMNS).eq("booking_status", "confirmed").in("booking_uid", uids),
  ];
  if (emails.length > 0) {
    queries.push(supabase.schema("marketing").from("leads").select(LEAD_COLUMNS).eq("booking_status", "confirmed").in("email", emails));
  }
  const results = await Promise.all(queries);
  const byId = new Map<string, any>();
  for (const { data, error } of results) {
    if (error) throw new Error(error.message);
    for (const lead of data ?? []) byId.set(lead.lead_id, lead);
  }
  return [...byId.values()];
}

function leadForBooking(booking: any, leads: any[], upcomingUids: Set<string>) {
  const byUid = leads.find((l) => l.booking_uid === booking.uid);
  if (byUid) return byUid;
  const emails = new Set((booking.attendees ?? []).map((a: any) => lower(a.email)));
  // Not one whose own booking is still upcoming (that's another call).
  return leads.find((l) => emails.has(lower(l.email)) && !(l.booking_uid && upcomingUids.has(l.booking_uid))) ?? null;
}

// The lead row follows cal.com: its booking's uid and start. A new start
// (rescheduled) means its reminders go again, for the new time.
async function syncLead(lead: any, booking: any) {
  const start = new Date(booking.start).toISOString();
  const moved = !lead.formatted_date || new Date(lead.formatted_date).getTime() !== new Date(start).getTime();
  if (lead.booking_uid === booking.uid && !moved) return lead;

  const update: Record<string, unknown> = { booking_uid: booking.uid, formatted_date: start };
  if (moved) {
    for (const r of REMINDERS) update[r.column] = null;
  }
  const { error } = await supabase.schema("marketing").from("leads").update(update).eq("lead_id", lead.lead_id);
  if (error) throw new Error(error.message);
  return { ...lead, ...update };
}

function localTime(start: Date, timeZone: string): string {
  const format = (tz: string) =>
    new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }).format(start);
  try {
    return format(timeZone);
  } catch {
    return format(DEFAULT_TIME_ZONE);
  }
}

// Claims the reminder (sets its column) and sends it; gives the claim back
// when sending fails, so the next run tries again.
async function sendReminder(lead: any, booking: any, reminder: (typeof REMINDERS)[number]): Promise<boolean> {
  const { data: claimed, error } = await supabase
    .schema("marketing")
    .from("leads")
    .update({ [reminder.column]: new Date().toISOString() })
    .eq("lead_id", lead.lead_id)
    .is(reminder.column, null)
    .select("lead_id");
  if (error) throw new Error(error.message);
  if (!claimed?.length) return false;

  const attendee = (booking.attendees ?? []).find((a: any) => lower(a.email) === lower(lead.email)) ?? booking.attendees?.[0];
  const firstName = String(lead.first_name ?? attendee?.name ?? "").trim().split(/\s+/)[0] || "there";
  const timeZone = attendee?.timeZone || lead.time_zone || DEFAULT_TIME_ZONE;
  const { subject, html } = reminderEmail(reminder.kind, {
    firstName,
    localTime: localTime(new Date(booking.start), timeZone),
    meetingUrl: booking.meetingUrl || booking.location || lead.scheduling_url || "",
    rescheduleUrl: `https://cal.com/reschedule/${booking.uid}`,
  });

  const result = await sendEmail({ to: lead.email, subject, html });
  if (result?.error) {
    await supabase.schema("marketing").from("leads").update({ [reminder.column]: null }).eq("lead_id", lead.lead_id);
    throw new Error(result.error.message);
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const now = new Date();
  const sent: { lead_id: string; kind: ReminderKind }[] = [];
  const failed: { lead_id: string; error: string }[] = [];
  try {
    const bookings = await upcomingBookings(now);
    if (bookings.length === 0) return json({ bookings: 0, sent, failed });

    const leads = await leadsFor(bookings);
    const upcomingUids = new Set(bookings.map((b) => b.uid));

    for (const booking of bookings) {
      const match = leadForBooking(booking, leads, upcomingUids);
      if (!match?.email) continue;
      try {
        const lead = await syncLead(match, booking);
        const left = new Date(booking.start).getTime() - now.getTime();
        const reminder = REMINDERS.find((r) => left > r.min && left <= r.max);
        if (!reminder || lead[reminder.column]) continue;
        if (await sendReminder(lead, booking, reminder)) {
          sent.push({ lead_id: lead.lead_id, kind: reminder.kind });
        }
      } catch (err) {
        console.error("[lead-reminders] lead failed", match.lead_id, err);
        failed.push({ lead_id: match.lead_id, error: err?.message ?? String(err) });
      }
    }
    return json({ bookings: bookings.length, sent, failed });
  } catch (err) {
    console.error("[lead-reminders] run failed", err);
    return json({ error: err?.message ?? String(err), sent, failed }, 500);
  }
});
