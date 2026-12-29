-- SPA-783: the follow-up cadence as data. Each row of followup_cadence_meta is
-- one email of an intake (where the lead came from); the AI writes the email
-- from `content`, and an admin approves it in Insights → Leads before it goes
-- out. Replaces the fixed day1…day21 templates and marketing.lead_emails.

create table if not exists marketing.followup_cadence_meta (
  id uuid primary key default gen_random_uuid(),
  "order" integer not null check ("order" > 0),
  -- Days after the previous email was sent (the first: after the lead was created).
  delay integer not null check (delay >= 0),
  -- What the email is about: the prompt the AI writes it from.
  content text not null,
  -- What to pick for the lead and link in the email: 'blogs' or 'case-studies'
  -- (lead-cadence/resources.ts). Null: nothing.
  required_resources text,
  -- 'landing' or 'assessment' today; another source is just more rows, plus
  -- telling its leads apart in lead-cadence/followups.ts (intakeOf).
  intake text not null,
  unique (intake, "order")
);

insert into marketing.followup_cadence_meta ("order", delay, content, required_resources, intake)
select s."order", s.delay, s.content, s.required_resources, i.intake
from (values
  (1, 1, 'Helpful article for lead from our website', 'blogs'),
  (2, 3, 'Primary issue the user may be facing', null),
  (3, 4, 'Benchmark data relevant to the user', null),
  (4, 6, 'Similar customer success story', 'case-studies'),
  (5, 7, 'Tie in to booking a call', null)
) as s("order", delay, content, required_resources)
cross join (values ('landing'), ('assessment')) as i(intake)
on conflict (intake, "order") do nothing;

-- The emails: one row per lead and step, from draft to sent. A lead has at
-- most one that isn't sent: the next is written once the previous went out.
create table if not exists marketing.followup_emails (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references marketing.leads(lead_id) on delete cascade,
  meta_id uuid references marketing.followup_cadence_meta(id) on delete set null,
  -- The meta row's order and intake when it was written.
  step integer not null,
  intake text not null,
  subject text not null,
  -- Plain text, a blank line between paragraphs. Null on emails sent before
  -- this table existed.
  body text,
  -- { kind, title, url }: the article or case study linked under the text.
  resource jsonb,
  booking_link boolean not null default false,
  -- For the admin, never in the email.
  note text,
  send_error text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'sent')),
  scheduled_at timestamptz not null,
  approved_at timestamptz,
  approved_by text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lead_id, step)
);

create unique index if not exists followup_emails_one_open_idx
  on marketing.followup_emails (lead_id) where status <> 'sent';

alter table marketing.followup_cadence_meta enable row level security;
alter table marketing.followup_emails enable row level security;
-- Tables in this schema get no grants by default.
grant all on marketing.followup_cadence_meta, marketing.followup_emails to service_role;

-- What already went out, so nobody starts over. marketing.lead_emails isn't
-- used after this; it's kept as it was.
insert into marketing.followup_emails (lead_id, meta_id, step, intake, subject, status, scheduled_at, sent_at, created_at)
select e.lead_id, m.id, s.step, e.track, e.subject, 'sent', e.sent_at, e.sent_at, e.sent_at
from marketing.lead_emails e
join (values ('day1', 1), ('day4', 2), ('day8', 3), ('day14', 4), ('day21', 5)) as s(id, step) on s.id = e.step
left join marketing.followup_cadence_meta m on m.intake = e.track and m."order" = s.step
on conflict (lead_id, step) do nothing;

-- Every 15 minutes instead of once a day: emails go out at the time the admin
-- picked. Requires the 'service_role_key' vault secret the other jobs use.
do $$
declare
  job_name text := 'lead-email-cadence';
begin
  if exists (select 1 from cron.job where jobname = job_name) then
    perform cron.unschedule(job_name);
  end if;

  perform cron.schedule(
    job_name,
    '*/15 * * * *',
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
