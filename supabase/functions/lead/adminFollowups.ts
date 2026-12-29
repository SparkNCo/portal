// @ts-nocheck
// Admin → Insights → Leads (SPA-783): the follow-up emails waiting to go out.
// Admins only.
//
//   GET  /lead/admin-followups   every unsent email of the leads still in the
//                                cadence, the next to go out first
//   POST /lead/admin-followups   { id, action, subject?, body?, scheduled_at? }
//     save      keeps the changes; an approved email stays approved
//     approve   keeps the changes and lets it go out at its time
//     send_now  keeps the changes and sends it right away
//
// Only the text and the time can change: the links come from lead-cadence.
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { corsHeaders } from "../utils/headers.ts";
import { brandSpark, titleCaseSubject } from "../lib/emailCopy.ts";
import { TEST_MODE, activeLeads, rowsIn, sendFollowup } from "../lead-cadence/followups.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const table = () => supabase.schema("marketing").from("followup_emails");
const ACTIONS = ["save", "approve", "send_now"];

async function listFollowups(): Promise<Response> {
  const leads = await activeLeads();
  const emails = await rowsIn(
    "followup_emails",
    "id, lead_id, meta_id, step, intake, subject, body, resource, booking_link, note, send_error, status, scheduled_at, approved_at, approved_by, updated_at",
    "lead_id",
    leads.map((l) => l.lead_id),
  );
  const { data: metas, error } = await supabase.schema("marketing").from("followup_cadence_meta").select("id, content");
  if (error) throw new Error(`marketing.followup_cadence_meta: ${error.message}`);
  const leadById = new Map(leads.map((l) => [l.lead_id, l]));
  const contentById = new Map((metas ?? []).map((m) => [m.id, m.content]));

  const followups = emails
    .filter((e) => e.status !== "sent")
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
    .map(({ meta_id, ...e }) => {
      const lead = leadById.get(e.lead_id);
      return {
        ...e,
        about: contentById.get(meta_id) ?? null,
        lead: { first_name: lead.first_name, last_name: lead.last_name, email: lead.email, company: lead.company },
      };
    });
  return json({ followups, testMode: TEST_MODE });
}

async function changeFollowup(req: Request, admin: string): Promise<Response> {
  const { id, action, subject, body, scheduled_at } = await req.json().catch(() => ({}));
  if (typeof id !== "string" || !ACTIONS.includes(action)) {
    return json({ error: `id and action (${ACTIONS.join(", ")}) are required` }, 400);
  }

  const { data: email, error } = await table().select("lead_id, status, scheduled_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!email) return json({ error: "Email not found" }, 404);
  if (email.status === "sent") return json({ error: "This email was already sent." }, 409);

  const now = Date.now();
  const changes: Record<string, unknown> = { updated_at: new Date(now).toISOString() };
  if (subject !== undefined) {
    const text = typeof subject === "string" ? subject.replace(/\s+/g, " ").trim() : "";
    if (!text) return json({ error: "The subject can't be empty." }, 400);
    changes.subject = titleCaseSubject(brandSpark(text));
  }
  if (body !== undefined) {
    const text = typeof body === "string" ? body.trim() : "";
    if (!text) return json({ error: "The email can't be empty." }, 400);
    changes.body = text;
  }
  if (action !== "send_now") {
    if (scheduled_at !== undefined) {
      const at = typeof scheduled_at === "string" ? Date.parse(scheduled_at) : NaN;
      if (!(at > now)) return json({ error: "The scheduled time must be in the future." }, 400);
      changes.scheduled_at = new Date(at).toISOString();
    } else if (action === "approve" && Date.parse(email.scheduled_at) <= now) {
      return json({ error: "Its time already passed: pick a new one, or send it now." }, 400);
    }
  }

  // Stopped, unsubscribed or booked a call since the page was loaded.
  const lead = (await activeLeads()).find((l) => l.lead_id === email.lead_id);
  if (!lead) return json({ error: "This lead isn't in the cadence anymore, so the email won't go out." }, 409);

  if (action !== "save") {
    Object.assign(changes, {
      status: "approved",
      approved_at: new Date(now).toISOString(),
      approved_by: admin,
      send_error: null,
    });
  }
  // Not if a run sent it in the meantime.
  const { data: saved, error: updateError } = await table().update(changes).eq("id", id).neq("status", "sent").select("id");
  if (updateError) throw new Error(updateError.message);
  if (!saved?.length) return json({ error: "This email was already sent." }, 409);

  if (action === "send_now") {
    const result = await sendFollowup(id, lead, false);
    if (result && "error" in result) return json({ error: `Couldn't send it: ${result.error}` }, 502);
  }
  return json({ id });
}

export async function adminFollowupsRoute(req: Request): Promise<Response> {
  try {
    const caller = await resolveCaller(req, "portal");
    if (!caller) return json({ error: "Unauthorized" }, 401);
    if (caller.role !== "admin") return json({ error: "Admins only" }, 403);
    return req.method === "GET" ? await listFollowups() : await changeFollowup(req, caller.email);
  } catch (err) {
    console.error("[lead/admin-followups]", err);
    return json({ error: String(err?.message ?? err) }, 500);
  }
}
