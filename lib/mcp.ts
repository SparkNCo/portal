// The portal's MCP server, as the app sees it (SPA-622): whether this
// deployment offers it, who gets the "Connected apps" panel, and the URL users
// paste into Claude to connect. No imports, so it's unit-tested from Node
// (tests/unit/mcp-connected-apps.spec.ts).
//
// Off unless NEXT_PUBLIC_MCP_ENABLED is "true" at build time. Containerized
// deployments (the Dockerfile) don't pass it, so they never show a connector
// URL that wouldn't work there; the cloud deployment turns it on once the MCP
// function and Auth's OAuth server are live (docs/MCP_FLOWS.md → "Turning it
// on in the cloud").

export const mcpEnabled = (flag: string | undefined = process.env.NEXT_PUBLIC_MCP_ENABLED) => flag === "true";

// Only customers and stakeholders can use the MCP server (SPA-621); everyone
// else would only be turned away, so they don't get the panel.
const MCP_ROLES = new Set(["customer", "stakeholder"]);

export const showConnectedApps = (role: string | null | undefined, enabled: boolean = mcpEnabled()) =>
  enabled && MCP_ROLES.has(role ?? "");

// The connector URL: the MCP edge function of this deployment's Supabase.
export const mcpServerUrl = (supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL) =>
  `${(supabaseUrl ?? "").replace(/\/+$/, "")}/functions/v1/mcp`;
