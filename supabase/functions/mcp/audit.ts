// @ts-nocheck
// The audit log (SPA-623): one portal.mcp_tool_calls row per tools/call,
// success or failure, so we can tell a client who did what through Claude.
// Written after the answer is ready, from the request and the answer; the
// arguments are kept only as a hash (auditRecord.ts).
import { supabase } from "../client.ts";
import { bearerToken } from "../lib/authorize.ts";
import { hashInput, oauthClientId, outcomeOf } from "./auditRecord.ts";
import type { CallNote } from "./tools.ts";

type Message = { id?: string | number; method?: string; params?: { name?: unknown; arguments?: unknown } };

// The tools/call messages in a request (one, or several in a batch).
export const toolCalls = (body: unknown): Message[] =>
  (Array.isArray(body) ? body : [body]).filter((m: Message) => m?.method === "tools/call" && m.id != null);

// Never fails the request: a row that can't be written is logged instead.
export async function writeAudit(
  req: Request,
  callerId: string,
  calls: Message[],
  answer: unknown,
  notes: Map<string | number, CallNote>,
  requestMs: number,
) {
  try {
    const answers = new Map(
      (Array.isArray(answer) ? answer : [answer]).filter((a) => a?.id != null).map((a) => [a.id, a]),
    );
    const clientId = oauthClientId(bearerToken(req));
    const rows = await Promise.all(calls.map(async (call) => {
      const note = notes.get(call.id);
      return {
        user_id: callerId,
        customer_id: note?.customerId ?? null,
        client_id: clientId,
        tool: String(call.params?.name ?? "").slice(0, 200) || "(none)",
        input_hash: await hashInput(call.params?.arguments),
        outcome: outcomeOf(answers.get(call.id) ?? null),
        // The tool's own time; the request's when the tool never ran (an
        // unknown tool, arguments the SDK refused).
        duration_ms: note?.ms ?? requestMs,
      };
    }));
    const { error } = await supabase.schema("portal").from("mcp_tool_calls").insert(rows);
    if (error) console.error("[mcp audit] insert failed:", error.message);
  } catch (err) {
    console.error("[mcp audit] failed:", err);
  }
}
