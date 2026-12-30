-- SPA-411: reminder emails before a lead's discovery call (24h, 3h, 10m),
-- sent by supabase/functions/lead-reminders, which pg_cron calls every
-- 5 minutes. Same pg_cron + pg_net pattern as
-- 20260929120000_schedule_suggested_features_cron.sql.

-- The cal.com booking (its uid, for the reschedule link and to follow a
-- rescheduled call), the lead's time zone (from their browser, for the time
-- in the emails), and when each reminder went out (null: not yet).
alter table marketing.leads
  add column if not exists booking_uid text,
  add column if not exists time_zone text,
  add column if not exists reminder_24h_sent_at timestamptz,
  add column if not exists reminder_3h_sent_at timestamptz,
  add column if not exists reminder_10m_sent_at timestamptz;

create index if not exists leads_booking_uid_idx on marketing.leads (booking_uid);

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Requires the 'service_role_key' vault secret the other cron jobs use.
do $$
declare
  job_name text := 'lead-call-reminders';
begin
  if exists (select 1 from cron.job where jobname = job_name) then
    perform cron.unschedule(job_name);
  end if;

  perform cron.schedule(
    job_name,
    '*/5 * * * *', -- every 5 minutes
    $cron$
    select net.http_post(
      url := 'https://ozybsusoollnomaaxkcy.supabase.co/functions/v1/lead-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := '{}'::jsonb
    ) as request_id;
    $cron$
  );
end $$;
