-- SPA-766: an orange dot on each tab of the ticket modal (Chat, Tests,
-- Clarifications, Design, Demo) while it has a change this user hasn't seen.
--
-- portal.issue_updates keeps only the last change of a ticket (and its tab),
-- and portal.issue_views only when the user last opened the ticket, so they
-- can't tell which tabs are unseen. These keep the same two things per tab:
--
--   issue_tab_updates: the last change in each tab of a ticket, and who made
--                      it. Written by markIssueUpdated
--                      (supabase/functions/utils/issueUpdates.ts) with every
--                      change, next to issue_updates.
--   issue_tab_views:   when each user last opened each tab of a ticket.
--                      Written by POST /issues/seen with a `tab`
--                      (markIssueTabViewed).
--
-- A tab is unseen for a user when someone else changed it after they last
-- opened it (components/client/use-issue-tab-updates.ts). Both start empty:
-- changes from before this show no dot.
--
-- Only the edge functions write them (service role); the page reads them.

CREATE TABLE IF NOT EXISTS portal.issue_tab_updates (
  issue_id text NOT NULL,
  tab text NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by text,
  PRIMARY KEY (issue_id, tab),
  CONSTRAINT issue_tab_updates_tab_check
    CHECK (tab IN ('description', 'chat', 'decisions', 'tests', 'design', 'demo'))
);

CREATE TABLE IF NOT EXISTS portal.issue_tab_views (
  issue_id text NOT NULL,
  user_id uuid NOT NULL,
  tab text NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issue_id, user_id, tab),
  CONSTRAINT issue_tab_views_tab_check
    CHECK (tab IN ('description', 'chat', 'decisions', 'tests', 'design', 'demo'))
);

GRANT SELECT ON TABLE portal.issue_tab_updates TO anon, authenticated;
GRANT SELECT ON TABLE portal.issue_tab_views TO anon, authenticated;
GRANT ALL ON TABLE portal.issue_tab_updates TO service_role;
GRANT ALL ON TABLE portal.issue_tab_views TO service_role;
