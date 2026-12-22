// @ts-nocheck
// Review helper: send one HTML email through Resend. Not for the marketing
// site or the portal. Callers must present the service role key; the anon
// key is not enough, because this accepts any destination and body.
import { sendEmail } from "../lib/mailer.ts";
import { serveWithCors } from "../utils/serve.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });

function bearer(req: Request) {
  const header = req.headers.get("Authorization") ?? "";
  return header.replace(/^Bearer\s+/i, "").trim();
}

function jwtRole(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const padded = payload.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (payload.length % 4)) % 4);
    return JSON.parse(atob(padded))?.role ?? null;
  } catch {
    return null;
  }
}

function isServiceRole(req: Request) {
  const token = bearer(req);
  const apikey = (req.headers.get("apikey") ?? "").trim();
  // Gateway already verified the JWT; only the service role may send arbitrary mail.
  if (jwtRole(token) === "service_role" || jwtRole(apikey) === "service_role") return true;

  const candidates = [
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    Deno.env.get("SUPABASE_SERVICE_KEY"),
    Deno.env.get("SERVICE_ROLE_KEY"),
  ].map((value) => value?.trim()).filter(Boolean);
  return candidates.some((service) => token === service || apikey === service);
}

serveWithCors("test-email", async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isServiceRole(req)) return json({ error: "Unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  const destination = String(body.destination ?? body.to ?? "").trim();
  const html = String(body.body ?? body.html ?? "");
  const subject = String(body.subject ?? "").trim();

  if (!destination || !html || !subject) {
    return json({ error: "destination, body, and subject are required" }, 400);
  }

  const { data, error } = await sendEmail({
    to: destination,
    subject,
    html,
    provider: "resend",
  });
  if (error) {
    console.error("[test-email] send failed:", error);
    return json({ error: error.message ?? "Send failed" }, 502);
  }
  return json({ ok: true, id: data?.id ?? null });
});
