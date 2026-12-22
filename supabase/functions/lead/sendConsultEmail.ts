// @ts-nocheck
// Sends the consult email the first time a lead has an email. A mail failure
// must not fail the lead request: the row is already saved.
import { supabase } from "../client.ts";
import { sendEmail } from "../lib/mailer.ts";
import { leadConsultEmail, leadDisplayName } from "../email-assessment-link/email.ts";

const hasEmail = (value: unknown) => typeof value === "string" && value.trim().length > 0;

export async function sendConsultEmailIfNeeded(lead, previousEmail?: unknown) {
  if (!lead || lead.email_sent) return lead;
  if (!hasEmail(lead.email)) return lead;
  if (hasEmail(previousEmail)) return lead;

  const mail = leadConsultEmail({ name: leadDisplayName(lead) });
  try {
    const { error } = await sendEmail({
      to: String(lead.email).trim(),
      subject: mail.subject,
      html: mail.html,
    });
    if (error) {
      console.error("[lead] consult email failed:", error);
      return lead;
    }
  } catch (err) {
    console.error("[lead] consult email failed:", err);
    return lead;
  }

  const sentAt = new Date().toISOString();
  let query = supabase.schema("marketing").from("leads").update({
    email_sent: true,
    email_sent_at: sentAt,
  });
  if (lead.lead_id) query = query.eq("lead_id", lead.lead_id);
  else query = query.eq("id", lead.id);

  const { data, error } = await query.select().single();
  if (error) {
    console.error("[lead] failed to mark consult email sent:", error);
    return { ...lead, email_sent: true, email_sent_at: sentAt };
  }
  return data ?? { ...lead, email_sent: true, email_sent_at: sentAt };
}
