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
// Tried locally on the Docker Supabase. See docs/MCP_FLOWS.md.
import { McpServer } from "npm:@modelcontextprotocol/sdk@1.32.2/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "npm:@modelcontextprotocol/sdk@1.32.2/server/webStandardStreamableHttp.js";
import { resolveCaller } from "../users/resolveCaller.ts";
import { registerTool, type ToolContext, type ToolDefinition } from "./tools.ts";
import { METADATA_PATH, protectedResourceMetadata, wwwAuthenticate } from "./oauth.ts";
import { whoami } from "./handlers/whoami.ts";

export { whoami };
export { ToolError } from "./tools.ts";

// Every tool the server offers. A new tool: its handler in handlers/, its
// input schema in schemas/, and a line here.
export const TOOLS: ToolDefinition[] = [whoami];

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

function createServer(context: ToolContext) {
  const server = new McpServer({ name: "spark-portal", version: "0.1.0" });
  for (const tool of TOOLS) registerTool(server, tool, context);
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
    const caller = await resolveCaller(req, "portal");
    // No portal user behind the token (none, expired, or e.g. only the anon
    // key): 401, which tells the client where to sign in.
    if (!caller) {
      const tokenSent = /^Bearer\s+\S/i.test(req.headers.get("Authorization") ?? "");
      console.log("[mcp]", { request: describe(body), caller: null, status: 401, ms: Date.now() - started });
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32001, message: "Sign in to the portal to use its tools" }, id: null },
        { status: 401, headers: { ...corsHeaders, "WWW-Authenticate": wwwAuthenticate(tokenSent) } },
      );
    }
    const server = createServer({ caller });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      // One JSON answer per request instead of an SSE stream.
      enableJsonResponse: true,
    });
    await server.connect(transport);

    const res = await transport.handleRequest(req, { parsedBody: body });
    console.log("[mcp]", {
      request: describe(body),
      caller: caller?.id ?? null,
      status: res.status,
      ms: Date.now() - started,
    });
    return withCors(res);
  } catch (err) {
    console.error("[mcp] request failed:", describe(body), err);
    return rpcError(500, -32603, "Internal error");
  }
});
