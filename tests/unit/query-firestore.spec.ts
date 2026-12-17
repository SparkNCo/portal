import { test, expect } from '@playwright/test';
import { parseConnectionInput } from '../../supabase/functions/data-sources/connectionInput';
import { parseServiceAccount } from '../../supabase/functions/data-sources/serviceAccount';
import {
  aggregationToResult,
  documentsToResult,
  formatFirestoreQuery,
  fromFirestoreValue,
  parseFirestoreQuery,
  queryTarget,
  toAggregationQuery,
  toFieldPath,
  toStructuredQuery,
  type FirestoreQuery,
} from '../../supabase/functions/data-sources/firestoreQuery';
import { buildFirestoreStructure, referencedCollection } from '../../supabase/functions/data-sources/firestoreStructure';
import { buildFirestorePrompt, describeFirestoreStructure } from '../../supabase/functions/query/firestorePrompt';

// Query on Firestore — no network, no browser.

const KEY = {
  type: 'service_account',
  project_id: 'shop-prod',
  private_key_id: 'abc123',
  private_key: '-----BEGIN PRIVATE KEY-----\nMIIEv…\n-----END PRIVATE KEY-----\n',
  client_email: 'portal-reader@shop-prod.iam.gserviceaccount.com',
  token_uri: 'https://oauth2.googleapis.com/token',
};
const keyJson = (overrides: Record<string, unknown> = {}) => JSON.stringify({ ...KEY, ...overrides });

const parsed = (text: unknown) => {
  const result = parseFirestoreQuery(typeof text === 'string' ? text : JSON.stringify(text));
  if ('error' in result) throw new Error(result.error);
  return result.query;
};
const errorOf = (text: unknown) => {
  const result = parseFirestoreQuery(typeof text === 'string' ? text : JSON.stringify(text));
  return 'error' in result ? result.error : null;
};

test.describe('service account key', () => {
  test('the fields Query uses', () => {
    expect(parseServiceAccount(keyJson())).toEqual({
      account: {
        projectId: 'shop-prod',
        clientEmail: 'portal-reader@shop-prod.iam.gserviceaccount.com',
        privateKey: KEY.private_key,
        privateKeyId: 'abc123',
        tokenUri: 'https://oauth2.googleapis.com/token',
      },
    });
  });

  test('what isn’t a usable key', () => {
    expect(parseServiceAccount('')).toEqual({ error: 'Paste the service account key (JSON)' });
    expect(parseServiceAccount('{not json')).toHaveProperty('error');
    expect(parseServiceAccount(keyJson({ type: 'authorized_user' }))).toHaveProperty('error');
    expect(parseServiceAccount(keyJson({ project_id: '' }))).toEqual({ error: 'The service account key has no "project_id".' });
    expect(parseServiceAccount(keyJson({ private_key: 'nope' }))).toEqual({ error: 'The service account key has no "private_key".' });
    // The key is only ever sent to Google.
    expect(parseServiceAccount(keyJson({ token_uri: 'https://evil.example/token' }))).toHaveProperty('error');
  });
});

test.describe('Firestore connection input', () => {
  test('project and email from the key; the key as the secret', () => {
    expect(parseConnectionInput({ type: 'firestore', password: keyJson() })).toEqual({
      config: {
        type: 'firestore',
        host: 'shop-prod',
        port: 443,
        database: '(default)',
        username: 'portal-reader@shop-prod.iam.gserviceaccount.com',
        password: keyJson(),
        ssl: true,
        ca: null,
      },
    });
  });

  test('a named database, and what isn’t a database id', () => {
    const named = parseConnectionInput({ type: 'firestore', password: keyJson(), database: 'analytics-eu' });
    expect('config' in named && named.config.database).toBe('analytics-eu');
    expect(parseConnectionInput({ type: 'firestore', password: keyJson(), database: 'Bad Name' })).toHaveProperty('error');
    expect(parseConnectionInput({ type: 'firestore', password: '' })).toEqual({ error: 'Paste the service account key (JSON)' });
  });
});

test.describe('Firestore query shape', () => {
  test('a full query, tidied', () => {
    const query = parsed({
      collection: '/orders/',
      where: [['status', '==', 'paid'], { or: [['total', '>', 100], ['vip', '==', true]] }],
      orderBy: [['total', 'desc']],
      limit: 20,
      fields: { order_id: '__id__', total: 'total' },
    });
    expect(query).toEqual({
      collection: 'orders',
      where: [['status', '==', 'paid'], { or: [['total', '>', 100], ['vip', '==', true]] }],
      orderBy: [['total', 'desc']],
      limit: 20,
      fields: { order_id: '__id__', total: 'total' },
    });
    expect(JSON.parse(formatFirestoreQuery(query))).toEqual(query);
  });

  test('dates as timestamps, normalized', () => {
    const query = parsed({ collection: 'orders', where: [['createdAt', '>=', { $timestamp: '2026-01-01' }]] });
    expect(query.where).toEqual([['createdAt', '>=', { $timestamp: '2026-01-01T00:00:00.000Z' }]]);
  });

  test('refused before anything is sent', () => {
    expect(errorOf('SELECT * FROM orders')).toBe("The Firestore query isn't valid JSON, so it wasn't run.");
    expect(errorOf({ where: [] })).toContain('needs a "collection"');
    expect(errorOf({ collection: 'users/u1' })).toContain("document's path");
    expect(errorOf({ collection: 'users/u1/orders', collectionGroup: true })).toContain('collection only');
    expect(errorOf({ collection: 'orders', delete: true })).toContain('"delete" isn\'t part');
    expect(errorOf({ collection: 'orders', where: [['status', 'LIKE', 'pa%']] })).toContain("isn't an operator");
    expect(errorOf({ collection: 'orders', where: [['status', 'in', 'paid']] })).toContain('needs a list');
    expect(errorOf({ collection: 'orders', where: [['tags', 'in', Array.from({ length: 31 }, (_, i) => i)]] })).toContain('at most 30');
    expect(errorOf({ collection: 'orders', where: [['total', '>', null]] })).toContain('null');
    expect(errorOf({ collection: 'orders', where: [['__id__', '==', 'x']] })).toContain('document id');
    expect(errorOf({ collection: 'orders', where: [['at', '>', { $timestamp: 'someday' }]] })).toContain("isn't a date");
    expect(errorOf({ collection: 'orders', limit: 0 })).toContain('"limit"');
    expect(errorOf({ collection: 'orders', fields: { a: 'a' }, aggregate: { n: ['count'] } })).toContain('not both');
    expect(errorOf({ collection: 'orders', aggregate: { n: ['max', 'total'] } })).toContain('["count"]');
    expect(errorOf({ collection: 'orders', aggregate: { 'total revenue': ['sum', 'total'] } })).toContain("can't name a total");
    // Every refusal says it wasn't run.
    expect(errorOf({ collection: 'orders', limit: -1 })).toMatch(/wasn't run\.$/);
  });
});

test.describe('to Firestore’s REST API', () => {
  test('field paths: plain names as they are, others quoted, __id__ as __name__', () => {
    expect(toFieldPath('address.city')).toBe('address.city');
    expect(toFieldPath('order-items.total')).toBe('`order-items`.total');
    expect(toFieldPath('__id__')).toBe('__name__');
  });

  test('a document query', () => {
    const query: FirestoreQuery = parsed({
      collection: 'orders',
      where: [['status', '==', 'paid'], ['total', '>=', 10.5], ['note', '==', null]],
      orderBy: [['total', 'desc']],
      fields: { id: '__id__', total: 'total' },
    });
    expect(toStructuredQuery(query, 500)).toEqual({
      from: [{ collectionId: 'orders', allDescendants: false }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'paid' } } },
            { fieldFilter: { field: { fieldPath: 'total' }, op: 'GREATER_THAN_OR_EQUAL', value: { doubleValue: 10.5 } } },
            { unaryFilter: { op: 'IS_NULL', field: { fieldPath: 'note' } } },
          ],
        },
      },
      orderBy: [{ field: { fieldPath: 'total' }, direction: 'DESCENDING' }],
      select: { fields: [{ fieldPath: 'total' }] },
      // One more than the cap tells whether there were more.
      limit: 501,
    });
  });

  test('or, lists, integers, timestamps; a smaller limit as asked', () => {
    const query = parsed({
      collection: 'orders',
      where: [{ or: [['qty', '==', 3], ['tags', 'array-contains-any', ['a', 'b']]] }, ['at', '<', { $timestamp: '2026-02-01T00:00:00Z' }]],
      limit: 10,
    });
    const structured = toStructuredQuery(query, 500);
    expect(structured.limit).toBe(10);
    expect(structured.where.compositeFilter.filters[0]).toEqual({
      compositeFilter: {
        op: 'OR',
        filters: [
          { fieldFilter: { field: { fieldPath: 'qty' }, op: 'EQUAL', value: { integerValue: '3' } } },
          {
            fieldFilter: {
              field: { fieldPath: 'tags' },
              op: 'ARRAY_CONTAINS_ANY',
              value: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'b' }] } },
            },
          },
        ],
      },
    });
    expect(structured.where.compositeFilter.filters[1].fieldFilter.value).toEqual({ timestampValue: '2026-02-01T00:00:00.000Z' });
  });

  test('a subcollection runs under its document; a group from the root', () => {
    expect(queryTarget(parsed({ collection: 'users/u1/orders' }))).toEqual({ parentPath: 'users/u1', collectionId: 'orders' });
    const group = toStructuredQuery(parsed({ collection: 'orders', collectionGroup: true }), 500);
    expect(group.from).toEqual([{ collectionId: 'orders', allDescendants: true }]);
    expect(queryTarget(parsed({ collection: 'orders', collectionGroup: true })).parentPath).toBe('');
  });

  test('totals', () => {
    const query = parsed({ collection: 'orders', where: [['status', '==', 'paid']], aggregate: { n: ['count'], revenue: ['sum', 'total'] } });
    expect(toAggregationQuery(query)).toEqual({
      structuredAggregationQuery: {
        structuredQuery: {
          from: [{ collectionId: 'orders', allDescendants: false }],
          where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'paid' } } },
        },
        aggregations: [
          { alias: 'n', count: {} },
          { alias: 'revenue', sum: { field: { fieldPath: 'total' } } },
        ],
      },
    });
  });
});

test.describe('from Firestore’s REST API', () => {
  const NAME = 'projects/shop-prod/databases/(default)/documents/orders/o1';

  test('values as plain JSON', () => {
    expect(fromFirestoreValue({ integerValue: '42' })).toBe(42);
    expect(fromFirestoreValue({ integerValue: '9007199254740993' })).toBe('9007199254740993');
    expect(fromFirestoreValue({ timestampValue: '2026-01-01T00:00:00Z' })).toBe('2026-01-01T00:00:00Z');
    expect(fromFirestoreValue({ referenceValue: 'projects/p/databases/(default)/documents/customers/c1' })).toBe('customers/c1');
    expect(fromFirestoreValue({ geoPointValue: { latitude: 1.5, longitude: -2 } })).toBe('1.5, -2');
    expect(fromFirestoreValue({ bytesValue: 'AAAA' })).toBe('(3 bytes)');
    expect(fromFirestoreValue({ mapValue: { fields: { a: { booleanValue: true } } } })).toEqual({ a: true });
  });

  test('documents: the id and every field, maps opened, lists as JSON', () => {
    const docs = [
      {
        name: NAME,
        fields: {
          total: { doubleValue: 12.5 },
          address: { mapValue: { fields: { city: { stringValue: 'Lima' } } } },
          tags: { arrayValue: { values: [{ stringValue: 'a' }] } },
        },
      },
      { name: NAME.replace('o1', 'o2'), fields: { total: { integerValue: '3' }, vip: { booleanValue: true } } },
    ];
    expect(documentsToResult(docs, parsed({ collection: 'orders' }), 500)).toEqual({
      columns: ['id', 'total', 'address.city', 'tags', 'vip'],
      rows: [
        ['o1', 12.5, 'Lima', '["a"]', null],
        ['o2', 3, null, null, true],
      ],
      truncated: false,
    });
  });

  test('documents: only the fields asked for, under their result names', () => {
    const docs = [{ name: NAME, fields: { total: { integerValue: '7' }, address: { mapValue: { fields: { city: { stringValue: 'Quito' } } } } } }];
    const query = parsed({ collection: 'orders', fields: { order: '__id__', city: 'address.city', missing: 'nope' } });
    expect(documentsToResult(docs, query, 500)).toEqual({ columns: ['order', 'city', 'missing'], rows: [['o1', 'Quito', null]], truncated: false });
  });

  test('more documents than the cap: cut and flagged, unless the query asked for fewer', () => {
    const docs = Array.from({ length: 4 }, (_, i) => ({ name: `${NAME}${i}`, fields: {} }));
    expect(documentsToResult(docs, parsed({ collection: 'orders' }), 3)).toMatchObject({ truncated: true });
    expect(documentsToResult(docs, parsed({ collection: 'orders' }), 3).rows).toHaveLength(3);
    expect(documentsToResult(docs.slice(0, 2), parsed({ collection: 'orders', limit: 2 }), 3).truncated).toBe(false);
  });

  test('totals as one row', () => {
    const query = parsed({ collection: 'orders', aggregate: { n: ['count'], revenue: ['sum', 'total'] } });
    expect(aggregationToResult({ aggregateFields: { n: { integerValue: '12' }, revenue: { doubleValue: 99.5 } } }, query)).toEqual({
      columns: ['n', 'revenue'],
      rows: [[12, 99.5]],
      truncated: false,
    });
  });
});

test.describe('Firestore structure', () => {
  const ref = (path: string) => ({ referenceValue: `projects/p/databases/(default)/documents/${path}` });

  test('the collection a reference points at', () => {
    expect(referencedCollection('projects/p/databases/(default)/documents/customers/c1')).toBe('customers');
    expect(referencedCollection('projects/p/databases/(default)/documents/users/u1/orders/o1')).toBe('users/{id}/orders');
  });

  test('fields and types from sampled documents, never their values', () => {
    const structure = buildFirestoreStructure(
      [
        {
          id: 'orders',
          label: 'orders',
          group: false,
          documents: [
            {
              name: 'x/orders/1',
              fields: {
                total: { doubleValue: 1 },
                customer: ref('customers/c1'),
                tags: { arrayValue: { values: [{ stringValue: 'secret-tag' }] } },
                address: { mapValue: { fields: { city: { stringValue: 'Lima' } } } },
              },
            },
            { name: 'x/orders/2', fields: { total: { integerValue: '2' }, customer: ref('customers/c2'), note: { nullValue: null } } },
          ],
        },
        { id: 'items', label: 'orders/{id}/items', group: true, documents: [] },
      ],
      'ds-1',
      'shop-prod/(default)',
    );

    const [orders, items] = structure.tables as [(typeof structure.tables)[number], (typeof structure.tables)[number]];
    expect(orders).toMatchObject({ name: 'orders', collection: 'orders', kind: 'collection', primaryKey: ['__id__'] });
    expect(orders.columns).toEqual([
      { name: '__id__', type: 'document id', nullable: false, comment: null },
      { name: 'total', type: 'double | integer', nullable: false, comment: null },
      { name: 'customer', type: 'reference', nullable: false, comment: null },
      { name: 'tags', type: 'array<string>', nullable: true, comment: null },
      { name: 'address.city', type: 'string', nullable: true, comment: null },
      { name: 'note', type: 'null', nullable: true, comment: null },
    ]);
    expect(orders.foreignKeys).toEqual([{ columns: ['customer'], references: { schema: '', table: 'customers', columns: ['__id__'] } }]);
    expect(JSON.stringify(structure)).not.toContain('Lima');
    expect(JSON.stringify(structure)).not.toContain('secret-tag');
    expect(items).toMatchObject({ name: 'orders/{id}/items', collection: 'items', kind: 'collection group', comment: 'No documents found' });
  });
});

test.describe('Firestore prompt', () => {
  const structure = buildFirestoreStructure(
    [
      { id: 'orders', label: 'orders', group: false, documents: [{ name: 'a/orders/1', fields: { total: { doubleValue: 1 } } }] },
      { id: 'items', label: 'orders/{id}/items', group: true, documents: [] },
    ],
    'ds-1',
    'p/(default)',
  );

  test('each collection says how to query it', () => {
    const text = describeFirestoreStructure(structure as any);
    expect(text).toContain('orders (collection) — query it as "collection": "orders"');
    expect(text).toContain('orders/{id}/items (collection group) — query it as "collection": "items", "collectionGroup": true');
    expect(text).toContain('  - total double');
  });

  test('one collection, no joins or grouping; the shared columns when planned', () => {
    const prompt = buildFirestorePrompt(structure as any, 'Revenue per customer?', '2026-12-14', ['customer', 'revenue']);
    expect(prompt).toContain("Firestore can't join collections or group documents");
    expect(prompt).toContain('The result columns are exactly these, in this order: customer, revenue.');
    expect(prompt).toContain('Today is 2026-12-14');
    expect(prompt).toContain('Question: Revenue per customer?');
  });
});
