-- SPA-652 (SLA): who gets the "urgent ticket created" email. Every user with
-- sla_alerts = true, whatever their role, at the email of their portal
-- account (supabase/functions/utils/slaAlerts.ts). A flag per user instead of
-- a hardcoded list, so it follows the account (and its real email) and is
-- changed without touching code.
--
-- Off for everyone by default. Turn it on per user:
--   UPDATE portal.users SET sla_alerts = true WHERE email = '<their email>';

ALTER TABLE portal.users ADD COLUMN IF NOT EXISTS sla_alerts boolean NOT NULL DEFAULT false;
