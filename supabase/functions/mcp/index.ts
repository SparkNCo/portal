// The portal's MCP server (SPA-619): MCP clients (Claude, Cursor, MCP
// Inspector) list and call the portal's tools here. Streamable HTTP,
// stateless: every POST is a whole exchange, with a new server and transport,
// so no session outlives a request.
//
// Every call needs a portal user's token; clients without one are sent to
// sign in with OAuth (SPA-620, oauth.ts). So the gateway doesn't check JWTs
// for this function (verify_jwt = false): its own 401 doesn't tell the
// client where to sign in. The token is checked here instead.
//
// Only customers and stakeholders, each limited to their own initiatives
// (SPA-621, lib/authorize.ts); everyone else gets a readable 403. Each sees
// only the tools their role may use (toolAccess.ts). And only clients with
// the MCP switched on (customers.mcp_enabled, SPA-626); the rest get a 403.
//
// Tool calls are rate limited per user (tools.ts) and each one, success or
// failure, writes an audit row without its arguments (SPA-623, audit.ts).
//
// Tried locally on the Docker Supabase. See docs/MCP_FLOWS.md.
import { McpServer } from "npm:@modelcontextprotocol/sdk@1.32.2/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "npm:@modelcontextprotocol/sdk@1.32.2/server/webStandardStreamableHttp.js";
import { AuthorizeError, authorize } from "../lib/authorizeCaller.ts";
import { type CallNote, registerTool, type ServerContext, type ToolDefinition } from "./tools.ts";
import { toolCalls, writeAudit } from "./audit.ts";
import { MCP_NOT_ENABLED_MESSAGE, MCP_ROLES, toolsForRole, withMcpEnabledInitiatives } from "./toolAccess.ts";
import { METADATA_PATH, protectedResourceMetadata, wwwAuthenticate } from "./oauth.ts";
import { whoami } from "./handlers/whoami.ts";
import { listMyInitiatives } from "./handlers/list-my-initiatives.ts";

export { listMyInitiatives, whoami };
export { initiativeFor, ToolError } from "./tools.ts";

// Every tool the server offers. A new tool: its handler in handlers/ (with
// the roles that may use it), its input schema in schemas/, and a line here.
export const TOOLS: ToolDefinition[] = [whoami, listMyInitiatives];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-protocol-version, www-authenticate",
};

// Errors outside a tool (bad JSON, wrong method, a crash) as JSON-RPC errors,
// the shape every MCP client reads.
const rpcError = (status: number, code: number, message: string) =>
  Response.json(
    { jsonrpc: "2.0", error: { code, message }, id: null },
    { status, headers: corsHeaders },
  );

const withCors = (res: Response) => {
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(corsHeaders)) headers.set(key, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};

function createServer(context: ServerContext) {
  const server = new McpServer({ name: "spark-portal", version: "0.1.0" });
  for (const tool of toolsForRole(TOOLS, context.caller.role)) registerTool(server, tool, context);
  return server;
}

// What the request asks for, for the log: "tools/call whoami", "tools/list".
const describe = (body: unknown) =>
  (Array.isArray(body) ? body : [body])
    .map((m: any) => [m?.method, m?.params?.name].filter(Boolean).join(" "))
    .join(", ");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Where to sign in (oauth.ts). Public: clients read it before they have a
  // token.
  if (req.method === "GET" && new URL(req.url).pathname.endsWith(METADATA_PATH)) {
    return Response.json(protectedResourceMetadata(), { headers: corsHeaders });
  }

  // Stateless: nothing to stream to (GET) or close (DELETE) between requests.
  if (req.method !== "POST") return rpcError(405, -32000, "Method not allowed");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return rpcError(400, -32700, "Parse error: the body isn't JSON");
  }

  const started = Date.now();
  try {
    let caller: ServerContext["caller"];
    try {
      ({ caller } = await authorize(req, { roles: MCP_ROLES }));
    } catch (err) {
      if (!(err instanceof AuthorizeError)) throw err;
      console.log("[mcp]", { request: describe(body), caller: null, status: err.status, denied: err.code, ms: Date.now() - started });
      // No portal user behind the token (none, expired, or only the anon
      // key): 401, which tells the client where to sign in. Signed in but not
      // allowed (a developer or admin, an account not set up): 403 with the
      // reason, which the client shows; signing in again wouldn't help.
      const headers = err.status === 401
        ? { ...corsHeaders, "WWW-Authenticate": wwwAuthenticate(err.tokenSent) }
        : corsHeaders;
      return Response.json(
        { jsonrpc: "2.0", error: { code: err.status === 401 ? -32001 : -32003, message: err.message }, id: null },
        { status: err.status, headers },
      );
    }
    // Per customer (SPA-626): only clients with customers.mcp_enabled, and
    // only their initiatives. A signed-in user whose client hasn't got it
    // gets a readable 403, like the ones above.
    const enabled = withMcpEnabledInitiatives(caller);
    if (!enabled) {
      console.log("[mcp]", { request: describe(body), caller: caller.id, status: 403, denied: "not_enabled", ms: Date.now() - started });
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32003, message: MCP_NOT_ENABLED_MESSAGE }, id: null },
        { status: 403, headers: corsHeaders },
      );
    }
    caller = enabled;
    const notes = new Map<string | number, CallNote>();
    const server = createServer({ caller, notes });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      // One JSON answer per request instead of an SSE stream.
      enableJsonResponse: true,
    });
    await server.connect(transport);

    const res = await transport.handleRequest(req, { parsedBody: body });
    const ms = Date.now() - started;
    console.log("[mcp]", { request: describe(body), caller: caller.id, status: res.status, ms });

    const calls = toolCalls(body);
    if (calls.length > 0) {
      // The answer is one JSON body (enableJsonResponse); read a copy of it.
      const answer = await res.clone().json().catch(() => null);
      await writeAudit(req, caller.id, calls, answer, notes, ms);
    }
    return withCors(res);
  } catch (err) {
    console.error("[mcp] request failed:", describe(body), err);
    return rpcError(500, -32603, "Internal error");
  }
});
