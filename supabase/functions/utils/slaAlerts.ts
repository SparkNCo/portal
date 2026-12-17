// @ts-nocheck
// SPA-652 (SLA): an urgent ticket created in the portal, in any initiative,
// emails everyone with portal.users.sla_alerts = true (whatever their role;
// set per user in the database). The customer must get a response within 24
// hours of the ticket's creation, and the email says by when.
//
// Best-effort: a failure here is logged and never blocks creating the ticket.
import { supabase } from "../client.ts";
import { sendEmail } from "../lib/mailer.ts";

const SCHEMA = "portal";
const RESPONSE_WINDOW_HOURS = 24;

export type UrgentTicket = {
  id: string;
  identifier?: string | null;
  url?: string | null;
  title: string;
  description?: string | null;
  // When the ticket system created it; now when it didn't say.
  createdAt?: string | null;
  projectName?: string | null;
};

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

// "Dec 17, 2026, 14:05 UTC": one time zone for everyone who gets it.
const formatUtc = (date: Date) =>
  `${date.toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })} UTC`;

function displayName(user: { firstName?: string | null; lastName?: string | null; userName?: string | null } | null, email: string) {
  const full = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
  return full || user?.userName || email;
}

function row(label: string, valueHtml: string) {
  return `
    <tr>
      <td style="padding:6px 12px 6px 0;color:#666;vertical-align:top;white-space:nowrap;">${label}</td>
      <td style="padding:6px 0;color:#000;vertical-align:top;">${valueHtml}</td>
    </tr>`;
}

function urgentTicketHtml(args: {
  ticket: UrgentTicket;
  initiativeName: string;
  creator: string;
  createdAt: Date;
  respondBy: Date;
}) {
  const { ticket, initiativeName, creator, createdAt, respondBy } = args;
  const code = ticket.identifier ? `${escapeHtml(ticket.identifier)} · ` : "";
  const description = ticket.description?.trim()
    ? `<div style="white-space:pre-wrap;">${escapeHtml(ticket.description.trim())}</div>`
    : `<span style="color:#666;">No description</span>`;
  const link = ticket.url
    ? `<p style="margin:24px 0 0;text-align:center;">
         <a href="${escapeHtml(ticket.url)}" style="background-color:#000;color:#fff;padding:10px 16px;border-radius:4px;text-decoration:none;">Open the ticket</a>
       </p>`
    : "";

  return `
<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Urgent ticket created</title>
  </head>
  <body style="background-color:#ffffff;margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
      Urgent ticket in ${escapeHtml(initiativeName)}: respond to the customer by ${formatUtc(respondBy)}.
    </div>
    <table width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding:40px 8px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border:1px solid #eaeaea;border-radius:6px;padding:20px;">
            <tr>
              <td style="text-align:center;padding-bottom:16px;">
                <h1 style="font-size:24px;font-weight:400;margin:0;color:#000;">Urgent ticket created</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 16px;background-color:#fff4e5;border:1px solid #f5a623;border-radius:4px;font-size:16px;line-height:24px;color:#000;">
                A response must be sent to the customer within ${RESPONSE_WINDOW_HOURS} hours:
                <strong>by ${formatUtc(respondBy)}</strong>.
              </td>
            </tr>
            <tr>
              <td style="padding-top:16px;">
                <table cellpadding="0" cellspacing="0" style="font-size:16px;line-height:24px;">
                  ${row("Ticket", `${code}<strong>${escapeHtml(ticket.title)}</strong>`)}
                  ${row("Initiative", escapeHtml(initiativeName))}
                  ${row("Project", escapeHtml(ticket.projectName || "No project"))}
                  ${row("Created by", escapeHtml(creator))}
                  ${row("Created at", formatUtc(createdAt))}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding-top:16px;font-size:16px;line-height:24px;color:#000;">
                <p style="margin:0 0 6px;color:#666;">Description</p>
                ${description}
                ${link}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function notifyUrgentTicket(args: {
  ticket: UrgentTicket;
  initiativeName: string;
  // Who created it in the portal.
  createdByEmail?: string | null;
}): Promise<void> {
  try {
    const { data: recipients, error } = await supabase
      .schema(SCHEMA)
      .from("users")
      .select("email")
      .eq("sla_alerts", true);
    if (error) throw new Error(error.message);
    const to = [...new Set((recipients ?? []).map((r) => r.email).filter(Boolean))];
    if (to.length === 0) {
      console.warn("[slaAlerts] urgent ticket created, but no user has sla_alerts on");
      return;
    }

    let creator = "Unknown";
    if (args.createdByEmail) {
      const { data: user } = await supabase
        .schema(SCHEMA)
        .from("users")
        .select("firstName, lastName, userName")
        .eq("email", args.createdByEmail)
        .maybeSingle();
      const name = displayName(user, args.createdByEmail);
      creator = name === args.createdByEmail ? name : `${name} (${args.createdByEmail})`;
    }

    const parsed = args.ticket.createdAt ? new Date(args.ticket.createdAt) : new Date();
    const createdAt = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const respondBy = new Date(createdAt.getTime() + RESPONSE_WINDOW_HOURS * 60 * 60 * 1000);

    const code = args.ticket.identifier ? `${args.ticket.identifier} ` : "";
    const { error: sendError } = await sendEmail({
      to,
      subject: `Urgent ticket ${code}in ${args.initiativeName}: respond within ${RESPONSE_WINDOW_HOURS}h`,
      html: urgentTicketHtml({ ticket: args.ticket, initiativeName: args.initiativeName, creator, createdAt, respondBy }),
    });
    if (sendError) throw new Error(sendError.message);
  } catch (err) {
    console.error("[slaAlerts] urgent ticket email failed (non-fatal):", err);
  }
}

export const isUrgent = (priority: unknown) => String(priority ?? "").trim().toLowerCase() === "urgent";
