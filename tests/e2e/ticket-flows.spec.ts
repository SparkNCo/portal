import { test, expect, type Page, type Request } from '@playwright/test';
import { fillLoginForm } from './helpers';

// The client's core ticket flows, as a customer: Request a Feature, Report a
// Bug, answering a Business Review question, and recording a UAT result.
//
// Nothing here reaches Linear or writes to the database. Every write these
// flows make (create issue, answer, UAT result, marking a ticket seen) is
// answered by the test with fixed data, after checking what the page sent.
// The tickets the modal opens are fixtures too. Any other write the page
// tries is blocked and fails the test (see guardWrites), so a new write added
// to these flows later can't slip through to production unnoticed.
//
// Run on its own: npx playwright test --project=tickets

type Captured = { url: string; method: string; body: any };

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

// Blocks every write to the edge functions or the database that a test
// didn't mock on purpose, and remembers it. Auth (sign-in) is left alone.
// Registered first: routes added later (the mocks) take precedence.
async function guardWrites(page: Page): Promise<Captured[]> {
  const blocked: Captured[] = [];
  const handler = async (route: any, request: Request) => {
    if (!WRITE_METHODS.has(request.method())) {
      return route.fallback();
    }
    blocked.push({ url: request.url(), method: request.method(), body: request.postData() });
    return route.fulfill({ status: 418, contentType: 'application/json', body: '{"error":"blocked by test"}' });
  };
  await page.route('**/functions/v1/**', handler);
  await page.route('**/rest/v1/**', handler);
  return blocked;
}

// Replies to `method url` with `body`, and records what the page sent.
async function mockJson(page: Page, url: string, method: string, body: unknown, sink?: Captured[]) {
  await page.route(url, async (route, request) => {
    if (request.method() !== method) {
      return route.fallback();
    }
    sink?.push({ url: request.url(), method, body: request.postDataJSON?.() ?? null });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

// Signs in as the client-side test account in `envEmail` (a customer, or a
// stakeholder) and returns the slug of the client they landed on.
async function signInAsClient(page: Page, envEmail: 'TEST_CUSTOMER_EMAIL' | 'TEST_HOLDER_EMAIL'): Promise<string> {
  const email = process.env[envEmail];
  const password = process.env.TEST_PASSWORD;
  if (!email || !password) test.skip(true, `${envEmail} / TEST_PASSWORD not set`);
  await page.goto('/');
  await fillLoginForm(page, email!, password!);
  await page.waitForURL('**/dashboard', { timeout: 30_000 });
  return new URL(page.url()).pathname.split('/')[1]!;
}

async function signInAsCustomer(page: Page): Promise<string> {
  return signInAsClient(page, 'TEST_CUSTOMER_EMAIL');
}

// A ticket as GET /issues returns it, with what the list and modal read.
function fixtureIssue(id: string, state: 'Business Review' | 'UAT', title: string) {
  const now = new Date().toISOString();
  return {
    id,
    identifier: 'E2E-1',
    branchName: 'feat/e2e-1-fixture',
    title,
    description: 'Fixture ticket for the e2e ticket flows.',
    priorityLabel: 'Medium',
    state: { name: state },
    labels: { nodes: [] },
    project: { id: 'e2e-project', name: 'E2E Project' },
    cycle: null,
    comments: { nodes: [] },
    attachments: { nodes: [] },
    createdAt: now,
    updatedAt: now,
  };
}

// The ticket lists, the deep-linked ticket and the modal's side requests,
// all answered with fixtures (reads included, so the test doesn't depend on
// what's in Linear today).
async function mockTicket(page: Page, issue: ReturnType<typeof fixtureIssue>) {
  await page.route('**/functions/v1/issues?*', (route, request) =>
    request.method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([issue]) })
      : route.fallback(),
  );
  await mockJson(page, '**/functions/v1/issues/by-id?*', 'GET', issue);
  await mockJson(page, '**/functions/v1/issues/attachments?*', 'GET', []);
  // Opening a ticket marks it seen (a write to issue_views): answered here.
  await mockJson(page, '**/functions/v1/issues/seen', 'POST', { ok: true });
}

let blockedWrites: Captured[] = [];

test.beforeEach(async ({ page }) => {
  blockedWrites = await guardWrites(page);
});

test.afterEach(() => {
  // Every write a flow makes has to be mocked on purpose.
  expect(blockedWrites, `Unmocked writes reached the network:\n${JSON.stringify(blockedWrites, null, 2)}`).toEqual([]);
});

// ── Request a Feature / Report a Bug ─────────────────────────────────────────

test.describe('Creating tickets', () => {
  test('Request a Feature sends the title, description and criteria, and confirms with the new ticket', async ({ page }) => {
    const created: Captured[] = [];
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-1', identifier: 'E2E-101' } }, created);

    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    const form = page.getByRole('tabpanel', { name: 'Request a Feature' });
    await form.getByLabel('Title', { exact: true }).fill('E2E: export the roadmap as PDF');
    await form.getByRole('button', { name: 'Continue' }).click();
    await form.getByLabel('Description').first().click();
    await page.keyboard.type('Let clients download the roadmap.');
    await form.getByLabel('Criterion 1').fill('A PDF downloads with every milestone');
    await form.getByRole('button', { name: 'Submit Feature Request' }).click();

    await expect(page.getByText('Feature request submitted: E2E-101')).toBeVisible({ timeout: 15_000 });
    expect(created).toHaveLength(1);
    const sent = created[0]!.body;
    expect(sent).toMatchObject({
      title: 'E2E: export the roadmap as PDF',
      type: 'feature',
      slug,
      priority: 'medium',
      requestedBy: process.env.TEST_CUSTOMER_EMAIL,
    });
    expect(sent.description).toContain('### Feature Description');
    expect(sent.description).toContain('Let clients download the roadmap.');
    expect(sent.description).toContain('### Criteria\n- A PDF downloads with every milestone');
    expect(sent.projectId).toBeUndefined();
  });

  test('Report a Bug sends the steps and expected/actual behavior, and confirms with the new ticket', async ({ page }) => {
    const created: Captured[] = [];
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-2', identifier: 'E2E-202' } }, created);

    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    await page.getByRole('tab', { name: 'Report a Bug' }).click();
    const form = page.getByRole('tabpanel', { name: 'Report a Bug' });
    await form.getByLabel('Title', { exact: true }).fill('E2E: login button does nothing');
    await form.getByRole('button', { name: 'Continue' }).click();
    await form.getByLabel('Step 1').fill('Open the login page');
    await form.getByLabel('Expected').first().click();
    await page.keyboard.type('I am signed in');
    await form.getByLabel('Actual').first().click();
    await page.keyboard.type('Nothing happens');
    await form.getByRole('button', { name: 'Submit Bug Report' }).click();

    await expect(page.getByText('Bug reported: E2E-202')).toBeVisible({ timeout: 15_000 });
    expect(created).toHaveLength(1);
    const sent = created[0]!.body;
    expect(sent).toMatchObject({ title: 'E2E: login button does nothing', type: 'bug', slug });
    expect(sent.description).toContain('### Steps to Reproduce\n1. Open the login page');
    expect(sent.description).toContain('### Expected Behavior\nI am signed in');
    expect(sent.description).toContain('### Actual Behavior\nNothing happens');
  });

  test('a failed create says so and keeps what was typed', async ({ page }) => {
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
    await page.route('**/functions/v1/issues/create', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Linear is down"}' }),
    );

    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);
    const form = page.getByRole('tabpanel', { name: 'Request a Feature' });
    await form.getByLabel('Title', { exact: true }).fill('E2E: keep my text');
    await form.getByRole('button', { name: 'Continue' }).click();
    await form.getByRole('button', { name: 'Submit Feature Request' }).click();

    await expect(page.getByText('Failed to submit feature request. Please try again.')).toBeVisible({ timeout: 15_000 });
    await expect(form.getByRole('alert')).toContainText('Failed to submit feature request');
    await expect(form.getByLabel('Title', { exact: true })).toHaveValue('E2E: keep my text');
  });

  test('similar tickets: the loader stops when none are found, the search fails or it never answers', async ({ page }) => {
    let mode: 'fail' | 'none' | 'malformed' | 'hang' = 'fail';
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', []);
    await page.route('**/functions/v1/issues/similar?*', async (route) => {
      if (mode === 'hang') return; // never answered
      if (mode === 'fail') {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: mode === 'none' ? '[]' : '{"oops":true}' });
    });
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    const form = page.getByRole('tabpanel', { name: 'Request a Feature' });
    const title = form.getByLabel('Title', { exact: true });
    const loader = form.getByTitle('Looking for similar tickets…');
    const failed = form.getByText("Couldn't check for similar tickets.");
    const none = form.getByText('No similar tickets found');

    await title.fill('Export the roadmap');
    await expect(loader).toBeVisible();
    await expect(failed).toBeVisible({ timeout: 10_000 });
    await expect(loader).toHaveCount(0);
    await expect(none).toHaveCount(0);
    // It never blocks the form.
    await expect(form.getByRole('button', { name: 'Continue' })).toBeEnabled();

    mode = 'none';
    await form.getByRole('button', { name: 'Try again' }).click();
    await expect(loader).toBeVisible();
    await expect(none).toBeVisible({ timeout: 10_000 });
    await expect(failed).toHaveCount(0);
    await expect(loader).toHaveCount(0);

    mode = 'malformed';
    await title.fill('Export the roadmap as PDF');
    await expect(failed).toBeVisible({ timeout: 10_000 });
    await expect(loader).toHaveCount(0);

    // No answer at all: gives up by itself.
    mode = 'hang';
    await title.fill('Export the roadmap as a PDF file');
    await expect(loader).toBeVisible();
    await expect(failed).toBeVisible({ timeout: 20_000 });
    await expect(loader).toHaveCount(0);

    // Too short to search: nothing left on screen.
    await title.fill('abc');
    await expect(failed).toHaveCount(0);
    await expect(loader).toHaveCount(0);
  });

  test('Build search hides the panels without matches, sums up what it found and clears', async ({ page }) => {
    const br = { ...fixtureIssue('e2e-s1', 'Business Review', 'Export the report'), branchName: 'feat/spa-11-x', identifier: 'SPA-11' };
    const uat = { ...fixtureIssue('e2e-s2', 'UAT', 'Login on mobile'), branchName: 'feat/spa-22-x', identifier: 'SPA-22' };
    await mockTicket(page, br);
    // Each list only answers with its own statuses, like the real one.
    await page.route('**/functions/v1/issues?*', (route, request) => {
      if (request.method() !== 'GET') return route.fallback();
      const statuses = (new URL(request.url()).searchParams.get('ticket_statuses') ?? '').split(',').filter(Boolean);
      const list = [br, uat].filter((i) => statuses.length === 0 || statuses.includes(i.state.name));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list) });
    });
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    const panel = (name: string) => page.getByRole('main').getByRole('heading', { level: 3, name, exact: true });
    const names = ['Input Required', 'Verification Required', 'Awaiting Deployment', 'Bugs', 'Recently Created', 'Deployed', 'Unscheduled'];
    const expectPanels = async (shown: string[]) => {
      for (const name of names) {
        await expect(panel(name)).toBeVisible({ visible: shown.includes(name), timeout: 15_000 });
      }
    };
    // No search: all of them, empty or not.
    await expectPanels(names);

    const search = page.getByPlaceholder('Search by title or code...');
    await search.fill('spa-22');
    await expectPanels(['Verification Required', 'Recently Created']);
    // In two panels, but one ticket.
    await expect(page.getByText('1 ticket in 2 panels')).toBeVisible();

    await search.fill('zzzz');
    await expectPanels([]);
    await expect(page.getByText('No tickets match “zzzz”.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expectPanels(names);

    await search.fill('export');
    await expect(page.getByText('1 ticket in 2 panels')).toBeVisible();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expectPanels(names);
  });

  test('the release picker is disabled for a project without releases', async ({ page }) => {
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [
      { id: 'p-none', name: 'E2E No releases' },
      { id: 'p-some', name: 'E2E With releases' },
    ]);
    await page.route('**/functions/v1/issues/milestones?*', (route, request) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(request.url().includes('p-some') ? [{ id: 'r-1', name: 'E2E Release', targetDate: null }] : []),
      }),
    );
    await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    const form = page.getByRole('tabpanel', { name: 'Request a Feature' });
    await form.getByLabel('Title', { exact: true }).fill('E2E: releases');
    await form.getByRole('button', { name: 'Continue' }).click();
    const release = form.getByLabel(/^Release/);

    await form.getByLabel('Project').click();
    await page.getByRole('option', { name: 'E2E No releases' }).click();
    await expect(release).toContainText('No releases for this project');
    await expect(release).toBeDisabled();

    await form.getByLabel('Project').click();
    await page.getByRole('option', { name: 'E2E With releases' }).click();
    await expect(release).toBeEnabled();
    await expect(release).toContainText('No release');
    await release.click();
    await page.getByRole('option', { name: 'E2E Release' }).click();
    await expect(release).toContainText('E2E Release');

    // A ticket doesn't need a release: back to none (SPA-756).
    await release.click();
    await page.getByRole('option', { name: 'No release', exact: true }).click();
    await expect(release).toContainText('No release');
  });

  for (const kind of ['Request a Feature', 'Report a Bug'] as const) {
    test(`${kind}: a release without a number asks first, and can be created anyway`, async ({ page }) => {
      const created: Captured[] = [];
      await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [{ id: 'p-1', name: 'E2E Project' }]);
      await mockJson(page, '**/functions/v1/issues/milestones?*', 'GET', [
        { id: 'r-1', name: '2.1: Numbered', targetDate: null },
        { id: 'r-2', name: 'Free Offer', targetDate: null },
      ]);
      await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
      await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-1', identifier: 'E2E-301' } }, created);
      const slug = await signInAsCustomer(page);
      await page.goto(`/${slug}/build`);
      await page.getByRole('tab', { name: kind }).click();

      const form = page.getByRole('tabpanel', { name: kind });
      const send = async (release: string) => {
        await form.getByLabel('Title', { exact: true }).fill('E2E: release number');
        const more = form.getByRole('button', { name: 'Continue' });
        if (await more.isVisible()) await more.click();
        await form.getByLabel(/^Release/).click();
        await page.getByRole('option', { name: release }).click();
        await form.getByRole('button', { name: /^Submit/ }).click();
      };
      const modal = page.getByRole('alertdialog');

      await send('Free Offer');
      await expect(modal).toContainText('This release has no number');
      await expect(modal).toContainText('Free Offer');
      await modal.getByRole('button', { name: 'Go back' }).click();
      await expect(modal).toHaveCount(0);
      expect(created).toHaveLength(0);

      await form.getByRole('button', { name: /^Submit/ }).click();
      await modal.getByRole('button', { name: 'Create anyway' }).click();
      await expect(page.getByText(/E2E-301/)).toBeVisible({ timeout: 15_000 });
      expect(created).toHaveLength(1);
      expect(created[0]!.body.projectMilestoneId).toBe('r-2');

      // With a number: straight away.
      await send('2.1: Numbered');
      await expect.poll(() => created.length).toBe(2);
      await expect(modal).toHaveCount(0);
      expect(created[1]!.body.projectMilestoneId).toBe('r-1');
    });
  }

  for (const kind of ['Request a Feature', 'Report a Bug'] as const) {
    test(`${kind}: a similar ticket asks first, and can be created anyway`, async ({ page }) => {
      const created: Captured[] = [];
      let similar: unknown[] = [{ id: 'sim-1', score: 0.93, metadata: { title: 'Export reports as PDF' } }];
      const searched: URL[] = [];
      await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [{ id: 'p-1', name: 'E2E Project' }]);
      await mockJson(page, '**/functions/v1/issues/milestones?*', 'GET', []);
      await page.route('**/functions/v1/issues/similar?*', (route, request) => {
        searched.push(new URL(request.url()));
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(similar) });
      });
      await mockJson(page, '**/functions/v1/issues/by-id?*', 'GET', { ...fixtureIssue('sim-1', 'UAT', 'Export reports as PDF'), labels: { nodes: [] } });
      // Opening the similar one marks it as seen.
      await mockJson(page, '**/functions/v1/issues/seen', 'POST', { ok: true });
      await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-2', identifier: 'E2E-302' } }, created);
      const slug = await signInAsCustomer(page);
      await page.goto(`/${slug}/build`);
      await page.getByRole('tab', { name: kind }).click();

      const form = page.getByRole('tabpanel', { name: kind });
      const fill = async (title: string) => {
        await form.getByLabel('Title', { exact: true }).fill(title);
        const more = form.getByRole('button', { name: 'Continue' });
        if (await more.isVisible()) await more.click();
      };
      const submit = () => form.getByRole('button', { name: /^Submit/ }).click();
      const modal = page.getByRole('alertdialog');

      // Right away: the hint above the title hasn't searched yet.
      await fill('E2E: export the reports');
      await submit();
      await expect(modal).toContainText('This may already exist');
      await expect(modal.getByRole('button', { name: /Export reports as PDF/ })).toBeVisible();
      // Bugs and features alike, from either form (SPA-644).
      expect(searched.length).toBeGreaterThan(0);
      expect(searched.every((url) => !url.searchParams.has('kind'))).toBe(true);

      // It opens on top, and the warning is still there after.
      await modal.getByRole('button', { name: /Export reports as PDF/ }).click();
      const ticket = page.getByRole('dialog', { name: 'Export reports as PDF' });
      await expect(ticket).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(ticket).toHaveCount(0);
      await modal.getByRole('button', { name: 'Go back' }).click();
      await expect(modal).toHaveCount(0);
      expect(created).toHaveLength(0);
      await expect(form.getByLabel('Title', { exact: true })).toHaveValue('E2E: export the reports');

      await submit();
      await modal.getByRole('button', { name: 'Create anyway' }).click();
      await expect(page.getByText(/E2E-302/)).toBeVisible({ timeout: 15_000 });
      expect(created).toHaveLength(1);

      // Nothing similar: straight away.
      similar = [];
      await fill('E2E: something else entirely');
      await submit();
      await expect.poll(() => created.length).toBe(2);
      await expect(modal).toHaveCount(0);
    });
  }

  test('Bulk Import asks once about every draft that looks like an existing ticket', async ({ page }) => {
    const created: Captured[] = [];
    const draft = (title: string) => ({
      type: 'feature', title, description: '', items: [], expected: '', actual: '', projectId: 'p-1', milestoneId: '', priority: 'medium', sourceExcerpt: '',
    });
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [{ id: 'p-1', name: 'E2E Project' }]);
    await mockJson(page, '**/functions/v1/issues/milestones?*', 'GET', []);
    await mockJson(page, '**/functions/v1/suggested-features/bulk-import', 'POST', {
      drafts: [draft('E2E duplicate one'), draft('E2E brand new'), draft('E2E duplicate two')],
    });
    await page.route('**/functions/v1/issues/similar?*', (route) => {
      const q = new URL(route.request().url()).searchParams.get('q') ?? '';
      const body = q.includes('duplicate') ? [{ id: 'sim-1', score: 0.9, metadata: { title: `Existing ${q}` } }] : [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.route('**/functions/v1/issues/by-id?*', (route) => route.fulfill({ status: 404, body: '{}' }));
    await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-4', identifier: 'E2E-304' } }, created);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);
    await page.getByRole('button', { name: 'Bulk Import' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bulk Import' });
    await dialog.getByLabel('Notes').fill('Three things to do, two of them not new');
    await dialog.getByRole('button', { name: /^Analyze/ }).click();
    await dialog.getByRole('button', { name: 'Create 3 tickets' }).click();

    const modal = page.getByRole('alertdialog');
    await expect(modal).toContainText('2 of your tickets look like existing ones');
    await expect(modal.getByRole('button', { name: /^Existing E2E duplicate/ })).toHaveText([/duplicate one/, /duplicate two/]);
    await expect(modal).not.toContainText('brand new');
    expect(created).toHaveLength(0);
    await modal.getByRole('button', { name: 'Create anyway' }).click();
    await expect.poll(() => created.length, { timeout: 15_000 }).toBe(3);
  });

  test("a search that fails doesn't stop a ticket from being created", async ({ page }) => {
    const created: Captured[] = [];
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [{ id: 'p-1', name: 'E2E Project' }]);
    await mockJson(page, '**/functions/v1/issues/milestones?*', 'GET', []);
    await page.route('**/functions/v1/issues/similar?*', (route) => route.fulfill({ status: 500, body: '{}' }));
    await mockJson(page, '**/functions/v1/issues/create', 'POST', { issue: { id: 'new-3', identifier: 'E2E-303' } }, created);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);
    const form = page.getByRole('tabpanel', { name: 'Request a Feature' });
    await form.getByLabel('Title', { exact: true }).fill('E2E: search is down');
    await form.getByRole('button', { name: 'Continue' }).click();
    await form.getByRole('button', { name: /^Submit/ }).click();
    await expect.poll(() => created.length, { timeout: 15_000 }).toBe(1);
  });

  test('one form at a time, by mouse or keyboard, and each keeps its draft', async ({ page }) => {
    await mockJson(page, '**/functions/v1/issues/projects?*', 'GET', [
      { id: 'p-1', name: 'E2E One' },
      { id: 'p-2', name: 'E2E Two' },
    ]);
    await mockJson(page, '**/functions/v1/issues/milestones?*', 'GET', []);
    await mockJson(page, '**/functions/v1/issues/similar?*', 'GET', []);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build`);

    const featureTab = page.getByRole('tab', { name: 'Request a Feature' });
    const bugTab = page.getByRole('tab', { name: 'Report a Bug' });
    const feature = page.getByRole('tabpanel', { name: 'Request a Feature' });
    const bug = page.getByRole('tabpanel', { name: 'Report a Bug' });
    await expect(featureTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await expect(page.getByRole('tabpanel')).toHaveCount(1);

    await feature.getByLabel('Title', { exact: true }).fill('Draft feature');
    await feature.getByRole('button', { name: 'Continue' }).click();
    await feature.getByLabel('Description').first().click();
    await page.keyboard.type('Draft description');
    await feature.getByLabel('Criterion 1').fill('Draft criterion');
    await feature.locator('input[type="file"]').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    // Why it can't be sent yet.
    await expect(feature.getByText('Choose a project to submit.')).toBeVisible();
    await expect(feature.getByRole('button', { name: 'Submit Feature Request' })).toBeDisabled();

    // Keyboard: one tab stop, arrows switch and move focus.
    await featureTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(bugTab).toBeFocused();
    await expect(bugTab).toHaveAttribute('aria-selected', 'true');
    await expect(featureTab).toHaveAttribute('tabindex', '-1');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(bug).toBeVisible();
    // Bulk Import (features and bugs) is there with either form, and opens.
    await page.getByRole('button', { name: 'Bulk Import' }).click();
    await expect(page.getByRole('dialog', { name: 'Bulk Import' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await bug.getByLabel('Title', { exact: true }).fill('Draft bug');
    await bug.getByRole('button', { name: 'Continue' }).click();
    await bug.getByLabel('Step 1').fill('Draft step');

    await featureTab.click();
    await expect(feature.getByLabel('Title', { exact: true })).toHaveValue('Draft feature');
    await expect(feature.getByText('Draft description')).toBeVisible();
    await expect(feature.getByLabel('Criterion 1')).toHaveValue('Draft criterion');
    await expect(feature.getByText('draft.txt')).toBeVisible();

    await bugTab.click();
    await expect(bug.getByLabel('Title', { exact: true })).toHaveValue('Draft bug');
    await expect(bug.getByLabel('Step 1')).toHaveValue('Draft step');

    // Phones: no sideways scroll with either form.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const tab of [featureTab, bugTab]) {
        await tab.click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      }
    }
  });
});

// ── Business Review: answering a question ────────────────────────────────────

test.describe('Business Review', () => {
  test('the client answers an open question, and the decision is sent and shown', async ({ page }) => {
    const issue = fixtureIssue('e2e-br-issue', 'Business Review', 'E2E: Business Review ticket');
    const question = {
      id: 'e2e-decision-1',
      issue_id: issue.id,
      owner_email: 'dev@example.com',
      question: 'Should the export include archived milestones?',
      decision: null,
      decision_by: null,
      decided_at: null,
      posted_to_linear: false,
      created_at: new Date().toISOString(),
      type: 'question',
    };
    const answered: Captured[] = [];
    await mockTicket(page, issue);
    await mockJson(page, '**/rest/v1/decisions?*', 'GET', [question]);
    await mockJson(page, '**/functions/v1/test-executions?*', 'GET', []);
    await page.route('**/functions/v1/issues/decision', async (route, request) => {
      if (request.method() !== 'PATCH') {
        return route.fallback();
      }
      const body = request.postDataJSON();
      answered.push({ url: request.url(), method: 'PATCH', body });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...question, decision: body.decision, decision_by: body.decisionEmail, decided_at: new Date().toISOString() }),
      });
    });

    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build?issueId=${issue.id}&tab=decisions`);

    await expect(page.getByText('Should the export include archived milestones?')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Submit your decision' }).click();
    await page.getByLabel('Your decision').click();
    await page.keyboard.type('No, only active ones.');
    await page.getByRole('button', { name: 'Submit decision' }).click();

    await expect(page.getByText('No, only active ones.')).toBeVisible({ timeout: 15_000 });
    expect(answered).toHaveLength(1);
    expect(answered[0]!.body).toMatchObject({
      decisionId: question.id,
      decision: 'No, only active ones.',
      decisionEmail: process.env.TEST_CUSTOMER_EMAIL,
      slug,
    });
  });
});

// ── Priority: the client can change it from the ticket modal ─────────────────

test.describe('Ticket priority', () => {
  for (const [who, envEmail] of [
    ['customer', 'TEST_CUSTOMER_EMAIL'],
    ['stakeholder', 'TEST_HOLDER_EMAIL'],
  ] as const) {
    test(`a ${who} changes a ticket's priority from the ticket modal; status stays read-only`, async ({ page }) => {
      const issue = fixtureIssue(`e2e-priority-${who}`, 'Business Review', `E2E: priority ticket (${who})`);
      const edits: Captured[] = [];
      await mockTicket(page, issue);
      await mockJson(page, '**/rest/v1/decisions?*', 'GET', []);
      await mockJson(page, '**/functions/v1/test-executions?*', 'GET', []);
      await mockJson(page, '**/functions/v1/issues/edit', 'PATCH', { success: true, issue: { ...issue, priorityLabel: 'High' } }, edits);

      const slug = await signInAsClient(page, envEmail);
      await page.goto(`/${slug}/build?issueId=${issue.id}`);

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText(issue.title)).toBeVisible({ timeout: 20_000 });

      // The priority plate is a picker for them now... (the plate is the
      // InlineSelect trigger, the only button carrying aria-busy; the menu's
      // options have the same names).
      const plate = (label: string) => dialog.locator('button[aria-busy]').filter({ hasText: new RegExp(`^${label}$`) });
      await plate('Medium').click();
      await page.getByRole('button', { name: 'High', exact: true }).click();

      await expect(plate('High')).toBeVisible({ timeout: 15_000 });
      expect(edits).toHaveLength(1);
      expect(edits[0]!.body).toMatchObject({
        issueId: issue.id,
        priority: 'high',
        slug,
        actorEmail: process.env[envEmail],
      });

      // ...while the status plate is still a plain badge (developers/admins only).
      await expect(dialog.getByText('Business Review', { exact: true }).first()).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Business Review', exact: true })).toHaveCount(0);
    });
  }
});

// ── UAT: recording the client's result ───────────────────────────────────────

test.describe('Acceptance testing (UAT)', () => {
  test('the client records a UAT result for an approved test case', async ({ page }) => {
    const issue = fixtureIssue('e2e-uat-issue', 'UAT', 'E2E: UAT ticket');
    const execution = {
      id: 'e2e-execution-1',
      test_id: 'e2e-test-1',
      issue_id: issue.id,
      expected: 'The PDF lists every milestone',
      status: 'approved',
      results: [],
      created_by: 'dev@example.com',
      test: { title: 'Export the roadmap', steps: [{ order: 1, description: 'Click Export' }] },
    };
    const recorded: Captured[] = [];
    await mockTicket(page, issue);
    await mockJson(page, '**/rest/v1/decisions?*', 'GET', []);
    await mockJson(page, '**/functions/v1/test-executions?*', 'GET', [execution]);
    await page.route('**/functions/v1/test-executions/result', async (route, request) => {
      if (request.method() !== 'PATCH') {
        return route.fallback();
      }
      const body = request.postDataJSON();
      recorded.push({ url: request.url(), method: 'PATCH', body });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...execution, results: [{ text: body.result, recorded_by: body.recorded_by, kind: 'uat', recorded_at: new Date().toISOString() }] }),
      });
    });

    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/build?issueId=${issue.id}&tab=tests`);

    await expect(page.getByText('Export the roadmap')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Record UAT' }).click();
    await page.getByPlaceholder('Describe what actually happened…').fill('Works: all milestones are in the PDF.');
    await page.getByRole('button', { name: 'Save UAT' }).click();

    await expect(page.getByText('Works: all milestones are in the PDF.')).toBeVisible({ timeout: 15_000 });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.body).toMatchObject({
      execution_id: execution.id,
      result: 'Works: all milestones are in the PDF.',
      recorded_by: process.env.TEST_CUSTOMER_EMAIL,
      kind: 'uat',
      attachments: [],
    });
  });
});

// ── Projects Timeline: a project's own bars ──────────────────────────────────

test.describe('Projects Timeline', () => {
  const day = 24 * 60 * 60 * 1000;
  const cycles = [1, 2, 3, 4, 5].map((n) => ({
    id: `cy-${n}`,
    number: n,
    startsAt: new Date(Date.now() + (n - 3) * 14 * day - 7 * day).toISOString(),
    endsAt: new Date(Date.now() + (n - 3) * 14 * day + 7 * day).toISOString(),
    isActive: n === 3,
  }));
  const node = (id: string, name: string) => ({ id, name, targetDate: null, status: { name: 'In Progress', color: '#f00' }, projectMilestones: { nodes: [] } });

  async function mockRoadmap(page: Page, projectCycles: 'ok' | 'fail', asked: string[]) {
    await page.route(/\/functions\/v1\/roadmap\/?\?/, (route, request) => {
      const params = new URL(request.url()).searchParams;
      const answer = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (params.has('projectCycles')) {
        return projectCycles === 'fail' ? answer({ error: 'down' }, 500) : answer({ 'pr-1': ['cy-2', 'cy-3'] });
      }
      if (params.get('cycleId')) {
        asked.push(`${params.get('cycleId')} ${params.get('projectId')} ${params.get('milestoneId')}`);
        return answer({ nodes: [], pageInfo: { hasNextPage: false, endCursor: null } });
      }
      const active = params.get('group') === 'active';
      return answer({
        initiative: { id: 'i', projects: { nodes: active ? [node('pr-1', 'E2E Busy'), node('pr-2', 'E2E Idle')] : [], pageInfo: { hasNextPage: false } } },
        cycles: { nodes: active ? cycles : [], pageInfo: { hasNextPage: false } },
      });
    });
  }

  test('a project without releases shows bars for the cycles it has tickets in, and one filters by it', async ({ page }) => {
    const asked: string[] = [];
    await mockRoadmap(page, 'ok', asked);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/monitor`);

    const bars = page.getByRole('button', { name: /^View E2E Busy issues in / });
    await expect(bars).toHaveCount(2, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /^View E2E Idle issues in / })).toHaveCount(0);
    await expect(page.getByText(/^\d+ releases?$/)).toHaveCount(0);

    await page.getByRole('button', { name: 'View E2E Busy issues in #3' }).click();
    await expect(page.getByRole('button', { name: 'Close cycle details' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View E2E Busy issues in #3' })).toHaveAttribute('aria-pressed', 'true');
    expect(asked).toContain('cy-3 pr-1 null');

    // The rest of the row still opens the whole project.
    await page.getByRole('button', { name: /E2E Idle tickets$/ }).click();
    await expect(page.getByRole('heading', { name: 'E2E Idle' }).nth(1)).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    // The charts below take a moment to fit the new width.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("the timeline still shows when the bars can't be loaded", async ({ page }) => {
    await mockRoadmap(page, 'fail', []);
    const slug = await signInAsCustomer(page);
    await page.goto(`/${slug}/monitor`);
    await expect(page.getByRole('heading', { name: 'E2E Busy' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /^View E2E Busy issues in / })).toHaveCount(0);
  });
});

// ── Monitor: release cards ───────────────────────────────────────────────────

test('release cards: in date order with their status, past ones hidden, and one lists its tickets', async ({ page }) => {
  const asked: string[] = [];
  const day = (offset: number) => {
    const d = new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const m = (id: string, name: string, offset: number, closed: number, total: number, projectName: string) => ({
    id, name, targetDate: day(offset), closed, total, projectName,
  });
  await page.route(/\/functions\/v1\/roadmap\/?\?/, (route, request) => {
    const params = new URL(request.url()).searchParams;
    const answer = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (params.has('releases')) {
      return answer({
        releases: [
          m('m-30', '3.0: Later', 60, 0, 2, 'E2E Two'),
          m('m-20', '2.0: Next', 5, 1, 2, 'E2E One'),
          m('m-21a', '2.1: Auth', 20, 0, 1, 'E2E One'),
          m('m-21b', '2.1: Admin', 25, 0, 1, 'E2E Two'),
          m('m-19', '1.9: Late', -5, 1, 2, 'E2E One'),
          m('m-18', '1.8: Out', -30, 2, 2, 'E2E One'),
        ],
        others: [{ id: 'o-1', name: 'E2E Free Offer', projectName: 'E2E One', url: 'https://linear.app/e2e', finished: false }],
      });
    }
    if (params.get('milestoneIds')) {
      asked.push(params.get('milestoneIds')!);
      return answer({
        nodes: [{ id: 'i-1', identifier: 'SPA-901', title: 'E2E release ticket', priorityLabel: 'Medium', state: { name: 'QA' }, project: { id: 'p', name: 'E2E Two' }, labels: { nodes: [] } }],
        pageInfo: { hasNextPage: false, endCursor: null },
      });
    }
    const active = params.get('group') === 'active';
    return answer({
      initiative: { id: 'i', projects: { nodes: active ? [{ id: 'pr-1', name: 'E2E One', targetDate: null, status: { name: 'In Progress' }, projectMilestones: { nodes: [] } }] : [], pageInfo: { hasNextPage: false } } },
      cycles: { nodes: active ? [{ id: 'cy-1', number: 1, startsAt: new Date().toISOString(), endsAt: new Date().toISOString(), isActive: true }] : [], pageInfo: { hasNextPage: false } },
    });
  });
  const slug = await signInAsCustomer(page);
  await page.goto(`/${slug}/monitor`);

  const region = page.getByRole('region', { name: 'Releases' });
  const cards = region.getByRole('button', { name: /^Release / });
  await expect(cards).toHaveCount(4, { timeout: 20_000 });
  await expect(cards.nth(0)).toContainText(/1\.9\s*Past due/);
  await expect(cards.nth(1)).toContainText(/2\.0\s*In progress/);
  await expect(cards.nth(2)).toContainText(/2\.1\s*Planned/);
  await expect(cards.nth(3)).toContainText(/3\.0\s*Planned/);

  // Only the one whose projects don't agree on the date says so.
  await expect(region.getByText('Dates differ, latest shown')).toHaveCount(1);
  await expect(cards.nth(2)).toContainText('Dates differ, latest shown');
  // Renaming releases isn't the client's: no warning.
  await expect(region.getByText(/has no number/)).toHaveCount(0);

  // Released ones show, but can't be picked: not a button (SPA-757).
  await expect(region.getByText('Released', { exact: true })).toBeVisible();
  await expect(cards.filter({ hasText: '1.8' })).toHaveCount(0);

  // Both projects' milestones, in one list.
  await cards.filter({ hasText: '2.1' }).click();
  await expect(page.getByRole('heading', { name: 'Release 2.1' })).toBeInViewport({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'E2E release ticket' })).toBeVisible();
  expect(asked).toEqual(['m-21a,m-21b']);
  await expect(cards.filter({ hasText: '2.1' })).toHaveAttribute('aria-pressed', 'true');

  // The timeline takes over, and the card is let go.
  await page.getByRole('button', { name: /E2E One tickets$/ }).click();
  await expect(page.getByRole('heading', { name: 'Release 2.1' })).toHaveCount(0);
  await expect(cards.filter({ hasText: '2.1' })).toHaveAttribute('aria-pressed', 'false');

  await page.setViewportSize({ width: 390, height: 844 });
  // The charts below take a moment to fit the new width.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
