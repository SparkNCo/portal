-- A ticket's status change is recorded apart from its other changes (chat,
-- tests, decisions, design, demo, edits), so the card's "Recently updated"
-- badge can tell them apart: an envelope for an unseen change, a plain dot
-- when the only unseen thing is a new status
-- (components/client/use-issue-update-badge.ts). Kept in their own columns so
-- a status change never hides an earlier unseen comment.
--
-- Written by markIssueStatusChanged (supabase/functions/utils/issueUpdates.ts).

ALTER TABLE portal.issue_updates ADD COLUMN IF NOT EXISTS status_changed_at timestamptz;
ALTER TABLE portal.issue_updates ADD COLUMN IF NOT EXISTS status_changed_by text;

-- A row created by a status change alone has no other change yet: updated_at
-- stays null instead of now(), which would read as an unseen change.
-- markIssueUpdated always sends updated_at, so the default isn't needed.
ALTER TABLE portal.issue_updates ALTER COLUMN updated_at DROP NOT NULL;
ALTER TABLE portal.issue_updates ALTER COLUMN updated_at DROP DEFAULT;
