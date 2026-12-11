// The MCP server's public URL is the portal's own, <portal>/mcp (e.g.
// https://app.buildwithspark.co/mcp): one host for every client, whatever
// Supabase is behind it. These rewrites forward it, and its OAuth protected
// resource metadata, to the `mcp` edge function, which announces that URL as
// its resource (MCP_PUBLIC_URL, supabase/functions/mcp/oauth.ts). The second
// metadata path is RFC 9728's well-known form, for clients that look there.
// See docs/MCP_FLOWS.md → "The connector URL".
const MCP_METADATA = "/.well-known/oauth-protected-resource";
// "https://x.co//" → "https://x.co". A loop rather than /\/+$/, which
// backtracks (quadratic time) on long runs of slashes that aren't at the end.
function trimTrailingSlashes(url) {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}
function mcpRewrites(supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL) {
  const base = trimTrailingSlashes(supabaseUrl ?? "");
  if (!base) return [];
  const fn = `${base}/functions/v1/mcp`;
  return [
    { source: "/mcp", destination: fn },
    { source: `/mcp${MCP_METADATA}`, destination: `${fn}${MCP_METADATA}` },
    { source: `${MCP_METADATA}/mcp`, destination: `${fn}${MCP_METADATA}` },
  ];
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return mcpRewrites();
  },
  // Lets the dev server's HMR websocket (and hydration) work when hit from
  // a LAN IP instead of localhost — e.g. testing on a phone on the same
  // WiFi. Without this, requests from that origin get rejected and the app
  // never hydrates (silently — no console error, just every useEffect never
  // running, so the UI stays frozen in its server-rendered initial state).
  allowedDevOrigins: ["192.168.0.17"],
  // Docker builds (see Dockerfile) set NEXT_OUTPUT=standalone to get a
  // self-contained server. Normal and Vercel builds are unchanged.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),
};
module.exports = nextConfig;
// For tests/unit/mcp-connected-apps.spec.ts.
module.exports.mcpRewrites = mcpRewrites;