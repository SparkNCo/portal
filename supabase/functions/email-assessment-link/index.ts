// @ts-nocheck
// Public, same as technical-review: the marketing site calls this with the
// anon key (apikey + Authorization: Bearer <anon key>) right after it creates
// the assessment lead. Sends one email. Does not create a user or touch the lead.
// Gateway JWT verification accepts that anon key (verify_jwt = true).
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { sendEmail } from "../lib/mailer.ts";
import { serveWithCors } from "../utils/serve.ts";
import { assessmentLinkEmail } from "./email.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });
const bad = () => json({ error: "Invalid request" }, 400);

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

const BodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(200),
  link: z.string().trim().min(1).max(2048).refine(isAbsoluteHttpUrl),
});

serveWithCors("email-assessment-link", async (req) => {
  if (req.method !== "POST") return bad();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return bad();
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return bad();

  const { email, name, link } = parsed.data;
  const mail = assessmentLinkEmail({ name, link });
  const { error } = await sendEmail({ to: email, subject: mail.subject, html: mail.html });
  if (error) {
    console.error("[email-assessment-link] send failed:", error);
    return json({ error: "We couldn't send the email. Please try again." }, 502);
  }
  return json({ ok: true });
});
