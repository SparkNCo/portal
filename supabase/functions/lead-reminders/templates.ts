// @ts-nocheck
// SPA-411: the three reminder emails a lead gets before their discovery call,
// worded as in the ticket. Plain and short, signed by Kabir.

export type ReminderKind = "24h" | "3h" | "10m";

export type ReminderFields = {
  firstName: string;
  // "3:00 PM EST", in the lead's time zone.
  localTime: string;
  meetingUrl: string;
  rescheduleUrl: string;
};

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const link = (url: string) => `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;

function layout(paragraphs: string[]): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${p}</p>`).join("");
  return `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1D1A16">${body}</body></html>`;
}

export function reminderEmail(kind: ReminderKind, f: ReminderFields): { subject: string; html: string } {
  const hey = `Hey ${escapeHtml(f.firstName)},`;
  const time = escapeHtml(f.localTime);
  if (kind === "24h") {
    return {
      subject: "Reminder: our call tomorrow",
      html: layout([
        hey,
        `Quick reminder about our call tomorrow at ${time}.`,
        `Here's the video link: ${link(f.meetingUrl)}`,
        `If you need to move it, you can reschedule here: ${link(f.rescheduleUrl)}`,
        "Talk soon,<br>Kabir",
      ]),
    };
  }
  if (kind === "3h") {
    return {
      subject: `Our call today at ${f.localTime}`,
      html: layout([hey, `Reminder that we're meeting today at ${time}.`, `Video link: ${link(f.meetingUrl)}`, "Kabir"]),
    };
  }
  return {
    subject: "Starting shortly",
    html: layout([hey, `We're starting in a few minutes. Here's the link: ${link(f.meetingUrl)}`, "Kabir"]),
  };
}
