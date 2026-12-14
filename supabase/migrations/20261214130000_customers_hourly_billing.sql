-- SPA-754: charge a client hourly (hours worked × each developer's rate)
-- instead of a flat amount. Written and read by the stripe-edit edge function.
--
-- customers.charge_type: "flat" (the existing amount + frequency, charged by
-- the Stripe subscription) or "hourly" (the subscription's collection is
-- paused; the admin generates an invoice each period from the hours worked).
-- customers.invoice_currency: ISO 4217, lower case as Stripe wants it, used
-- for both kinds. customers.hourly_since: when the client was last switched
-- to hourly — the suggested start of the first hourly period.

ALTER TABLE portal.customers
  ADD COLUMN IF NOT EXISTS charge_type text NOT NULL DEFAULT 'flat',
  ADD COLUMN IF NOT EXISTS invoice_currency text NOT NULL DEFAULT 'usd',
  ADD COLUMN IF NOT EXISTS hourly_since timestamptz;

ALTER TABLE portal.customers DROP CONSTRAINT IF EXISTS customers_charge_type_check;
ALTER TABLE portal.customers
  ADD CONSTRAINT customers_charge_type_check CHECK (charge_type IN ('flat', 'hourly'));

ALTER TABLE portal.customers DROP CONSTRAINT IF EXISTS customers_invoice_currency_check;
ALTER TABLE portal.customers
  ADD CONSTRAINT customers_invoice_currency_check CHECK (invoice_currency ~ '^[a-z]{3}$');

-- Each developer's hourly rate on one initiative. Kept apart from
-- `assignments` so re-assigning a developer doesn't lose their rate.
CREATE TABLE IF NOT EXISTS portal.customer_hourly_rates (
  customer_id uuid NOT NULL REFERENCES portal.customers(customer_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES portal.users(id) ON DELETE CASCADE,
  rate_cents integer NOT NULL CHECK (rate_cents > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, user_id)
);

-- One row per generated hourly invoice. The periods follow each other: the
-- next one starts the day after the last one's period_end. `lines` is what
-- was billed, per developer: { user_id, name, hours, rate_cents, amount_cents }.
-- The unique period start stops the same period from being invoiced twice
-- (a double click, two admins at once).
CREATE TABLE IF NOT EXISTS portal.hourly_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES portal.customers(customer_id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  currency text NOT NULL,
  total_cents integer NOT NULL CHECK (total_cents > 0),
  lines jsonb NOT NULL,
  stripe_invoice_id text,
  hosted_invoice_url text,
  created_by uuid REFERENCES portal.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (customer_id, period_start)
);

CREATE INDEX IF NOT EXISTS hourly_invoices_customer_idx
  ON portal.hourly_invoices (customer_id, period_end DESC);

-- Only the edge functions (service role) read and write them.
ALTER TABLE portal.customer_hourly_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal.hourly_invoices ENABLE ROW LEVEL SECURITY;
GRANT ALL ON portal.customer_hourly_rates TO service_role;
GRANT ALL ON portal.hourly_invoices TO service_role;
