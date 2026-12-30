-- SPA-783: a nurture email cadence for leads who haven't booked a call
-- (days 1, 4, 8, 14 and 21 after the lead was created), sent by
-- supabase/functions/lead-cadence, which pg_cron calls once a day.
-- Admins see what went out and can stop it per lead (Admin → Insights →
-- Leads); the lead can stop it from the unsubscribe link in every email.

alter table marketing.leads
  -- Only leads created from now on get the cadence: every lead that exists
  -- when this runs is set to false below.
  add column if not exists cadence_eligible boolean not null default true,
  -- Stopped: by an admin (their email) or by the lead ('unsubscribed').
  add column if not exists cadence_stopped_at timestamptz,
  add column if not exists cadence_stopped_by text,
  -- In the unsubscribe link. Not the lead_id, which other links use.
  add column if not exists cadence_token uuid not null default gen_random_uuid();

update marketing.leads set cadence_eligible = false where created_at < now();

create unique index if not exists leads_cadence_token_idx on marketing.leads (cadence_token);

-- The 1–2 sentence AI summary of the assessment answers the emails quote,
-- written once (the first time it's needed) and reused.
alter table marketing.technical_reviews
  add column if not exists cadence_summary text;

-- One row per cadence email sent. Unique per lead and step: the row is
-- written before sending, so a step can't go out twice.
create table if not exists marketing.lead_emails (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references marketing.leads(lead_id) on delete cascade,
  step text not null check (step in ('day1', 'day4', 'day8', 'day14', 'day21')),
  -- 'assessment' or 'landing': which version of the email it got.
  track text not null check (track in ('assessment', 'landing')),
  subject text not null,
  sent_at timestamptz not null default now(),
  unique (lead_id, step)
);

alter table marketing.lead_emails enable row level security;

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Requires the 'service_role_key' vault secret the other cron jobs use.
do $$
declare
  job_name text := 'lead-email-cadence';
begin
  if exists (select 1 from cron.job where jobname = job_name) then
    perform cron.unschedule(job_name);
  end if;

  perform cron.schedule(
    job_name,
    '0 15 * * *', -- every day at 15:00 UTC (10:00 in Toronto)
    $cron$
    select net.http_post(
      url := 'https://ozybsusoollnomaaxkcy.supabase.co/functions/v1/lead-cadence',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := '{}'::jsonb
    ) as request_id;
    $cron$
  );
end $$;
