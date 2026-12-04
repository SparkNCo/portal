-- Build's ticket panels (Bugs, Business Reviews, Acceptance Testing, Recently
-- Created, Refinement, Awaiting Deployment) are now pinned to the Dashboard
-- together, as one panel ('build_tickets') under their one search, instead of
-- one by one.
--
-- Every user who had pinned any of them gets one 'build_tickets' pin, full
-- width, in the place of the first one they had; the old pins are removed.
-- Their panels' "View all" (user_layout.expanded_panels,
-- 'dashboard:<old id>:all') keeps working: the group still uses those ids.

INSERT INTO portal.pinned_panels (user_id, panel_id, source_dashboard, position, full_width)
SELECT p.user_id, 'build_tickets', 'build', MIN(p.position), true
FROM portal.pinned_panels p
WHERE p.panel_id IN (
  'bugs_list',
  'build_product_decisions',
  'build_acceptance_testing',
  'build_recently_created',
  'build_backlog',
  'build_done'
)
AND NOT EXISTS (
  SELECT 1 FROM portal.pinned_panels b
  WHERE b.user_id = p.user_id AND b.panel_id = 'build_tickets'
)
GROUP BY p.user_id;

DELETE FROM portal.pinned_panels
WHERE panel_id IN (
  'bugs_list',
  'build_product_decisions',
  'build_acceptance_testing',
  'build_recently_created',
  'build_backlog',
  'build_done'
);
