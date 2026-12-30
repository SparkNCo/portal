// @ts-nocheck
// POST /lead/admin-cadence { lead_id, stop } — Admin → Insights → Leads
// (SPA-783): stop or resume a lead's nurture email cadence
// (lead-cadence function). Admins only. It applies to every lead with that
// email, since the cadence goes to the newest one: a newer lead shouldn't
// start it again.
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { corsHeaders } from "../utils/headers.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const escapeIlike = (value: string) => value.replace(/([\\%_])/g, "\\$1");

export async function adminCadenceRoute(req: Request): Promise<Response> {
  try {
    const caller = await resolveCaller(req, "portal");
    if (!caller) return json({ error: "Unauthorized" }, 401);
    if (caller.role !== "admin") return json({ error: "Admins only" }, 403);

    const { lead_id, stop } = await req.json().catch(() => ({}));
    if (typeof lead_id !== "string" || !lead_id || typeof stop !== "boolean") {
      return json({ error: "lead_id and stop (true or false) are required" }, 400);
    }

    const db = supabase.schema("marketing");
    const { data: lead, error } = await db.from("leads").select("lead_id, email").eq("lead_id", lead_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!lead) return json({ error: "Lead not found" }, 404);

    // Someone who unsubscribed can't be put back in: marketing email law
    // (CAN-SPAM, CASL) requires honoring the opt-out.
    if (!stop) {
      let unsubscribed = db.from("leads").select("lead_id").eq("cadence_stopped_by", "unsubscribed").limit(1);
      unsubscribed = lead.email ? unsubscribed.ilike("email", escapeIlike(lead.email)) : unsubscribed.eq("lead_id", lead.lead_id);
      const { data: optedOut, error: optOutError } = await unsubscribed;
      if (optOutError) throw new Error(optOutError.message);
      if (optedOut?.length) return json({ error: "This lead unsubscribed, so the emails can't be resumed." }, 409);
    }

    const changes = stop
      ? { cadence_stopped_at: new Date().toISOString(), cadence_stopped_by: caller.email ?? "admin" }
      : { cadence_stopped_at: null, cadence_stopped_by: null };
    let query = db.from("leads").update(changes);
    query = lead.email ? query.ilike("email", escapeIlike(lead.email)) : query.eq("lead_id", lead.lead_id);
    // Stopping leaves an earlier stop (and who did it) as it was.
    if (stop) query = query.is("cadence_stopped_at", null);
    const { error: updateError } = await query;
    if (updateError) throw new Error(updateError.message);

    return json({ lead_id, stopped: stop, ...changes });
  } catch (err) {
    console.error("[lead/admin-cadence]", err);
    return json({ error: String(err?.message ?? err) }, 500);
  }
}
