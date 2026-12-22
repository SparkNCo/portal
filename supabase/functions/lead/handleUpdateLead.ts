// @ts-nocheck
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { LeadUpdateSchema } from "./zod.ts";
import { withStarterFeatures } from "./starterFeatures.ts";
import { sendConsultEmailIfNeeded } from "./sendConsultEmail.ts";

export async function handleUpdateLead(req: Request) {
  const body = await req.json();

  const parsed = LeadUpdateSchema.safeParse(body);

  if (!parsed.success) {
    return new Response(JSON.stringify({ error: parsed.error.flatten() }), {
      status: 400,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  }

  const { id, lead_id, ...updates } = parsed.data;

  let existingQuery = supabase.schema("marketing").from("leads").select("email");
  if (id) existingQuery = existingQuery.eq("id", id);
  else if (lead_id) existingQuery = existingQuery.eq("lead_id", lead_id);
  const { data: existing, error: existingError } = await existingQuery.single();
  if (existingError) throw existingError;

  let query = supabase.schema("marketing").from("leads").update(updates);

  if (id) {
    query = query.eq("id", id);
  } else if (lead_id) {
    query = query.eq("lead_id", lead_id);
  }

  const { data, error } = await query.select().single();

  if (error) throw error;

  const withFeatures = await withStarterFeatures(data, parsed.data);
  const lead = await sendConsultEmailIfNeeded(withFeatures, existing?.email);

  return new Response(JSON.stringify(lead), {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}
