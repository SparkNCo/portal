// @ts-nocheck
// SPA-411: the three reminder emails a lead gets before their discovery call,
// worded as in the ticket. Same shell as the assessment emails
// (email-assessment-link/email.ts, technical-review/report.ts): dark header
// with the spark/co wordmark, orange rule, white card, orange button, footer.
// Signed by Kabir.

export type ReminderKind = "24h" | "3h" | "10m";

export type ReminderFields = {
  firstName: string;
  // "3:00 PM EST", in the lead's time zone.
  localTime: string;
  meetingUrl: string;
  rescheduleUrl: string;
};

const C = {
  page: "#f4f1ec",
  card: "#ffffff",
  dark: "#111111",
  cream: "#f7f4f0",
  orange: "#f78035",
  text: "#1a1a1a",
  muted: "#6b6b6b",
  line: "#ece7e0",
};
const FONT = "'Space Grotesk', Arial, Helvetica, sans-serif";
const BODY_FONT = "'Nunito Sans', Arial, Helvetica, sans-serif";

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${inner}</table>`;

const paragraph = (html: string, style = "") =>
  `<p style="margin:0 0 10px;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:${C.text};${style}">${html}</p>`;

const textLink = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="color:${C.text};text-decoration:underline;">${escapeHtml(label)}</a>`;

function button(url: string, label: string): string {
  return `<p style="margin:18px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:${C.orange};color:#111111;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(label)}</a></p>`;
}

function layout(title: string, preview: string, rows: string[]): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
${table(
  `<tr><td align="center" style="padding:32px 12px">
  ${table(
    `
    <tr><td style="background:${C.dark};padding:28px 40px">
      <p style="margin:0;font-family:${FONT};font-size:26px;font-weight:700;letter-spacing:-.5px;color:${C.cream}">spark<span style="color:${C.orange}">/</span>co</p>
      <p style="margin:6px 0 0;font-family:${FONT};font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#bdb6ad">Your discovery call</p>
    </td></tr>
    <tr><td style="height:6px;background:${C.orange};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:32px 40px 32px">${rows.join("\n")}</td></tr>
    <tr><td style="padding:24px 40px 32px;border-top:1px solid ${C.line}">
      <p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:18px;color:${C.muted}">You're getting this because you booked a call with Spark/Co.<br>Spark/Co</p>
    </td></tr>`,
    `max-width:600px;background:${C.card}`,
  )}
  </td></tr>`,
  `background:${C.page}`,
)}
</body></html>`;
}

// The meeting link as a button, and spelled out under it for clients that
// hide buttons.
function meetingRows(url: string): string[] {
  if (!url) return [];
  return [
    button(url, "Join the call"),
    `<p style="margin:14px 0 18px;font-family:${BODY_FONT};font-size:13px;line-height:20px;word-break:break-all;color:${C.muted}">Video link: <a href="${escapeHtml(url)}" style="color:${C.muted};text-decoration:underline">${escapeHtml(url)}</a></p>`,
  ];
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
