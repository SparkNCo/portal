-- Intake labels chosen on the marketing start form. Not a scored answer.
alter table marketing.technical_reviews
  add column if not exists concerns text[] not null default '{}';
