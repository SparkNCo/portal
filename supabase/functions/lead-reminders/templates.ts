// @ts-nocheck
// SPA-411: the three reminder emails a lead gets before their discovery call,
// worded as in the ticket. Same look as the welcome email leads already get
// (confirm-consult/WelcomeProposalTemplateHtml.ts): a bordered card with the
// logo, 14px black text, a black button, signed by Kabir.

export type ReminderKind = "24h" | "3h" | "10m";

export type ReminderFields = {
  firstName: string;
  // "3:00 PM EST", in the lead's time zone.
  localTime: string;
  meetingUrl: string;
  rescheduleUrl: string;
};

const LOGO_URL = "https://ozybsusoollnomaaxkcy.supabase.co/storage/v1/object/public/assets/emailLogo.png";

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const TEXT = "font-size:14px;line-height:24px;color:#000;padding-bottom:12px;";

const paragraph = (html: string) => `<tr><td style="${TEXT}">${html}</td></tr>`;

const textLink = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="color:#000;text-decoration:underline;">${escapeHtml(label)}</a>`;

function button(url: string, label: string): string {
  return `<tr>
  <td align="center" style="padding:24px 0;">
    <a href="${escapeHtml(url)}" style="background-color:#000;color:#fff;padding:10px 16px;border-radius:4px;text-decoration:none;font-size:14px;display:inline-block;">${escapeHtml(label)}</a>
  </td>
</tr>`;
}

function layout(title: string, preview: string, rows: string[]): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="background-color:#ffffff;margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
    <table width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding:40px 8px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="max-width:465px;border:1px solid #eaeaea;border-radius:6px;padding:20px;">
            <tr>
              <td style="padding:26px 0;" align="center">
                <img src="${LOGO_URL}" alt="Spark/Co" width="80" style="display:block;margin:0 auto;" />
              </td>
            </tr>
            ${rows.join("\n")}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

// The meeting link as a button, and spelled out under it for clients that
// hide buttons.
function meetingRows(url: string): string[] {
  if (!url) return [];
  return [button(url, "Join the call"), paragraph(`Video link: ${textLink(url, url)}`)];
}

export function reminderEmail(kind: ReminderKind, f: ReminderFields): { subject: string; html: string } {
  const hey = paragraph(`Hey ${escapeHtml(f.firstName)},`);
  const time = `<span style="font-weight:600">${escapeHtml(f.localTime)}</span>`;

  if (kind === "24h") {
    const subject = "Reminder: our call tomorrow";
    return {
      subject,
      html: layout(subject, `Our call is tomorrow at ${f.localTime}.`, [
        hey,
        paragraph(`Quick reminder about our call tomorrow at ${time}.`),
        ...meetingRows(f.meetingUrl),
        paragraph(`If you need to move it, you can ${textLink(f.rescheduleUrl, "reschedule here")}.`),
        paragraph("Talk soon,<br /><strong>Kabir</strong>"),
      ]),
    };
  }

  if (kind === "3h") {
    const subject = `Our call today at ${f.localTime}`;
    return {
      subject,
      html: layout(subject, `We're meeting today at ${f.localTime}.`, [
        hey,
        paragraph(`Reminder that we're meeting today at ${time}.`),
        ...meetingRows(f.meetingUrl),
        paragraph("<strong>Kabir</strong>"),
      ]),
    };
  }

  const subject = "Starting shortly";
  return {
    subject,
    html: layout(subject, "We're starting in a few minutes.", [
      hey,
      paragraph("We're starting in a few minutes."),
      ...meetingRows(f.meetingUrl),
      paragraph("<strong>Kabir</strong>"),
    ]),
  };
}
