-- Query's past questions: what was asked and the SQL it became, so it can be
-- run again (or edited) without asking the AI. Never the rows: those stay in
-- the client's own database.
--
-- `queries`: one entry per connection asked,
--   [{ dataSourceId, dataSourceName, explanation, sql, status, rowCount, edited }]
-- `plan`: how the rows of several connections were put together (column names,
-- order, limit), reused when it runs again.

CREATE TABLE IF NOT EXISTS portal.query_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES portal.customers(customer_id) ON DELETE CASCADE,
  -- Who asked.
  user_id uuid REFERENCES portal.users(id) ON DELETE SET NULL,
  question text NOT NULL,
  queries jsonb NOT NULL DEFAULT '[]'::jsonb,
  plan jsonb,
  -- The one this came from, when its SQL was edited.
  edited_from uuid REFERENCES portal.query_history(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS query_history_customer_idx
  ON portal.query_history (customer_id, created_at DESC);

-- Only the edge functions (service role) read and write it.
ALTER TABLE portal.query_history ENABLE ROW LEVEL SECURITY;
GRANT ALL ON portal.query_history TO service_role;
