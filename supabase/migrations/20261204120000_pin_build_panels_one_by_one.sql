-- Build's ticket panels are pinned to the Dashboard one by one again, instead
-- of together as 'build_tickets' (20261202120000_pin_build_tickets_together.sql).
-- On the Dashboard one search above the panels filters the pinned ones.
--
-- Every user with a 'build_tickets' pin gets the six panels in its place, in
-- Build's order and full width; their pins after it move down to make room.
-- Each panel's "View all" (user_layout.expanded_panels, 'dashboard:<id>:all')
-- keeps working: the group already used these ids.
-- Does nothing for users without a 'build_tickets' pin.

-- Room for six where there was one.
UPDATE portal.pinned_panels p
SET position = p.position + 5
FROM portal.pinned_panels b
WHERE b.user_id = p.user_id
  AND b.panel_id = 'build_tickets'
  AND p.position > b.position;

INSERT INTO portal.pinned_panels (user_id, panel_id, source_dashboard, position, full_width)
SELECT b.user_id, panel.id, 'build', b.position + panel.n, true
FROM portal.pinned_panels b
CROSS JOIN (
  VALUES
    ('bugs_list', 0),
    ('build_product_decisions', 1),
    ('build_acceptance_testing', 2),
    ('build_done', 3),
    ('build_recently_created', 4),
    ('build_backlog', 5)
) AS panel(id, n)
WHERE b.panel_id = 'build_tickets'
  AND NOT EXISTS (
    SELECT 1 FROM portal.pinned_panels x
    WHERE x.user_id = b.user_id AND x.panel_id = panel.id
  );

DELETE FROM portal.pinned_panels
WHERE panel_id = 'build_tickets';
