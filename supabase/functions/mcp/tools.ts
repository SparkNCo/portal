// What every MCP tool shares (SPA-619): its definition, how it fails, and its
// log line. A Portal Tools ticket adds a handler (handlers/) and its input
// schema (schemas/), then lists it in TOOLS in index.ts; nothing here changes.
import type { McpServer } from "npm:@modelcontextprotocol/sdk@1.32.2/server/mcp.js";
import type { z } from "npm:zod@3.25.76";
import { type AuthorizedCaller, findInitiative, type Initiative } from "../lib/authorize.ts";
import { consumeRateLimit, describeRetryAfter } from "../lib/rateLimit.ts";
import type { McpRole } from "./toolAccess.ts";

// Who's calling: a customer or stakeholder, already checked
// (lib/authorize.ts, SPA-621), with the initiatives they can access.
// `onInitiative` is how initiativeFor tells the audit log (SPA-623) which
// initiative the call worked on; handlers don't use it.
export type ToolContext = {
  caller: AuthorizedCaller;
  onInitiative?: (initiative: Initiative) => void;
};

// What index.ts needs, per tools/call (by JSON-RPC id), to write its audit
// row: the initiative it worked on and how long the tool took.
export type CallNote = { customerId: string | null; ms: number };
export type ServerContext = { caller: AuthorizedCaller; notes: Map<string | number, CallNote> };

// Per user, across all their tools and apps (SPA-623): an agent can call
// tools quickly, and tools reach Linear, OpenAI and Stripe. Fixed windows on
// Upstash Redis (lib/rateLimit.ts); if Redis is down, calls go through.
export const RATE_LIMITS = [
  { name: "minute", limit: 30, windowSeconds: 60 },
  { name: "hour", limit: 300, windowSeconds: 3600 },
] as const;

export type ToolDefinition<Input extends z.ZodTypeAny = z.ZodTypeAny> = {
  name: string;
  title: string;
  description: string;
  // Zod: the SDK checks the arguments against it before the handler runs, and
  // answers an invalid call itself.
  inputSchema: Input;
  // Who may use it. Required, so every new tool decides: tools/list only
  // offers a tool to these roles (toolAccess.ts), e.g. billing tools to
  // customers only.
  roles: readonly McpRole[];
  // A method, not a function property: TOOLS can then hold tools with
  // different input types.
  handler(input: z.infer<Input>, context: ToolContext): Promise<unknown>;
};

export type ToolErrorCode = "forbidden" | "not_found" | "invalid_input" | "rate_limited" | "internal";

// Thrown by a handler to fail with a code the client can act on. Anything
// else thrown is logged and answered as `internal`, without its message.
export class ToolError extends Error {
  constructor(readonly code: ToolErrorCode, message: string) {
    super(message);
  }
}

// The initiative a tool works on: the one its `initiative` argument names (by
// name or linear_slug, ignoring case), which must be one of the caller's; or,
// when it names none, the caller's default (a customer's own, a
// stakeholder's first assignment).
export function initiativeFor({ caller, onInitiative }: ToolContext, ref?: string | null): Initiative {
  const initiative = ref == null || ref.trim() === ""
    ? caller.defaultInitiative
    : findInitiative(caller.initiatives, ref);
  if (!initiative) {
    throw new ToolError(
      "forbidden",
      `You don't have access to "${ref!.trim()}". Your initiatives: ${caller.initiatives.map((i) => i.name).join(", ")}.`,
    );
  }
  onInitiative?.(initiative);
  return initiative;
}

// Counts the call against each limit; a ToolError once one is used up.
async function checkRateLimit(caller: AuthorizedCaller) {
  for (const { name, limit, windowSeconds } of RATE_LIMITS) {
    const { allowed, retryAfterSeconds } = await consumeRateLimit(`mcp:${caller.id}:${name}`, limit, windowSeconds);
    if (!allowed) {
      throw new ToolError(
        "rate_limited",
        `Too many tool calls: the limit is ${limit} per ${name}. Try again ${describeRetryAfter(retryAfterSeconds)}.`,
      );
    }
  }
}

// Every tool answers the same way: its result as JSON (text for clients that
// only read text, structuredContent for the rest), or { error: { code,
// message } } with isError.
const ok = (result: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(result) }],
  structuredContent: result as Record<string, unknown>,
});

const fail = (code: ToolErrorCode, message: string) => {
  const error = { error: { code, message } };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(error) }],
    structuredContent: error,
  };
};

export function registerTool(server: McpServer, tool: ToolDefinition, { caller, notes }: ServerContext) {
  server.registerTool(
    tool.name,
    { title: tool.title, description: tool.description, inputSchema: tool.inputSchema },
    async (input: unknown, extra: { requestId: string | number }) => {
      const started = Date.now();
      const note: CallNote = { customerId: null, ms: 0 };
      notes.set(extra.requestId, note);
      const log = (outcome: string) => {
        note.ms = Date.now() - started;
        console.log("[mcp tool]", { tool: tool.name, caller: caller.id, outcome, ms: note.ms });
      };
      const context: ToolContext = { caller, onInitiative: (i) => (note.customerId = i.customerId) };

      try {
        await checkRateLimit(caller);
        const result = await tool.handler(input, context);
        log("ok");
        return ok(result);
      } catch (err) {
        if (err instanceof ToolError) {
          log(err.code);
          return fail(err.code, err.message);
        }
        console.error(`[mcp tool] ${tool.name} failed:`, err);
        log("internal");
        return fail("internal", "Something went wrong. Please try again.");
      }
    },
  );
}
