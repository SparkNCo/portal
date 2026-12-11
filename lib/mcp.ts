// The portal's MCP server, as the app sees it (SPA-622): whether this
// deployment offers it, who gets the "Connected apps" panel, and the URL users
// paste into Claude to connect. No imports, so it's unit-tested from Node
// (tests/unit/mcp-connected-apps.spec.ts).
//
// On unless NEXT_PUBLIC_MCP_DISABLED is "true" at build time (SPA-626).
// Only the Dockerfile sets it: containerized deployments don't offer MCP, so
// they never show a connector URL that wouldn't work there. Everywhere else
// (Vercel, npm run dev) nothing needs setting; who actually gets the panel is
// decided per client by customers.mcp_enabled, off by default (below).

export const mcpEnabled = (disabled: string | undefined = process.env.NEXT_PUBLIC_MCP_DISABLED) => disabled !== "true";

// Only customers and stakeholders can use the MCP server (SPA-621); everyone
// else would only be turned away, so they don't get the panel.
const MCP_ROLES = new Set(["customer", "stakeholder"]);

// Per client too (SPA-626): customers.mcp_enabled, which the users function
// returns on the profile (a customer's own client) and on each assignment (a
// stakeholder's). Without it the MCP server answers "not enabled", so the
// panel isn't shown.
type McpProfile = {
  role?: string | null;
  mcp_enabled?: boolean | null;
  assignment_id?: { mcp_enabled?: boolean | null }[] | null;
};

export const clientMcpEnabled = (profile: McpProfile | null | undefined) =>
  profile?.role === "stakeholder"
    ? (profile.assignment_id ?? []).some((a) => a?.mcp_enabled === true)
    : profile?.mcp_enabled === true;

export const showConnectedApps = (profile: McpProfile | null | undefined, enabled: boolean = mcpEnabled()) =>
  enabled && MCP_ROLES.has(profile?.role ?? "") && clientMcpEnabled(profile);

// The connector URL: the portal's own /mcp (e.g.
// https://app.buildwithspark.co/mcp), which next.config.js forwards to the
// MCP edge function of this deployment's Supabase.
export const mcpServerUrl = (portalOrigin: string = globalThis.location?.origin ?? "") =>
  `${trimTrailingSlashes(portalOrigin)}/mcp`;

// "https://x.co//" → "https://x.co". A loop rather than /\/+$/, which
// backtracks (quadratic time) on long runs of slashes that aren't at the end.
export function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}
