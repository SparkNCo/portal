-- Qualification answers saved on each step of the marketing form.
alter table marketing.leads
  add column if not exists role text,
  add column if not exists stage text;
