# MCP server — Flows & How It Works

> SPA-619 (server), SPA-620 (sign-in with OAuth), SPA-621 (who may call, and on which initiatives). The portal's tools for MCP clients (Claude, Cursor, MCP Inspector…): one edge function that lists the tools and runs them as a portal customer or stakeholder, who connects the client by signing in to the portal and approving it. Today it has `whoami` and `list_my_initiatives`; the Portal Tools tickets add the rest.
> Backend: `supabase/functions/mcp/`. Consent page: `app/oauth/consent/page.tsx`. Diagrams: `supabase/functions/mcp/diagrams/`.

---

## What it is

Another edge function, next to `users`, `issues` and the rest: same deploy, same `supabase functions serve`, its own URL (`/functions/v1/mcp`). What changes is who calls it and how: an MCP client, speaking MCP (JSON-RPC `initialize`, `tools/list`, `tools/call`), instead of the portal's frontend calling REST endpoints. The tools reuse the backend code the portal already has.

- **SDK:** the official MCP TypeScript SDK (`npm:@modelcontextprotocol/sdk`, pinned in the imports), an approved exception to "no new tooling" in `docs/AI.md`. Imported with `npm:` specifiers, not through an import map.
- **Transport:** Streamable HTTP, **stateless**. Every request is a `POST` that gets one JSON answer (no SSE stream); each builds its own server and transport, so nothing is kept between requests. `GET` and `DELETE` (stream and session close in stateful MCP) answer `405`.

### The connector URL

Clients connect to the **portal's own `/mcp`**: `https://app.buildwithspark.co/mcp`. MCP is only for the hosted portal, so there is one MCP host for every client; containerized deployments don't offer it (`NEXT_PUBLIC_MCP_DISABLED`, below). `next.config.js` (`mcpRewrites`, from `lib/mcp-rewrites.js`) forwards to the `mcp` edge function of the portal's Supabase (`NEXT_PUBLIC_SUPABASE_URL`: the local stack under `npm run dev`, the cloud on Vercel):

| Portal path | Goes to |
|---|---|
| `/mcp` | `<Supabase>/functions/v1/mcp` |
| `/mcp/.well-known/oauth-protected-resource` | its protected resource metadata |
| `/.well-known/oauth-protected-resource/mcp` | the same (RFC 9728's well-known form) |

The function announces that URL as its `resource` (in the metadata and in `WWW-Authenticate`), from the **`MCP_PUBLIC_URL`** secret (`mcp/oauth.ts`). It must match the URL the client was given: MCP clients refuse metadata for another URL. Unset, it's the function's own URL, which still works when called directly. Sign-in stays on Supabase Auth; the user only sees the consent page, which is on the portal anyway.

## Who may call, and on what (SPA-621)

Most edge functions trust any caller and leave permissions to the UI (`lib/route-access.ts`). The MCP server skips the UI, so it checks every request itself, with the shared guard **`authorize(req, { roles, customer })`** (`supabase/functions/lib/authorizeCaller.ts`; the decision is `lib/authorize.ts`, unit-tested in `tests/unit/authorize.spec.ts`). Only the MCP server uses it so far; any other function can, the same way.

1. **The token** must be a signed-in portal user's session. No token, an expired one, or only the anon key: **401**, and the client is sent to sign in (below).
2. **The account** must be set up: a `portal.users` row with a role, and at least one initiative. Otherwise **403**, "ask your Spark & Co contact…".
3. **The role** must be one the call allows. The MCP server is for **customers and stakeholders** only (`MCP_ROLES`, `mcp/toolAccess.ts`): developers and admins get **403** with a readable message ("This is only for customers and stakeholders. You're signed in with a Developer account (…); sign in with a customer or stakeholder account instead."), which the client shows.
4. **The initiative** (`customer`), when a call names one, must be one of the caller's. Otherwise **403**, with the same answer whether it exists or not, so other clients aren't revealed.

**A caller's initiatives** (client projects, `portal.customers`): a customer's own (`users.customer_id`); a stakeholder's assignments, in the order of `users.assignment_id`, each pointing at the client's customer *user* (`assignments.customer_id`). An initiative is named by its `clientName` or `linear_slug` (ignoring case) or customer id ("`clientName` vs `linear_slug`" in `PORTAL_DOCS.md`). The **default** one, used when a call names none, is a customer's own or a stakeholder's first assignment: the one the portal opens on.

Within that, the client can do **what that user can do in the portal**: the token is the user's own session, and Supabase's OAuth server has no narrower permissions to grant. The consent page says so.

### Tools per role

Every tool says which roles may use it (`roles` in its `ToolDefinition`, required), and `tools/list` only offers a caller the tools of their role (`toolsForRole`). Today both tools are for both roles; billing tools, for example, will be `["customer"]` and never show up for a stakeholder.

| Tool | Roles | What it does |
|---|---|---|
| `whoami` | customer, stakeholder | The user: id, email, role, default initiative |
| `list_my_initiatives` | customer, stakeholder | Their initiatives (`name`, `ticketSystemId` = linear_slug, `isDefault`) and the default |

A tool that works on an initiative takes an optional `initiative` argument (a name from `list_my_initiatives`) and resolves it with **`initiativeFor(context, input.initiative)`** (`tools.ts`): that initiative if it's the caller's (else a `forbidden` tool error listing theirs), or the default when it's left out.

## Connecting a client: OAuth 2.1 (SPA-620)

The user connects a client (Claude…) by signing in to the portal and approving it, instead of pasting a token. Supabase Auth's own **OAuth 2.1 server** does the OAuth part (client registration, codes with PKCE, tokens, refresh); the portal adds the consent page and tells clients where to go.

1. The client calls the MCP URL without a token and gets **401** with `WWW-Authenticate: Bearer resource_metadata="…/mcp/.well-known/oauth-protected-resource"` (`mcp/oauth.ts`; the portal's `/mcp`, or the function's own URL without `MCP_PUBLIC_URL`).
2. That metadata (served by the function, public) names the authorization server: Supabase Auth, `<project URL>/auth/v1`. Its own metadata is at `/.well-known/oauth-authorization-server/auth/v1`.
3. The client **registers itself** (dynamic client registration) and sends the user's browser to Auth's authorize endpoint.
4. Auth sends them to the portal's **consent page**, `<site URL>/oauth/consent?authorization_id=…` (`app/oauth/consent/page.tsx`). Signed out, `AuthGate` takes them through the normal login and back (`lib/login-redirect.ts`).
5. The page shows the app (name, site, logo), the signed-in user and role, and what it will be able to do, with **Approve** and **Deny** (`supabase.auth.oauth.approveAuthorization` / `denyAuthorization`):
   - **Approve:** back to the client with a code, which it exchanges for an access token and a refresh token.
   - **Deny:** back to the client with `error=access_denied`; no code, no token.
6. The client calls MCP with the access token, and **refreshes** it with the refresh token when it expires, without the user.

A client the user already approved isn't asked again: the page sends them straight back (`redirect_url` in the authorization details).

**Scope `email`, not `openid`.** The 401 and the metadata tell clients to ask for `email` (`SCOPE` in `mcp/oauth.ts`); left to themselves they ask for everything Auth lists, `openid` included. With `openid` Auth also issues an OpenID ID token, which it only signs with an asymmetric key (RS256/ES256): a project still signing with the HS256 JWT secret (the local Docker stack; check the cloud's under Settings → JWT Keys) fails the token exchange with a 500, "HS256 is not supported for ID token signing", after the browser has already said "Authentication successful". The MCP server only needs the access token.

### Connected apps panel (SPA-622)

Where users find the URL to connect Claude, and cut off an app (a lost device, a change of mind). **Connected apps** in the sidebar, under the email (`components/connected-apps.tsx`; stakeholders can't open Settings), opens a dialog with:

- **Connect Claude:** the connector URL (the portal's `<origin>/mcp`, `mcpServerUrl` in `lib/mcp.ts`; see "The connector URL") with a copy button, and how to add it in Claude (web/desktop: Settings → Connectors → Add custom connector) and Claude Code.
- **Connected apps:** the apps the user approved (`supabase.auth.oauth.listGrants()`): name, logo, site, date; **Revoke** on each, after a confirm (`revokeGrant({ clientId })`). Auth ends the app's sessions at once: its next tool call gets **401** and its refresh token stops working. Using it again means connecting it again (consent page).

Shown only to **customers and stakeholders** (developers and admins would only be turned away), only where the deployment offers MCP, and only when their client has it on (`showConnectedApps`, `lib/mcp.ts`, unit-tested in `tests/unit/mcp-connected-apps.spec.ts`). The deployment: on by default; the `Dockerfile` sets **`NEXT_PUBLIC_MCP_DISABLED=true`**, so containerized deployments never show a connector URL that wouldn't work. Vercel needs nothing. The client: **`customers.mcp_enabled`** (SPA-626), off by default, which the `users` function returns on the profile (a customer's own client) and on each assignment (a stakeholder's).

**Why `verify_jwt = false`** (both `supabase/config.toml`, which the CLI deploys with, and `supabase/functions/config.toml`): the gateway's own 401 doesn't carry `WWW-Authenticate`, so a client would never learn where to sign in. The function checks the token itself (step 1).

## Answers and errors

| Where it fails | Answer |
|---|---|
| No portal user's token | HTTP 401, JSON-RPC error `-32001`, `WWW-Authenticate` with `resource_metadata` (plus `error="invalid_token"` when a token was sent) |
| Developer / admin, or an account not set up | HTTP 403, JSON-RPC error `-32003` with the reason (no `WWW-Authenticate`: signing in again wouldn't help) |
| Not `POST` (other than the metadata) | HTTP 405, JSON-RPC error `-32000` |
| Body isn't JSON | HTTP 400, JSON-RPC error `-32700` |
| Crash outside a tool | HTTP 500, JSON-RPC error `-32603` |
| Arguments don't match the tool's Zod schema | The SDK's invalid-arguments error |
| Over the rate limit | Tool result with `isError`, code `rate_limited` and when to try again (see below) |
| Handler throws `ToolError(code, message)` | Tool result with `isError`, `{ "error": { "code": …, "message": … } }` (`forbidden`, `not_found`, `invalid_input`) |
| Handler throws anything else | Logged; same shape with `internal` and a generic message |

A successful tool answers its result as JSON, both as text (for clients that only read text) and as `structuredContent`.

**Logs:** one `[mcp]` line per request (JSON-RPC method and tool, caller id, status, time) and one `[mcp tool]` line per tool call (tool, caller id, outcome, time). Tokens and arguments aren't logged.

## Rate limits (SPA-623)

An agent can call tools quickly, and tools reach Linear, OpenAI and Stripe. So every tool call counts against **per-user** limits, across all their apps: **30 a minute and 300 an hour** (`RATE_LIMITS`, `tools.ts`). Fixed windows on Upstash Redis (`lib/rateLimit.ts`, keys `ratelimit:mcp:<user id>:minute|hour:<window>`), checked in `registerTool` before the handler runs, so a new tool gets it without doing anything. `tools/list` and `initialize` aren't counted.

Over a limit, the tool answers `isError` with code **`rate_limited`**: "Too many tool calls: the limit is 30 per minute. Try again in a minute." Claude shows it and can wait.

If Redis can't be reached, calls go through (logged as `[rateLimit] Redis unavailable`), so an Upstash outage doesn't take the tools down. The Upstash client retries first, which makes each call several seconds slower while it lasts.

## Audit log (SPA-623)

Every `tools/call`, success or failure, writes **one row** to **`portal.mcp_tool_calls`** (migration `20261208120000_mcp_tool_calls.sql`), so we can tell a client who did what through Claude:

| Column | What |
|---|---|
| `user_id` | The portal user (`portal.users`) |
| `customer_id` | The initiative the tool worked on (what `initiativeFor` resolved); null for tools that don't work on one (`whoami`, `list_my_initiatives`) or that failed before |
| `client_id` | The OAuth app (`auth.oauth_clients`, from the token's `client_id` claim); null for a pasted portal session token |
| `tool` | The tool name as called (also unknown ones) |
| `input_hash` | SHA-256 (hex) of the arguments as canonical JSON (keys sorted). **The arguments themselves are never stored**: the hash only tells whether two calls had the same arguments, or checks arguments we're shown |
| `outcome` | `ok`, or `rate_limited`, `forbidden`, `not_found`, `invalid_input` (also when the SDK refused the arguments), `unknown_tool`, `internal`, `error` |
| `duration_ms` | The tool's own time (the request's when the tool never ran) |
| `called_at` | When |

Written in `index.ts` after the answer is ready (`audit.ts`; the hash and outcome in `auditRecord.ts`, no imports, unit-tested). A row that can't be written is logged (`[mcp audit]`) and never fails the call. Requests refused before there's a caller (401, 403) don't write rows; they're in the `[mcp]` log. RLS on with no policies: only the service role reads it.

Who did what, e.g. for one client:

```sql
select c.called_at, u.email, c.tool, c.outcome, c.client_id
from portal.mcp_tool_calls c
left join portal.users u on u.id = c.user_id
where c.customer_id = '<customer id>'
order by c.called_at desc;
```

## Adding a tool

1. `schemas/<tool>.input.ts`: its arguments as a Zod object (`.strict()` to refuse unknown ones). If it works on an initiative, an optional `initiative: z.string().optional()`. An output schema next to it if useful.
2. `handlers/<tool>.ts`: a `ToolDefinition` (`tools.ts`): name, title, description, **`roles`** (who may use it: `["customer", "stakeholder"]`, or one of them), input schema, handler. The handler gets the parsed input and `{ caller }` (already authorized: role, initiatives, default), resolves its initiative with `initiativeFor` (which also records it in the audit row), scopes everything it reads or changes to it, and throws `ToolError` to fail with a code.
3. List it in `TOOLS` in `index.ts` (and export it there).

Nothing in `tools.ts` or the transport changes: the rate limit and the audit row come with `registerTool`.

## Docker (local)

The local Docker Supabase (`docker/supabase`, `LOCAL_SUPABASE.md`) is where it's tried locally. Its router (`functions-main`) serves every folder of `supabase/functions`, `mcp` included. For OAuth (SPA-620), `docker-compose.portal.yml` (upstream files untouched):

- turns on Auth's OAuth server (`GOTRUE_OAUTH_SERVER_ENABLED`, `..._ALLOW_DYNAMIC_REGISTRATION`, `..._AUTHORIZATION_PATH=/oauth/consent`);
- opens the gateway's `/auth/v1/oauth/authorize`, `/oauth/token` and `/oauth/clients/register`, which clients call without an apikey: `portal/envoy/entrypoint.sh` adds `portal/envoy/oauth-routes.yaml` to upstream's routes when the gateway starts;
- lists `mcp` in the router's `FUNCTIONS_NO_VERIFY_JWT`, like `verify_jwt = false` in the cloud;
- sets `MCP_PUBLIC_URL=http://localhost:3000/mcp`, the portal's `/mcp` under `npm run dev`.

After pulling these: `docker compose up -d` from `docker/supabase` recreates `auth`, `api-gw` and `functions`.

Auth sends users to its `SITE_URL` (`docker/supabase/.env`, `http://localhost:3000`) + `/oauth/consent`, so the consent page needs a portal pointed at this stack **on port 3000** (`npm run dev` with `NEXT_PUBLIC_SUPABASE_URL=http://localhost:8000` and the stack's `ANON_KEY`).

`npm run functions:local` (`supabase start && supabase functions serve`) doesn't work in this repo, MCP or not: `supabase start` builds the database from `supabase/migrations/` alone, and the first one alters a table (`decisions`) that only the baseline creates (`LOCAL_SUPABASE.md` → "Structure").

## Trying it locally

The local Docker Supabase running and the portal on port 3000 (`npm run dev`); the endpoint is the portal's `http://localhost:3000/mcp`. With OAuth, use that one: the function announces it as its resource (`MCP_PUBLIC_URL`), so a client given `http://localhost:8000/functions/v1/mcp` refuses the metadata. With a pasted token either works.

**With OAuth** (what users will do), a client on this machine:

- **Claude Code:** `claude mcp add --transport http portal http://localhost:3000/mcp`, then `/mcp` → portal → **Authenticate**. The browser opens the consent page (after the login if needed); approve, and ask "who am I in the portal?".
- **Claude Desktop:** in `claude_desktop_config.json` (Settings → Developer → Edit Config), the `mcp-remote` entry below **without** `--header` and `env`: `mcp-remote` does the OAuth itself and opens the browser. Quit Claude Desktop from the tray and open it again.

Claude.ai, and Claude Desktop's **Add custom connector**, connect from Anthropic's servers, so they can't reach `localhost`: they're tried against the cloud (see "Turning it on in the cloud").

**With a pasted token** (quick checks, no browser):

1. A session token of one of its users, e.g. the test users in `.env.test`:
   ```bash
   curl -s "http://localhost:8000/auth/v1/token?grant_type=password" \
     -H "apikey: <ANON_KEY from docker/supabase/.env>" -H "Content-Type: application/json" \
     -d '{"email":"<email>","password":"<password>"}'
   ```
   The `access_token` in the answer. It lasts an hour.
2. A client, either:
   - **MCP Inspector:** `npx @modelcontextprotocol/inspector`. Transport **Streamable HTTP**, the URL above, header `Authorization: Bearer <access_token>`. **Connect**, **List Tools**, run **whoami**.
   - **Claude Desktop:** Settings → Developer → Edit Config, and add to `claude_desktop_config.json` (keep what's there):
     ```json
     "mcpServers": {
       "portal": {
         "command": "npx",
         "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--allow-http",
                  "--header", "Authorization:${AUTH_HEADER}"],
         "env": { "AUTH_HEADER": "Bearer <access_token>" }
       }
     }
     ```
     `mcp-remote` runs on your machine and forwards to the URL with the token (the header goes through `env` because Windows breaks arguments with spaces). Quit Claude Desktop from the tray and open it again, then ask in a **Chat** (not Code or Cowork): "Who am I in the portal?". A new token means editing `AUTH_HEADER` and restarting it again.

   `whoami` answers that user's id, email, role and customer.

## Turning it on in the cloud

For whoever deploys it:

1. **Authentication → OAuth Server** in the Supabase dashboard: enable it, allow **dynamic client registration**, and set the authorization path to **`/oauth/consent`**. The **Site URL** (Authentication → URL Configuration) must be the portal's, since consent is that + the path.
2. Run the MCP migrations in the SQL Editor (`20261208120000_mcp_tool_calls.sql`, `20261209120000_customers_mcp_enabled.sql`), then deploy the functions: `supabase functions deploy mcp users` (`mcp` reads `verify_jwt = false` from `supabase/config.toml`; `users` returns `mcp_enabled`), and the portal (the consent page and the `/mcp` rewrites). Nothing to set on Vercel: the rewrites use the `NEXT_PUBLIC_SUPABASE_URL` the portal already has.
   Set the connector URL the function announces (see "The connector URL"): `supabase secrets set MCP_PUBLIC_URL=https://app.buildwithspark.co/mcp`, exactly the URL clients are given (`https`, no trailing `/`). Secrets apply without a redeploy. Until the portal with the rewrites is live, that URL doesn't answer, so OAuth works through neither it nor the function's own URL.
   Then turn it on per client (SPA-626): `update portal.customers set mcp_enabled = true where ...`. Clients without it get a 403 ("isn't enabled for your account yet") and no **Connected apps** panel; setting it back to `false` cuts them off on their next request, no deploy.
3. Connect from claude.ai: Settings → Connectors → **Add custom connector**, URL `https://app.buildwithspark.co/mcp`. The same from Claude Desktop and Claude Code (`claude mcp add --transport http portal <that URL>`).

## File map

| File | What it does |
|---|---|
| `supabase/functions/mcp/index.ts` | `Deno.serve`: protected resource metadata, method and JSON checks, caller (401 without one), a new server + stateless transport per request, request log, `TOOLS` |
| `next.config.js`, `lib/mcp-rewrites.js` | `mcpRewrites`: the portal's `/mcp` and its metadata, forwarded to the `mcp` function |
| `supabase/functions/mcp/oauth.ts` | Public URLs (`MCP_PUBLIC_URL`), the protected resource metadata, the `WWW-Authenticate` header |
| `app/oauth/consent/page.tsx` | Consent page: the app, the user, what it can do; Approve / Deny |
| `components/connected-apps.tsx` | Sidebar **Connected apps**: connector URL, connected apps, Revoke |
| `lib/mcp.ts` | `mcpEnabled`, `showConnectedApps`, `mcpServerUrl` (no imports, unit-tested) |
| `docker/supabase/docker-compose.portal.yml`, `docker/supabase/portal/envoy/` | Local OAuth server and its open gateway routes |
| `supabase/functions/mcp/tools.ts` | `ToolDefinition` (with `roles`), `ToolError`, `initiativeFor`, `RATE_LIMITS`, `registerTool` (rate limit, result / error shape, tool log, notes for the audit) |
| `supabase/functions/mcp/audit.ts` | `writeAudit`: one `portal.mcp_tool_calls` row per `tools/call` |
| `supabase/functions/mcp/auditRecord.ts` | `hashInput`, `outcomeOf`, `oauthClientId` (no imports, unit-tested in `tests/unit/mcp-audit.spec.ts`) |
| `supabase/migrations/20261208120000_mcp_tool_calls.sql` | The audit table |
| `supabase/functions/mcp/toolAccess.ts` | `MCP_ROLES`, `toolsForRole` (no imports, unit-tested) |
| `supabase/functions/lib/authorize.ts` | The guard's decision: token, account, role, initiative; `findInitiative` (no imports, unit-tested) |
| `supabase/functions/lib/authorizeCaller.ts` | `authorize(req, { roles, customer })`: loads the caller (user, role, initiatives) and runs the decision |
| `supabase/functions/mcp/handlers/list-my-initiatives.ts`, `schemas/list-my-initiatives.*` | `list_my_initiatives` |
| `tests/unit/authorize.spec.ts` | The guard (anon key, wrong customer, wrong role, valid customer / stakeholder, not set up) and the tool list per role |
| `supabase/functions/mcp/handlers/whoami.ts` | `whoami` |
| `supabase/functions/mcp/schemas/whoami.input.ts` / `whoami.output.ts` | Its input (none) and output |
| `supabase/functions/mcp/diagrams/mcp-service.mmd` | Request flow |
| `supabase/functions/mcp/diagrams/mcp-oauth.mmd` | Sign-in flow (OAuth) |
