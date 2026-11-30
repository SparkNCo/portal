-- Draft features generated on PUT /lead, before a proposal exists.
alter table marketing.leads
  add column if not exists features jsonb not null default '[]'::jsonb;
