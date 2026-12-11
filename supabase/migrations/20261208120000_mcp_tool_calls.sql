-- SPA-623: one row per MCP tool call, success or failure, so we can tell a
-- client who did what through Claude (or any MCP app). Written by the mcp
-- edge function (supabase/functions/mcp/index.ts → audit.ts).
--
-- Never the tool's arguments: only a SHA-256 of them (`input_hash`, of the
-- arguments as canonical JSON), enough to tell whether two calls had the same
-- arguments or to check one we're shown, without keeping what they were.
--
-- `outcome`: "ok", or why it failed: "rate_limited", "forbidden",
-- "not_found", "invalid_input", "unknown_tool", "internal", "error".
-- `client_id`: the OAuth app the user connected (auth.oauth_clients), null
-- for a pasted portal session token.

CREATE TABLE IF NOT EXISTS portal.mcp_tool_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES portal.users(id) ON DELETE SET NULL,
  -- The initiative the tool worked on, when it worked on one.
  customer_id uuid REFERENCES portal.customers(customer_id) ON DELETE SET NULL,
  client_id text,
  tool text NOT NULL,
  input_hash text NOT NULL,
  outcome text NOT NULL,
  duration_ms integer,
  called_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_tool_calls_user_idx
  ON portal.mcp_tool_calls (user_id, called_at DESC);
CREATE INDEX IF NOT EXISTS mcp_tool_calls_customer_idx
  ON portal.mcp_tool_calls (customer_id, called_at DESC);

-- Only the edge functions (service role) read and write it.
ALTER TABLE portal.mcp_tool_calls ENABLE ROW LEVEL SECURITY;
GRANT ALL ON portal.mcp_tool_calls TO service_role;
