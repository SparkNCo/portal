-- One follow-up draft per technical review, emailed once role and stage are both known.
alter table marketing.technical_reviews
  add column if not exists followup_draft_sent_at timestamptz;

-- Runs that already picked a stage should not get a draft the next time they save.
update marketing.technical_reviews
set followup_draft_sent_at = coalesce(updated_at, created_at, now())
where stage is not null
  and followup_draft_sent_at is null;
