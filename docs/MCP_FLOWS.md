# MCP server — Flows & How It Works

> SPA-619. The portal's tools for MCP clients (Claude, Cursor, MCP Inspector…): one edge function that lists the tools and runs them as a portal user. Today it has one tool, `whoami`; the Portal Tools tickets add the rest.
> Backend: `supabase/functions/mcp/`. Diagram: `supabase/functions/mcp/diagrams/mcp-service.mmd`.

---

## What it is

Another edge function, next to `users`, `issues` and the rest: same deploy, same `supabase functions serve`, its own URL (`/functions/v1/mcp`). What changes is who calls it and how: an MCP client, speaking MCP (JSON-RPC `initialize`, `tools/list`, `tools/call`), instead of the portal's frontend calling REST endpoints. The tools reuse the backend code the portal already has.

- **SDK:** the official MCP TypeScript SDK (`npm:@modelcontextprotocol/sdk`, pinned in the imports), an approved exception to "no new tooling" in `docs/AI.md`. Imported with `npm:` specifiers, not through an import map.
- **Transport:** Streamable HTTP, **stateless**. Every request is a `POST` that gets one JSON answer (no SSE stream); each builds its own server and transport, so nothing is kept between requests. `GET` and `DELETE` (stream and session close in stateful MCP) answer `405`.

## Who it acts as

`verify_jwt = true` (`supabase/functions/config.toml`), so the gateway turns away requests without a valid JWT. The function then resolves the bearer token to a portal user with `users/resolveCaller.ts` (id, email, role, customer), the same as `ask` and `query`.

A token that isn't a signed-in user's (only the anon key) gets through the gateway but has no caller: tools answer `unauthenticated`. A tool that doesn't act for a user sets `requiresCaller: false`. How MCP clients get a user's token without copying it by hand (OAuth) is not part of this ticket.

## Answers and errors

| Where it fails | Answer |
|---|---|
| Not `POST` | HTTP 405, JSON-RPC error `-32000` |
| Body isn't JSON | HTTP 400, JSON-RPC error `-32700` |
| Crash outside a tool | HTTP 500, JSON-RPC error `-32603` |
| Arguments don't match the tool's Zod schema | The SDK's invalid-arguments error |
| Tool needs a user and there's none | Tool result with `isError`, `{ "error": { "code": "unauthenticated", "message": … } }` |
| Handler throws `ToolError(code, message)` | Same shape, with that code (`forbidden`, `not_found`, `invalid_input`…) |
| Handler throws anything else | Logged; same shape with `internal` and a generic message |

A successful tool answers its result as JSON, both as text (for clients that only read text) and as `structuredContent`.

**Logs:** one `[mcp]` line per request (JSON-RPC method and tool, caller id, status, time) and one `[mcp tool]` line per tool call (tool, caller id, outcome, time). Tokens and arguments aren't logged.

## Adding a tool

1. `schemas/<tool>.input.ts`: its arguments as a Zod object (`.strict()` to refuse unknown ones). An output schema next to it if useful.
2. `handlers/<tool>.ts`: a `ToolDefinition` (`tools.ts`): name, title, description, input schema, handler. The handler gets the parsed input and `{ caller }`, and throws `ToolError` to fail with a code.
3. List it in `TOOLS` in `index.ts` (and export it there).

Nothing in `tools.ts` or the transport changes.

## Docker

Nothing in `docker/` was changed for MCP. The local Docker Supabase (`docker/supabase`, `LOCAL_SUPABASE.md`) serves it anyway, since its router (`functions-main`) serves every folder of `supabase/functions`, and that's where it's tried locally (below).

`npm run functions:local` (`supabase start && supabase functions serve`) doesn't work in this repo, MCP or not: `supabase start` builds the database from `supabase/migrations/` alone, and the first one alters a table (`decisions`) that only the baseline creates (`LOCAL_SUPABASE.md` → "Structure").

## Trying it locally

1. The local Docker Supabase running (`cd docker/supabase && docker compose up -d`, see `LOCAL_SUPABASE.md`). The endpoint is `http://localhost:8000/functions/v1/mcp`.
2. A session token of one of its users, e.g. the test users in `.env.test`:
   ```bash
   curl -s "http://localhost:8000/auth/v1/token?grant_type=password" \
     -H "apikey: <ANON_KEY from docker/supabase/.env>" -H "Content-Type: application/json" \
     -d '{"email":"<email>","password":"<password>"}'
   ```
   The `access_token` in the answer. It lasts an hour.
3. A client, either:
   - **MCP Inspector:** `npx @modelcontextprotocol/inspector`. Transport **Streamable HTTP**, the URL above, header `Authorization: Bearer <access_token>`. **Connect**, **List Tools**, run **whoami**.
   - **Claude Desktop:** Settings → Developer → Edit Config, and add to `claude_desktop_config.json` (keep what's there):
     ```json
     "mcpServers": {
       "portal": {
         "command": "npx",
         "args": ["-y", "mcp-remote", "http://localhost:8000/functions/v1/mcp", "--allow-http",
                  "--header", "Authorization:${AUTH_HEADER}"],
         "env": { "AUTH_HEADER": "Bearer <access_token>" }
       }
     }
     ```
     `mcp-remote` runs on your machine and forwards to the URL with the token (the header goes through `env` because Windows breaks arguments with spaces). Quit Claude Desktop from the tray and open it again, then ask in a **Chat** (not Code or Cowork): "Who am I in the portal?". A new token means editing `AUTH_HEADER` and restarting it again.

   `whoami` answers that user's id, email, role and customer.

**Claude.ai / Claude Desktop's "Add custom connector"** don't work yet: they connect from Anthropic's servers (so not to `localhost`) and can't send a header, they expect OAuth.

## File map

| File | What it does |
|---|---|
| `supabase/functions/mcp/index.ts` | `Deno.serve`: method and JSON checks, caller, a new server + stateless transport per request, request log, `TOOLS` |
| `supabase/functions/mcp/tools.ts` | `ToolDefinition`, `ToolError`, `registerTool` (caller check, result / error shape, tool log) |
| `supabase/functions/mcp/handlers/whoami.ts` | `whoami` |
| `supabase/functions/mcp/schemas/whoami.input.ts` / `whoami.output.ts` | Its input (none) and output |
| `supabase/functions/mcp/diagrams/mcp-service.mmd` | Request flow |
