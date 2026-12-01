// Same shell as the assessment passcode email in technical-review/report.ts:
// colors, type, header, footer, and the orange button.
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

const esc = (s: unknown) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${inner}</table>`;

const block = (inner: string, padding = "0 40px 32px") => `<tr><td style="padding:${padding}">${inner}</td></tr>`;

const p = (html: string, style = "") =>
  `<p style="margin:0 0 10px;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:${C.text};${style}">${html}</p>`;

export const ASSESSMENT_LINK_SUBJECT = "Finish your Spark/Co Assessment";

export function assessmentLinkEmail(args: { name: string; link: string }) {
  const greeting = args.name.trim() ? `Hi ${esc(args.name.trim())},` : "Hi there,";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<title>Finish your Spark/Co Assessment</title></head>
<body style="margin:0;padding:0;background:${C.page}">
${table(
  `<tr><td align="center" style="padding:32px 12px">
  ${table(
    `
    <tr><td style="background:${C.dark};padding:28px 40px">
      <p style="margin:0;font-family:${FONT};font-size:26px;font-weight:700;letter-spacing:-.5px;color:${C.cream}">spark<span style="color:${C.orange}">/</span>co</p>
      <p style="margin:6px 0 0;font-family:${FONT};font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#bdb6ad">Your assessment</p>
    </td></tr>
    <tr><td style="height:6px;background:${C.orange};font-size:0;line-height:0">&nbsp;</td></tr>
    ${block(
      `${p(greeting, "margin-top:4px")}${p("Your assessment is started and saved on that device. You can come back to finish it.")}
      <p style="margin:18px 0 0"><a href="${esc(args.link)}" style="display:inline-block;background:${C.orange};color:#111111;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:700;text-decoration:none">Continue your assessment</a></p>
      <p style="margin:14px 0 0;font-family:${BODY_FONT};font-size:13px;line-height:20px;word-break:break-all"><a href="${esc(args.link)}" style="color:${C.muted};text-decoration:underline">${esc(args.link)}</a></p>`,
      "32px 40px 32px",
    )}
    <tr><td style="padding:24px 40px 32px;border-top:1px solid ${C.line}">
      <p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:18px;color:${C.muted}">We don't share your answers with anyone. We use them only to tailor your report and our follow-up.<br>Spark/Co</p>
    </td></tr>`,
    `max-width:600px;background:${C.card}`,
  )}
  </td></tr>`,
  `background:${C.page}`,
)}
</body></html>`;
  return { subject: ASSESSMENT_LINK_SUBJECT, html };
}
