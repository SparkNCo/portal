// @ts-nocheck
// SPA-783: how a follow-up email looks. The text comes from the AI and the
// admin (marketing.followup_emails); the links, the signature and the footer
// are added here. Same look as the call reminders (lead-reminders/templates.ts).
import { SITE, type Resource } from "./resources.ts";

const BOOKING_URL = "https://cal.com/kabir-malkani-glnivq/discovery";

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// The shell of lead-reminders/templates.ts: dark header with the spark/co
// wordmark, orange rule, white card, orange button. Rows are <p>s (or blocks)
// stacked inside the card.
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

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${inner}</table>`;

const p = (html: string) =>
  `<p style="margin:0 0 12px;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:${C.text};">${html}</p>`;
const a = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="color:${C.text};text-decoration:underline;">${escapeHtml(label)}</a>`;
const button = (url: string, label: string) =>
  `<p style="margin:18px 0 22px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${C.orange};color:#111111;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(label)}</a></p>`;

function layout(subject: string, preview: string, rows: string[], unsubscribeUrl: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
${table(
  `<tr><td align="center" style="padding:32px 12px">
  ${table(
    `
    <tr><td style="background:${C.dark};padding:28px 40px">
      <p style="margin:0;font-family:${FONT};font-size:26px;font-weight:700;letter-spacing:-.5px;color:${C.cream}">spark<span style="color:${C.orange}">/</span>co</p>
    </td></tr>
    <tr><td style="height:6px;background:${C.orange};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:32px 40px 22px">${rows.join("\n")}</td></tr>
    <tr><td style="padding:24px 40px 32px;border-top:1px solid ${C.line}">
      <p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:18px;color:${C.muted}">You're getting this because you reached out to Spark/Co.<br>${a(unsubscribeUrl, "Unsubscribe")} from these emails.</p>
    </td></tr>`,
    `max-width:600px;background:${C.card}`,
  )}
  </td></tr>`,
  `background:${C.page}`,
)}
</body></html>`;
}

// Kinds that aren't here get no link: the source of a benchmark figure is only
// for the admin to check, in Insights.
const LINK_LABEL: Record<string, string> = { blogs: "Read the article", "case-studies": "Read the case study" };

export function followupHtml(
  email: { subject: string; body: string; resource: Resource | null; booking_link: boolean },
  cadenceToken: string,
): string {
  const paragraphs = email.body.split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean);
  const { resource } = email;
  const rows = [
    ...paragraphs.map((text) => p(escapeHtml(text).replaceAll("\n", "<br />"))),
    ...(resource && LINK_LABEL[resource.kind] ? [p(`${LINK_LABEL[resource.kind]}: ${a(resource.url, resource.title)}`)] : []),
    ...(email.booking_link ? [button(BOOKING_URL, "Book a call")] : []),
    p("<strong>Kabir</strong>"),
  ];
  // The inbox preview: the first paragraph after the greeting.
  return layout(email.subject, paragraphs[1] ?? paragraphs[0] ?? "", rows, `${SITE}/unsubscribe?token=${cadenceToken}`);
}
