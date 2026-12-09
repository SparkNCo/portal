-- SPA-626: per-customer switch for the portal's MCP server (supabase/functions/mcp).
-- Off by default: a customer and its stakeholders can connect Claude (or any MCP
-- app) only once their row is set to true. Turning it back off takes effect on
-- the next request; no deploy needed.
--
--   UPDATE portal.customers SET mcp_enabled = true WHERE "clientName" ILIKE 'custest';

ALTER TABLE portal.customers
  ADD COLUMN IF NOT EXISTS mcp_enabled boolean NOT NULL DEFAULT false;
