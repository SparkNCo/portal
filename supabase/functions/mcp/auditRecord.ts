// What the audit log keeps of a tool call (SPA-623): never the arguments
// themselves, only a hash of them, and the outcome read from the answer. No
// imports, so it's unit-tested from Node (tests/unit/mcp-audit.spec.ts).

// Keys by UTF-16 code units, the same on every machine. Not localeCompare:
// its order depends on the locale, and a different order is a different hash.
function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// The same arguments in any key order give the same text, so the same call
// always gives the same hash.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => byCodeUnits(a, b));
    const members = entries.map(([k, v]) => JSON.stringify(k) + ":" + canonicalJson(v));
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

// SHA-256 of the arguments, hex. Lets us tell whether two calls had the same
// arguments, or check one we're shown, without keeping what they were.
export async function hashInput(args: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(args ?? {}));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The outcome of one tools/call, from its JSON-RPC answer:
//   "ok"; a tool error's own code ("rate_limited", "forbidden", "not_found",
//   "invalid_input", "internal"); "invalid_input" when the SDK refused the
//   arguments; "unknown_tool"; "error" for anything else.
export function outcomeOf(answer: unknown): string {
  const message = answer as {
    error?: { code?: number; message?: string };
    result?: { isError?: boolean; structuredContent?: { error?: { code?: unknown } }; content?: { text?: string }[] };
  } | null;
  if (!message) return "error";
  if (message.error) {
    const text = message.error.message ?? "";
    if (/not found/i.test(text)) return "unknown_tool";
    if (message.error.code === -32602) return "invalid_input";
    return "error";
  }
  const result = message.result;
  if (!result?.isError) return "ok";
  const code = result.structuredContent?.error?.code;
  if (typeof code === "string" && code) return code;
  const text = result.content?.map((c) => c.text ?? "").join(" ") ?? "";
  if (/input validation/i.test(text)) return "invalid_input";
  if (/not found/i.test(text)) return "unknown_tool";
  return "error";
}

// The OAuth app behind a token (the `client_id` claim Supabase Auth's OAuth
// server puts in the tokens it issues), or null for a plain portal session.
// The token is already verified by then; this only reads it.
export function oauthClientId(token: string): string | null {
  try {
    const payload = token.split(".")[1] ?? "";
    const json = atob(payload.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const claim = (JSON.parse(json) as { client_id?: unknown }).client_id;
    return typeof claim === "string" && claim ? claim : null;
  } catch {
    return null;
  }
}
