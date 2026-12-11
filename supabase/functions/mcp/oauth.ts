// How MCP clients find out they must sign in (SPA-620). The MCP server is an
// OAuth "protected resource"; Supabase Auth's OAuth 2.1 server is the
// authorization server that signs users in and issues the tokens.
//
// 1. A request without a portal user's token gets 401 with
//    `WWW-Authenticate: Bearer resource_metadata="…"`.
// 2. The client reads that metadata (`/.well-known/oauth-protected-resource`,
//    served here): which authorization server to use.
// 3. From there it's Supabase Auth's: the client registers itself, sends the
//    user to sign in and approve (app/oauth/consent), gets a token and later
//    refreshes it. That token is a portal user's own session token, so
//    resolveCaller (users/resolveCaller.ts) reads it like any other: the
//    client gets exactly the user's permissions.

// The URL browsers and MCP clients use for this Supabase. In the cloud
// SUPABASE_URL already is; the local Docker stack's SUPABASE_URL is the
// gateway's name inside Docker, so it sets SUPABASE_PUBLIC_URL.
const publicBaseUrl = () =>
  trimTrailingSlashes(Deno.env.get("SUPABASE_PUBLIC_URL") || Deno.env.get("SUPABASE_URL") || "");

// "https://x.co//" → "https://x.co". A loop rather than /\/+$/, which
// backtracks (quadratic time) on long runs of slashes that aren't at the end.
function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

export const METADATA_PATH = "/.well-known/oauth-protected-resource";

// The URL clients connect to: the portal's <portal>/mcp, which the portal
// forwards here (next.config.js), set as MCP_PUBLIC_URL (cloud:
// https://app.buildwithspark.co/mcp). It must be the URL the client was
// given: MCP clients refuse metadata whose `resource` is another URL. Unset,
// this function's own URL, as before.
export const resourceUrl = () =>
  trimTrailingSlashes(Deno.env.get("MCP_PUBLIC_URL") || "") || `${publicBaseUrl()}/functions/v1/mcp`;
const metadataUrl = () => `${resourceUrl()}${METADATA_PATH}`;
// Supabase Auth's issuer: its own metadata is at
// /.well-known/oauth-authorization-server/auth/v1 (and /auth/v1/.well-known/…).
const authorizationServer = () => `${publicBaseUrl()}/auth/v1`;

// The scope clients ask for. Not `openid`: that makes Auth also issue an
// OpenID ID token, which it only signs with an asymmetric key (RS256/ES256);
// a project still signing with the HS256 secret (the local Docker stack, and
// any cloud project not moved to signing keys) then fails the token exchange
// with "HS256 is not supported for ID token signing". The access token is
// all the MCP server needs. Clients take the scope from WWW-Authenticate,
// then from this metadata, before Auth's own scopes_supported (which lists
// openid).
const SCOPE = "email";

// RFC 9728 protected resource metadata.
export const protectedResourceMetadata = () => ({
  resource: resourceUrl(),
  authorization_servers: [authorizationServer()],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "Spark & Co Portal",
});

// RFC 6750 / MCP authorization: what an unauthenticated request gets. `error`
// only when a token was sent and isn't a portal user's (expired, revoked, or
// e.g. only the anon key), so the client knows to refresh or sign in again.
export const wwwAuthenticate = (tokenSent: boolean) =>
  tokenSent
    ? `Bearer error="invalid_token", error_description="Sign in to the portal again", resource_metadata="${metadataUrl()}", scope="${SCOPE}"`
    : `Bearer resource_metadata="${metadataUrl()}", scope="${SCOPE}"`;
