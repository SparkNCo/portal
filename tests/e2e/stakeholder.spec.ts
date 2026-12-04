import { test, expect } from '@playwright/test';
import { loginAndExpectHome, performLogin } from './helpers';

async function loginAsStakeholder(page: any) {
  const email    = process.env.TEST_HOLDER_EMAIL;
  const password = process.env.TEST_PASSWORD;

  if (!email || !password) {
    test.skip(true, 'TEST_HOLDER_EMAIL / TEST_PASSWORD not set in .env.test');
  }

  await performLogin(page, email!, password!, '/dashboard');
}

async function navigateToRoadmap(page: any) {
  await page.getByRole('link', { name: 'Monitor' }).click();
  await page.waitForURL('**/monitor', { timeout: 10_000 });
}

// The Monitor page can also have the SDLC Metrics panel pinned above the
// roadmap, and each of its stat cards has its own "Expand <metric>" toggle
// (e.g. "Expand Deploy Frequency") — an unscoped page-wide search for
// "Expand ..." can match one of those instead of a project row. Scoping to
// the "Projects Timeline" card avoids the collision.
function timelineCard(page: any) {
  return page.locator('div').filter({ hasText: /^Projects Timeline/ }).first();
}

async function expandFirstProject(page: any) {
  const expandBtn = timelineCard(page).getByRole('button', { name: /^Expand /i }).first();
  await expandBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await expandBtn.click();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// ── Login ────────────────────────────────────────────────────────────────────

test.describe('Stakeholder — login', () => {

  test('stakeholder can log in and is redirected to the client dashboard', async ({ page }) => {
    const email    = process.env.TEST_HOLDER_EMAIL;
    const password = process.env.TEST_PASSWORD;

    if (!email || !password) {
      test.skip(true, 'TEST_HOLDER_EMAIL / TEST_PASSWORD not set in .env.test');
    }

    await page.goto('/');
    await loginAndExpectHome(page, 'TEST_HOLDER_EMAIL', 'stakeholder');
  });

});

// ── Panel tests (require login) ───────────────────────────────────────────────

test.describe('Stakeholder — panels', () => {

  test.beforeEach(async ({ page }) => {
    await loginAsStakeholder(page);
  });

  // ── Client dashboard ───────────────────────────────────────────────────────

  test('Client dashboard header is visible', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  });

  test("Client dashboard is the customer's, read-only", async ({ page }) => {
    // Stakeholders see the customer's pinned panels (whatever the customer
    // pinned) but can't change them: no seeding, reordering, resizing or
    // unpinning.
    await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Add default panels' })).toHaveCount(0);
    await expect(page.locator('button[title="Drag to reorder"]')).toHaveCount(0);
    await expect(page.locator('button[title="Unpin from Dashboard"]')).toHaveCount(0);
    await expect(page.locator('button[title="Expand to full width"], button[title="Shrink to half width"]')).toHaveCount(0);
  });

  test('Build has no Pin to Dashboard buttons (the Dashboard is the customer\'s)', async ({ page }) => {
    await page.getByRole('link', { name: 'Build' }).click();
    await expect(page.getByRole('heading', { name: 'Build', level: 1 })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Unscheduled').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('button[title="Pin to Dashboard"], button[title="Unpin from Dashboard"]')).toHaveCount(0);
  });

  // ── Sidebar navigation ─────────────────────────────────────────────────────

  test('sidebar shows the correct nav items for a stakeholder', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Monitor' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Demos' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Documents' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Chat' })).toBeVisible();

    // Settings is the customer's and admins' (staffing, stakeholders,
    // billing); Developer is developers-only.
    await expect(page.getByRole('link', { name: 'Settings' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'Developer' })).not.toBeVisible();
  });

  // ── Chat system ────────────────────────────────────────────────────────────

  // The chat system is picked per customer. Every customer is made to report
  // Realtime here, so the stakeholder's chat must load through the Realtime
  // `chats` function rather than CometChat.
  test("Chat uses the customer's chat system (Realtime)", async ({ page }) => {
    await page.route('**/functions/v1/users?type=customers', async (route) => {
      const res = await route.fetch();
      const customers = await res.json();
      await route.fulfill({
        response: res,
        json: customers.map((c: any) => ({ ...c, systems: { ...c.systems, chat: 'supabase_realtime' } })),
      });
    });
    const realtimeRequest = page.waitForRequest((req) => /\/functions\/v1\/chats\?/.test(req.url()), { timeout: 20_000 });

    await page.getByRole('link', { name: 'Chat' }).click();
    await page.waitForURL('**/chat', { timeout: 10_000 });
    const request = await realtimeRequest;
    // The Realtime chat list, fetched for this stakeholder.
    expect(new URL(request.url()).searchParams.get('user_id')).toBeTruthy();
  });

  // ── Access guard ───────────────────────────────────────────────────────────

  // The test stakeholder is only assigned to Spark-Portal; LuaLink is a real
  // client they aren't on.
  test('opening another initiative sends them back to their own dashboard with a message', async ({ page }) => {
    await page.goto('/lualink/dashboard');
    await expect(page.getByText("You don't have access to that initiative")).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/(?!lualink\/)[^/]+\/dashboard$/, { timeout: 20_000 });
  });

  // ── Demos panel ────────────────────────────────────────────────────────────

  test('Demos page opens under the client slug, without upload controls', async ({ page }) => {
    await page.getByRole('link', { name: 'Demos' }).click();
    await expect(page).toHaveURL(/\/[^/]+\/demos$/, { timeout: 10_000 });
    await expect(page.getByRole('heading', { name: 'Demos', level: 1 })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Loading/)).toHaveCount(0, { timeout: 20_000 });

    // Viewing is open to every role; uploading is developers/admins only.
    await expect(page.getByRole('button', { name: 'Upload Demo' })).toHaveCount(0);
  });

  // ── Roadmap panel ──────────────────────────────────────────────────────────

  test('Roadmap — page header and subtitle are visible', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByRole('heading', { name: 'Monitor', level: 1 })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Project timeline and progress')).toBeVisible();
  });

  test('Roadmap — "Projects Timeline" card title is visible', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Projects Timeline')).toBeVisible({ timeout: 15_000 });
  });

  // The timeline used to page by calendar year over a fixed 12-month grid.
  // It's now a 5-cycle sliding window over the team's real Linear cycles
  // (see roadmap-timeline.tsx's `allBuckets`/`WINDOW_SIZE`), with columns
  // labelled "Cycle <number>" instead of month names — there's no "current
  // year" concept anymore.

  test('Roadmap — cycle navigation controls render with cycle column labels', async ({ page }) => {
    await navigateToRoadmap(page);
    await expect(page.getByText('Projects Timeline')).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole('button', { name: 'Show earlier cycles' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Show later cycles' })).toBeVisible();

    // At least one "Cycle <number>" column label is rendered.
    await expect(timelineCard(page).locator('span').filter({ hasText: /^Cycle \d+$/ }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('Roadmap — clicking the earlier/later cycle arrows shifts the visible window', async ({ page }) => {
    await navigateToRoadmap(page);
    await expect(page.getByText('Projects Timeline')).toBeVisible({ timeout: 15_000 });

    const bucketLabels = () =>
      timelineCard(page).locator('span').filter({ hasText: /^Cycle \d+$/ }).allTextContents();

    await expect.poll(bucketLabels, { timeout: 10_000 }).not.toHaveLength(0);
    const before = await bucketLabels();

    const prevBtn = page.getByRole('button', { name: 'Show earlier cycles' });
    await expect(prevBtn).toBeEnabled({ timeout: 5_000 });
    await prevBtn.click();
    await expect.poll(bucketLabels).not.toEqual(before);

    // Going forward the same number of steps returns to the original window.
    await page.getByRole('button', { name: 'Show later cycles' }).click();
    await expect.poll(bucketLabels).toEqual(before);
  });

  test('Roadmap — project rows or empty state render after data loads', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Projects Timeline')).toBeVisible({ timeout: 15_000 });

    // Either project rows are shown, or the team has no Linear cycles at all
    // (see roadmap-timeline.tsx's "No cycles found for this team." branch).
    const expandBtn = timelineCard(page).getByRole('button', { name: /^Expand /i }).first();
    const emptyState = page.getByText('No cycles found for this team.');
    await expect(expandBtn.or(emptyState)).toBeVisible({ timeout: 15_000 });
  });

  test('Roadmap — clicking a project header expands it, and collapses it again', async ({ page }) => {
    await navigateToRoadmap(page);

    await expandFirstProject(page);

    // After expanding the accessible name should switch to "Collapse <project>"
    await expect(page.getByRole('button', { name: /^Collapse /i }).first()).toBeVisible({ timeout: 5_000 });

    await page.getByRole('button', { name: /^Collapse /i }).first().click();

    // After collapsing it should revert to "Expand <project>"
    await expect(page.getByRole('button', { name: /^Expand /i }).first()).toBeVisible({ timeout: 5_000 });
  });

  test('Roadmap — expanding a project shows individual milestone rows', async ({ page }) => {
    await navigateToRoadmap(page);

    await expandFirstProject(page);

    // Milestone rows contain a progress value or a target date inside the expanded view
    const milestoneRow = page.locator('[class*="MilestoneRow"], [class*="milestone"], [class*="rounded-full"]').first();
    await expect(milestoneRow).toBeVisible({ timeout: 10_000 });
  });

  test('Roadmap — clicking a milestone opens the detail card', async ({ page }) => {
    await navigateToRoadmap(page);
    await expandFirstProject(page);

    // Click the first clickable cycle-bar cell inside the expanded project's
    // milestone rows (components/roadmap/ProjectSummaryBar.tsx).
    const milestoneTarget = timelineCard(page).locator('[class*="cursor-pointer"]').first();
    await milestoneTarget.waitFor({ state: 'visible', timeout: 10_000 });
    await milestoneTarget.click();

    // Selecting a cycle/milestone always renders a "cycle details" card with
    // a close (X) button — see roadmap-timeline.tsx's `selection` block.
    await expect(page.getByRole('button', { name: 'Close cycle details' })).toBeVisible({ timeout: 5_000 });
  });

  test('Roadmap — closing the milestone detail card removes it', async ({ page }) => {
    await navigateToRoadmap(page);
    await expandFirstProject(page);

    const milestoneTarget = timelineCard(page).locator('[class*="cursor-pointer"]').first();
    await milestoneTarget.waitFor({ state: 'visible', timeout: 10_000 });
    await milestoneTarget.click();

    const closeBtn = page.getByRole('button', { name: 'Close cycle details' });
    await closeBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await closeBtn.click();

    await expect(closeBtn).not.toBeVisible({ timeout: 5_000 });
  });

  test('Roadmap — MetricsPanel shows project selector and date range filters', async ({ page }) => {
    await navigateToRoadmap(page);

    // Wait for metrics to finish loading
    await expect(page.getByText('Loading metrics…')).not.toBeVisible({ timeout: 20_000 });

    // Project selector dropdown
    await expect(page.getByRole('combobox').first()).toBeVisible({ timeout: 10_000 });

    // From / To date inputs
    await expect(page.locator('#metrics-date-from')).toBeVisible();
    await expect(page.locator('#metrics-date-to')).toBeVisible();
  });

  test('Roadmap — MetricsPanel date range filter shows Clear button when a date is set', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Loading metrics…')).not.toBeVisible({ timeout: 20_000 });

    await page.locator('#metrics-date-from').fill('2025-01-01');

    await expect(page.getByText('Clear')).toBeVisible({ timeout: 5_000 });

    await page.getByText('Clear').click();
    await expect(page.locator('#metrics-date-from')).toHaveValue('');
  });

  test('Roadmap — "Cycle Scope vs Completed" card title is visible', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Loading metrics…')).not.toBeVisible({ timeout: 20_000 });

    await expect(page.getByText('Cycle Scope vs Completed')).toBeVisible({ timeout: 10_000 });
  });

  test('Roadmap — "Cycle Scope vs Completed" renders a chart or empty state', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Cycle Scope vs Completed')).toBeVisible({ timeout: 20_000 });

    // Recharts outputs an <svg> inside the card; if there is no data the card is still visible
    const cycleCard = page.locator('div').filter({ hasText: /^Cycle Scope vs Completed/ }).first();
    const chartSvg  = cycleCard.locator('svg').first();
    const noData    = cycleCard.getByText(/no (data|cycles)/i);
    await expect(chartSvg.or(noData)).toBeVisible({ timeout: 10_000 });
  });

  test('Roadmap — "Issues by Status" card title is visible', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Loading metrics…')).not.toBeVisible({ timeout: 20_000 });

    await expect(page.getByText('Issues by Status')).toBeVisible({ timeout: 10_000 });
  });

  test('Roadmap — "Issues by Status" renders a chart or empty state', async ({ page }) => {
    await navigateToRoadmap(page);

    await expect(page.getByText('Issues by Status')).toBeVisible({ timeout: 20_000 });

    const statusCard = page.locator('div').filter({ hasText: /^Issues by Status/ }).first();
    const chartSvg   = statusCard.locator('svg').first();
    const noData     = statusCard.getByText(/no (data|issues)/i);
    await expect(chartSvg.or(noData)).toBeVisible({ timeout: 10_000 });
  });

});
