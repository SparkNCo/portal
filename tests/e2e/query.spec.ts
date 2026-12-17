import { test, expect, type Page, type Route } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { performLogin } from './helpers';
import { ANON_KEY, SUPABASE_URL } from './notifications.helpers';

// Query (SPA-487..492). The page tests answer the `data-sources` and `query`
// edge functions with fixed data, so they never reach a client database or
// spend AI credits. The last block calls the real functions to check who gets
// in. Run on its own: npx playwright test --project=query

const SLUG = 'spark-portal';
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL;
const CUSTOMER_EMAIL = process.env.TEST_CUSTOMER_EMAIL;
const PASSWORD = process.env.TEST_PASSWORD;

const SHOP = {
  id: '11111111-1111-4111-8111-111111111111',
  customer_id: '22222222-2222-4222-8222-222222222222',
  name: 'Shop',
  type: 'postgres',
  host: 'db.example.com',
  port: 5432,
  database_name: 'shop',
  username: 'reader',
  ssl: true,
  schema_path: '22222222-2222-4222-8222-222222222222/11111111-1111-4111-8111-111111111111.json',
  schema_refreshed_at: '2026-10-16T12:00:00.000Z',
  schema_error: null,
  created_by: null,
  created_at: '2026-10-16T12:00:00.000Z',
  updated_at: '2026-10-16T12:00:00.000Z',
  can_manage: true,
};

const STRUCTURE = {
  dataSourceId: SHOP.id,
  database: 'shop',
  refreshedAt: SHOP.schema_refreshed_at,
  tables: [
    {
      schema: 'public',
      name: 'orders',
      kind: 'table',
      comment: null,
      columns: [
        { name: 'id', type: 'integer', nullable: false, comment: null },
        { name: 'customer_id', type: 'integer', nullable: false, comment: null },
        { name: 'status', type: 'order_status', nullable: false, comment: null },
      ],
      primaryKey: ['id'],
      foreignKeys: [{ columns: ['customer_id'], references: { schema: 'public', table: 'customers', columns: ['id'] } }],
    },
  ],
  enums: [{ schema: 'public', name: 'order_status', values: ['paid', 'cancelled'] }],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  });

// Answers the data-sources function from an in-memory list of connections.
async function mockDataSources(page: Page, initial: object[]) {
  let connections = [...initial];
  const calls: { method: string; path: string; body: any }[] = [];

  await page.route(
    (url) => url.pathname.includes('/functions/v1/data-sources'),
    async (route) => {
      const request = route.request();
      const method = request.method();
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      const path = new URL(request.url()).pathname.split('/data-sources')[1] ?? '';
      const body = request.postDataJSON?.() ?? null;
      calls.push({ method, path, body });

      if (method === 'GET' && path === '') return json(route, connections);
      if (method === 'GET' && path.endsWith('/structure')) return json(route, STRUCTURE);
      if (method === 'POST' && path === '/test') {
        return json(route, body?.password === 'wrong' ? { ok: false, error: 'Wrong username or password.' } : { ok: true });
      }
      if (method === 'POST' && path === '') {
        const created = { ...SHOP, name: body.name, host: body.host, username: body.username, database_name: body.database };
        connections = [...connections, created];
        return json(route, created, 201);
      }
      if (method === 'DELETE') {
        connections = connections.filter((c: any) => !path.includes(c.id));
        return json(route, { deleted: true });
      }
      return json(route, { error: 'Not mocked' }, 500);
    },
  );
  return calls;
}

// No past queries, unless a test answers with its own.
async function mockHistory(page: Page, items: object[] = []) {
  await page.route(/\/functions\/v1\/query\?/, (route) => json(route, { items, hasMore: false }));
}

async function openQueryPage(page: Page) {
  await performLogin(page, ADMIN_EMAIL!, PASSWORD!, '/users');
  await page.goto(`/${SLUG}/query`);
  await expect(page.getByRole('heading', { name: 'Query', level: 1 })).toBeVisible({ timeout: 15_000 });
}

test.describe('Query — page (mocked functions)', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!ADMIN_EMAIL || !PASSWORD, 'TEST_ADMIN_EMAIL / TEST_PASSWORD not set in .env.test');
    await mockHistory(page);
  });

  test('admins see Query in the menu, and a client with no connections gets the empty state', async ({ page }) => {
    await mockDataSources(page, []);
    await openQueryPage(page);

    await expect(page.locator('aside nav').getByRole('link', { name: 'Query', exact: true })).toHaveAttribute(
      'href',
      new RegExp(`/${SLUG}/query$`),
    );
    await expect(page.getByText('No databases connected yet')).toBeVisible();
  });

  test('connecting a database: Test connection reports back, Save lists it', async ({ page }) => {
    const calls = await mockDataSources(page, []);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'Connect database' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect database' });
    await dialog.getByLabel('Name', { exact: true }).fill('Shop');
    await dialog.getByLabel('Host').fill('db.example.com');
    await dialog.getByLabel('Database', { exact: true }).fill('shop');
    await dialog.getByLabel('Username', { exact: true }).fill('reader');
    await dialog.getByLabel('Password').fill('wrong');

    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText('Wrong username or password.')).toBeVisible();

    // Editing a field clears the old result.
    await dialog.getByLabel('Password').fill('right');
    await expect(dialog.getByText('Wrong username or password.')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText('Connected successfully.')).toBeVisible();

    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Connected "Shop"')).toBeVisible();
    await expect(dialog).toHaveCount(0);

    // A new connection is tested for the client it's for.
    expect(calls.find((c) => c.path === '/test')?.body).toMatchObject({ slug: SLUG });
    const created = calls.find((c) => c.method === 'POST' && c.path === '');
    // SSL is off unless it's turned on.
    expect(created?.body).toMatchObject({ slug: SLUG, name: 'Shop', host: 'db.example.com', port: 5432, ssl: false });
    await expect(page.getByText('reader@db.example.com:5432/shop')).toBeVisible();
  });

  // SQL Server is written but waits for Supabase's edge runtime to reach
  // Deno 2.7 (DATABASE_ENGINES in lib/data-sources-api.ts).
  test('SQL Server is listed but can’t be picked yet', async ({ page }) => {
    await mockDataSources(page, []);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'Connect database' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect database' });
    await dialog.getByRole('combobox', { name: 'Database type' }).click();
    const sqlServer = page.getByRole('option', { name: /SQL Server/ });
    await expect(sqlServer).toContainText('coming soon');
    await expect(sqlServer).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog.getByLabel('Port')).toHaveValue('5432');
  });

  test('MySQL can be picked and moves the port to 3306', async ({ page }) => {
    await mockDataSources(page, []);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'Connect database' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect database' });
    await dialog.getByRole('combobox', { name: 'Database type' }).click();
    await page.getByRole('option', { name: 'MySQL' }).click();
    await expect(dialog.getByLabel('Port')).toHaveValue('3306');
  });

  test('Firestore asks for a service account key instead of host and password', async ({ page }) => {
    const calls = await mockDataSources(page, []);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'Connect database' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect database' });
    await dialog.getByRole('combobox', { name: 'Database type' }).click();
    await page.getByRole('option', { name: 'Firestore' }).click();

    await expect(dialog.getByLabel('Host')).toHaveCount(0);
    await expect(dialog.getByLabel('Password')).toHaveCount(0);
    await expect(dialog.getByLabel('Connect with SSL')).toHaveCount(0);
    const testButton = dialog.getByRole('button', { name: 'Test connection' });
    await expect(testButton).toBeDisabled();

    const key = JSON.stringify({ type: 'service_account', project_id: 'shop-prod', client_email: 'reader@shop-prod.iam.gserviceaccount.com' });
    await dialog.getByLabel('Service account key (JSON)').fill(key);
    await testButton.click();
    await expect(dialog.getByText('Connected successfully.')).toBeVisible();
    // The key travels as the secret; the database id defaults to (default).
    const sent = calls.find((c) => c.path === '/test')!.body;
    expect(sent).toMatchObject({ type: 'firestore', password: key, database: '(default)', ssl: true });
  });

  test('a connection shows its structure, tables first and columns on demand', async ({ page }) => {
    await mockDataSources(page, [SHOP]);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'View structure' }).click();
    const orders = page.locator('details', { hasText: 'orders' });
    await expect(orders).toContainText('3 columns');
    await orders.locator('summary').click();
    await expect(orders).toContainText('customer_id');
    await expect(orders).toContainText('customers.id');
    await expect(orders).toContainText('paid, cancelled');
  });

  test('deleting asks first, then removes the connection', async ({ page }) => {
    const calls = await mockDataSources(page, [SHOP]);
    await openQueryPage(page);

    await page.getByRole('button', { name: 'Delete Shop' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText("The client's database itself isn't touched.");
    await dialog.getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Deleted "Shop"')).toBeVisible();
    await expect(page.getByText('No databases connected yet')).toBeVisible();
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/${SHOP.id}`)).toBe(true);
  });

  test('asking a question shows the explanation, the SQL used and the rows', async ({ page }) => {
    await mockDataSources(page, [SHOP]);
    let asked: any = null;
    await page.route('**/functions/v1/query', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      asked = route.request().postDataJSON();
      return json(route, {
        question: asked.question,
        answers: [
          {
            dataSourceId: SHOP.id,
            dataSourceName: SHOP.name,
            explanation: 'Los 2 productos más caros.',
            sql: 'SELECT name, unit_price FROM public.products ORDER BY unit_price DESC LIMIT 2',
            columns: ['name', 'unit_price'],
            rows: [
              ['4K monitor', '449.00'],
              ['27" monitor', '279.00'],
            ],
            truncated: false,
          },
        ],
        combined: null,
      });
    });
    await openQueryPage(page);

    await page.getByLabel(/Question/).fill('¿Cuáles son los 2 productos más caros?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();

    await expect(page.getByText('Los 2 productos más caros.')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'unit_price' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '4K monitor' })).toBeVisible();
    await expect(page.getByText('2 rows')).toBeVisible();
    await page.getByText('SQL used').click();
    await expect(page.getByText('ORDER BY unit_price DESC LIMIT 2')).toBeVisible();
    expect(asked).toEqual({ dataSourceIds: [SHOP.id], question: '¿Cuáles son los 2 productos más caros?' });
  });

  test('a question that can’t be run shows why, and the SQL it would have used', async ({ page }) => {
    await mockDataSources(page, [SHOP]);
    await page.route('**/functions/v1/query', (route) =>
      route.request().method() === 'OPTIONS'
        ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } })
        : json(route, {
            question: 'Borrá los pedidos cancelados',
            answers: [
              {
                dataSourceId: SHOP.id,
                dataSourceName: SHOP.name,
                explanation: '',
                sql: "DELETE FROM public.orders WHERE status = 'cancelled'",
                error: "The generated SQL isn't a SELECT query, so it wasn't run.",
              },
            ],
            combined: null,
          }),
    );
    await openQueryPage(page);

    await page.getByLabel(/Question/).fill('Borrá los pedidos cancelados');
    await page.getByLabel(/Question/).press('Enter');

    await expect(page.getByRole('alert').filter({ hasText: "isn't a SELECT query, so it wasn't run" })).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await page.getByText('SQL used').click();
    await expect(page.getByText("DELETE FROM public.orders WHERE status = 'cancelled'")).toBeVisible();
  });
  test('a question is asked of every good connection and comes back as one response', async ({ page }) => {
    const WAREHOUSE = { ...SHOP, id: '33333333-3333-4333-8333-333333333333', name: 'Warehouse' };
    const ARCHIVE = { ...SHOP, id: '44444444-4444-4444-8444-444444444444', name: 'Archive' };
    // Its last structure read failed, so it isn't asked.
    const BROKEN = { ...SHOP, id: '55555555-5555-4555-8555-555555555555', name: 'Broken', schema_error: 'Connection refused' };
    await mockDataSources(page, [SHOP, WAREHOUSE, ARCHIVE, BROKEN]);
    let asked: any = null;
    await page.route('**/functions/v1/query', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      asked = route.request().postDataJSON();
      const answer = (ds: typeof SHOP, rows: unknown[][]) => ({
        dataSourceId: ds.id,
        dataSourceName: ds.name,
        explanation: 'Products by stock.',
        sql: 'SELECT name, stock FROM public.products',
        columns: ['name', 'stock'],
        rows,
        truncated: false,
      });
      return json(route, {
        question: asked.question,
        answers: [
          answer(SHOP, [['Mouse', 10]]),
          answer(WAREHOUSE, [['Keyboard', 4]]),
          {
            dataSourceId: ARCHIVE.id,
            dataSourceName: ARCHIVE.name,
            explanation: 'This database has no products table.',
            sql: '',
            unanswerable: true,
            error: 'This database has no products table.',
          },
        ],
        combined: {
          columns: ['Connection', 'name', 'stock'],
          rows: [
            ['Shop', 'Mouse', 10],
            ['Warehouse', 'Keyboard', 4],
          ],
          truncated: false,
        },
      });
    });
    await openQueryPage(page);

    // No connection picker any more.
    await expect(page.getByLabel('Connection', { exact: true })).toHaveCount(0);
    await page.getByLabel(/Question/).fill('Stock per product');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();

    await expect(page.getByText('Answered from 2 connections: Shop, Warehouse.')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(1);
    await expect(page.getByRole('columnheader', { name: 'Connection' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Keyboard' })).toBeVisible();
    await expect(page.getByText('This database has no products table.')).toBeVisible();
    expect(asked).toEqual({ dataSourceIds: [SHOP.id, WAREHOUSE.id, ARCHIVE.id], question: 'Stock per product' });
  });
});

test.describe('Query — past queries (mocked functions)', () => {
  const entry = {
    id: '66666666-6666-4666-8666-666666666666',
    question: 'How many orders are there?',
    queries: [
      { dataSourceId: SHOP.id, dataSourceName: 'Shop', explanation: 'Counts orders.', sql: 'SELECT count(*) FROM public.orders', status: 'ok', rowCount: 1, edited: false },
    ],
    edited_from: null,
    created_at: '2026-11-20T12:00:00.000Z',
    last_run_at: '2026-11-20T12:00:00.000Z',
    user: { email: 'ana@example.com', userName: 'Ana' },
  };

  // Runs whatever SQL it's given; one with "broken" fails.
  async function mockRun(page: Page) {
    const runs: any[] = [];
    await page.route('**/functions/v1/query/run', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      const body = route.request().postDataJSON();
      runs.push(body);
      const sql = body.sql?.[SHOP.id] ?? entry.queries[0]!.sql;
      const answer = { dataSourceId: SHOP.id, dataSourceName: 'Shop', explanation: '', sql };
      return json(route, {
        id: entry.id,
        question: entry.question,
        answers: [sql.includes('broken') ? { ...answer, error: 'The query failed: no such table' } : { ...answer, columns: ['total'], rows: [[42]], truncated: false }],
        combined: null,
      });
    });
    return runs;
  }

  test('a past query runs again as it was, and with its SQL edited', async ({ page }) => {
    test.skip(!ADMIN_EMAIL || !PASSWORD, 'TEST_ADMIN_EMAIL / TEST_PASSWORD not set in .env.test');
    await mockDataSources(page, [SHOP]);
    await mockHistory(page, [entry]);
    const runs = await mockRun(page);
    await openQueryPage(page);

    const past = page.getByRole('list', { name: 'Past queries' });
    await expect(past.getByText('How many orders are there?')).toBeVisible();
    await expect(past.getByText(/^Ana · .+/)).toBeVisible();
    // Only the question, who asked and when: no SQL in the list.
    await expect(past.getByText('SELECT count(*) FROM public.orders')).toHaveCount(0);

    await past.getByRole('button', { name: 'Rerun: How many orders are there?' }).click();
    await expect(page.getByRole('cell', { name: '42' })).toBeVisible();
    expect(runs).toEqual([{ id: entry.id }]);

    // Edited from the answer: "Edit SQL" is in sight without opening the SQL.
    // What doesn't run stays in the editor.
    const answer = page.getByRole('region', { name: 'Ask a question' });
    await answer.getByRole('button', { name: 'Edit the SQL for Shop' }).click();
    const editor = answer.getByRole('textbox', { name: 'SQL for Shop' });
    await expect(editor).toHaveValue('SELECT count(*) FROM public.orders');
    await editor.fill('SELECT broken');
    await answer.getByRole('button', { name: 'Run SQL' }).click();
    await expect(answer.getByRole('alert')).toContainText('no such table');
    await expect(editor).toHaveValue('SELECT broken');

    await editor.fill('SELECT 42 AS total');
    await editor.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    await expect(answer.getByText('SELECT 42 AS total')).toBeVisible();
    await expect(page.getByRole('cell', { name: '42' })).toBeVisible();
    expect(runs.slice(1)).toEqual([
      { id: entry.id, sql: { [SHOP.id]: 'SELECT broken' } },
      { id: entry.id, sql: { [SHOP.id]: 'SELECT 42 AS total' } },
    ]);
  });

  test('a past query’s SQL is seen, used as it is, and edited from the list', async ({ page }) => {
    test.skip(!ADMIN_EMAIL || !PASSWORD, 'TEST_ADMIN_EMAIL / TEST_PASSWORD not set in .env.test');
    await mockDataSources(page, [SHOP]);
    await mockHistory(page, [entry]);
    const runs = await mockRun(page);
    await openQueryPage(page);

    const past = page.getByRole('list', { name: 'Past queries' });
    await expect(past.getByText('SELECT count(*) FROM public.orders')).toHaveCount(0);
    await past.getByRole('button', { name: 'See the SQL: How many orders are there?' }).click();
    await expect(past.getByText('SELECT count(*) FROM public.orders')).toBeVisible();

    // Use: as it is, a plain rerun.
    await past.getByRole('button', { name: 'Use the SQL for Shop' }).click();
    await expect(page.getByRole('cell', { name: '42' })).toBeVisible();
    expect(runs).toEqual([{ id: entry.id }]);

    // Edit: what doesn't run stays in the editor.
    await past.getByRole('button', { name: 'Edit the SQL for Shop' }).click();
    const editor = past.getByRole('textbox', { name: 'SQL for Shop' });
    await expect(editor).toHaveValue('SELECT count(*) FROM public.orders');
    await editor.fill('SELECT broken');
    await past.getByRole('button', { name: 'Run SQL' }).click();
    await expect(editor).toHaveValue('SELECT broken');
    await editor.fill('SELECT 42 AS total');
    await editor.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    expect(runs.slice(1)).toEqual([
      { id: entry.id, sql: { [SHOP.id]: 'SELECT broken' } },
      { id: entry.id, sql: { [SHOP.id]: 'SELECT 42 AS total' } },
    ]);
  });

  test('a customer sees the connections and everyone’s past queries, adds one, and changes only their own', async ({ page }) => {
    test.skip(!CUSTOMER_EMAIL || !PASSWORD, 'TEST_CUSTOMER_EMAIL / TEST_PASSWORD not set in .env.test');
    // Added by someone else: the customer can't change it.
    await mockDataSources(page, [{ ...SHOP, can_manage: false }]);
    await mockHistory(page, [entry]);
    await mockRun(page);
    await performLogin(page, CUSTOMER_EMAIL!, PASSWORD!, '/dashboard');
    await page.locator('aside nav').getByRole('link', { name: 'Query', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Query', level: 1 })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel(/Question/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
    await expect(page.getByText('reader@db.example.com:5432/shop')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Shop' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete Shop' })).toHaveCount(0);

    const past = page.getByRole('list', { name: 'Past queries' });
    await expect(past.getByText(/^Ana · .+/)).toBeVisible();
    await past.getByRole('button', { name: /^Rerun/ }).click();
    await expect(page.getByRole('cell', { name: '42' })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Connect database' })).toBeVisible();
  });
});

test.describe('Query — access', () => {
  // The real functions, as deployed.
  test('nobody reaches another client’s connections or queries', async () => {
    test.skip(!CUSTOMER_EMAIL || !PASSWORD || !SUPABASE_URL || !ANON_KEY, 'Test credentials or Supabase keys missing');

    const call = (path: string, token: string, init: RequestInit = {}) =>
      fetch(`${SUPABASE_URL}/functions/v1/${path}`, {
        ...init,
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });

    // Only the public key — no one signed in.
    expect((await call(`data-sources?slug=${SLUG}`, ANON_KEY)).status).toBe(401);
    expect((await call('query', ANON_KEY, { method: 'POST', body: '{}' })).status).toBe(401);

    // Signed in, but as a customer.
    const auth = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data, error } = await auth.auth.signInWithPassword({ email: CUSTOMER_EMAIL!, password: PASSWORD! });
    expect(error).toBeNull();
    const token = data.session!.access_token;
    expect((await call('data-sources', token, { method: 'POST', body: JSON.stringify({ slug: 'not-a-client', name: 'x' }) })).status).toBe(403);
    expect((await call('data-sources/test', token, { method: 'POST', body: JSON.stringify({ slug: 'not-a-client' }) })).status).toBe(403);
    // One that doesn't exist answers the same as another client's.
    expect((await call(`data-sources/${SHOP.id}`, token, { method: 'DELETE' })).status).toBe(403);
    expect((await call(`data-sources/${SHOP.id}/structure`, token)).status).toBe(403);
    expect((await call('data-sources?slug=not-a-client', token)).status).toBe(403);
    expect((await call('query?slug=not-a-client', token)).status).toBe(403);
    const ask = { method: 'POST', body: JSON.stringify({ dataSourceIds: [SHOP.id], question: 'x' }) };
    expect((await call('query', token, ask)).status).toBe(403);
    expect((await call('query/run', token, { method: 'POST', body: JSON.stringify({ id: SHOP.id }) })).status).toBe(403);
    await auth.auth.signOut();
  });
});
