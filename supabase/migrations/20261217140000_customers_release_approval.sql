-- SPA-771: the client approves a release that's ready to deploy, and picks
-- the deployment date, from the "Approve Release" button in the portal's
-- header. Stored per customer: one approval at a time, the release number
-- it's for ("2.1"). A later release becoming ready shows the button again,
-- since its number differs. Written and read by the roadmap edge function
-- (supabase/functions/roadmap/releaseApproval.ts).
--
-- customers.release_approval_required: whether the client gets the button at
-- all. On for every customer by default; turn it off per customer with
--
--   UPDATE portal.customers SET release_approval_required = false WHERE "clientName" ILIKE 'custest';

ALTER TABLE portal.customers
  ADD COLUMN IF NOT EXISTS release_approval_required boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS approved_release text,
  ADD COLUMN IF NOT EXISTS approved_release_deploy_date date,
  ADD COLUMN IF NOT EXISTS approved_release_by uuid REFERENCES portal.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_release_at timestamptz;
