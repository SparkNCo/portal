import { test, expect } from '@playwright/test';
import {
  monthlyAmount,
  rangeToUnix,
  subscriptionMonthlyAmount,
} from '../../supabase/functions/stripe/billingRules';
import {
  OTHER_CLIENTS,
  billingKpis,
  currenciesOf,
  monthlyByClient,
  totalsByClient,
  type BillingCustomer,
  type BillingInvoice,
  type BillingPayment,
  type BillingSubscription,
} from '../../lib/admin-billing';

// Admin → Billing: supabase/functions/stripe/billingRules.ts (server) and
// lib/admin-billing.ts (page).

const client = (key: string, linked = true): BillingCustomer => ({
  stripeId: `cus_${key}`,
  linked,
  key,
  name: key.toUpperCase(),
  email: null,
});

let n = 0;
const payment = (over: Partial<BillingPayment>): BillingPayment => ({
  id: `ch_${++n}`,
  created: '2026-11-10T12:00:00.000Z',
  currency: 'usd',
  amount: 10_000,
  refunded: 0,
  fee: 320,
  net: 9_680,
  kind: 'invoice',
  invoiceNumber: null,
  description: null,
  receiptUrl: null,
  customer: client('a'),
  ...over,
});

const sub = (over: Partial<BillingSubscription>): BillingSubscription => ({
  id: `sub_${++n}`,
  status: 'active',
  paused: false,
  currency: 'usd',
  monthlyAmount: 500_000,
  nextChargeAt: null,
  customer: client('a'),
  ...over,
});

const invoice = (over: Partial<BillingInvoice>): BillingInvoice => ({
  id: `in_${++n}`,
  number: null,
  created: null,
  dueDate: null,
  currency: 'usd',
  amountDue: 1_000,
  hostedUrl: null,
  customer: client('a'),
  ...over,
});

test.describe('billingRules', () => {
  test('monthlyAmount brings each interval to a month', () => {
    expect(monthlyAmount(1_200_000, 'year')).toBe(100_000);
    expect(monthlyAmount(500_000, 'month')).toBe(500_000);
    expect(monthlyAmount(600_000, 'month', 3)).toBe(200_000);
    expect(monthlyAmount(1_200, 'week')).toBe(5_200);
    expect(monthlyAmount(100, 'day')).toBe(3_042);
  });

  test('subscriptionMonthlyAmount: price × quantity per item, items without a recurring price skipped', () => {
    expect(
      subscriptionMonthlyAmount([
        { quantity: 2, price: { unit_amount: 100_000, recurring: { interval: 'month', interval_count: 1 } } },
        { quantity: 1, price: { unit_amount: 1_200_000, recurring: { interval: 'year' } } },
        { quantity: 1, price: { unit_amount: 5_000, recurring: null } },
      ]),
    ).toBe(300_000);
  });

  test('rangeToUnix includes the whole last day', () => {
    const { gte, lte } = rangeToUnix('2026-12-01', '2026-12-01');
    expect(lte - gte).toBe(86_399);
  });
});

test.describe('billingKpis', () => {
  test('gross, fees, refunds, net; MRR only from active, unpaused; overdue by due date', () => {
    const k = billingKpis(
      [payment({}), payment({ amount: 5_000, refunded: 1_000, fee: 175, net: 3_825 })],
      [sub({}), sub({ paused: true }), sub({ status: 'past_due' })],
      [invoice({ dueDate: '2026-11-01T00:00:00Z' }), invoice({ dueDate: '2027-01-01T00:00:00Z', amountDue: 2_000 })],
      new Date('2026-12-07T00:00:00Z'),
    );
    expect(k).toEqual({
      gross: 15_000,
      refunded: 1_000,
      fees: 495,
      net: 13_505,
      payments: 2,
      mrr: 500_000,
      projected: 1_500_000,
      outstanding: 3_000,
      overdue: 1_000,
    });
  });
});

test.describe('totalsByClient', () => {
  test('payments, recurring and owed per client, most collected first', () => {
    const rows = totalsByClient(
      [payment({ customer: client('a'), amount: 1_000 }), payment({ customer: client('b'), amount: 3_000 })],
      [sub({ customer: client('c', false), monthlyAmount: 700 })],
      [invoice({ customer: client('a'), amountDue: 50 })],
    );
    expect(rows.map((r) => [r.key, r.gross, r.mrr, r.outstanding, r.linked])).toEqual([
      ['b', 3_000, 0, 0, true],
      ['a', 1_000, 0, 50, true],
      ['c', 0, 700, 0, false],
    ]);
    expect(rows[0]!.share).toBeCloseTo(0.75);
  });
});

test.describe('monthlyByClient', () => {
  test('every month of the range, empty ones too, across a year change', () => {
    const { rows } = monthlyByClient(
      [payment({ created: '2026-11-03T00:00:00Z' }), payment({ created: '2027-01-20T00:00:00Z', amount: 2_000 })],
      '2026-11-01',
      '2027-01-31',
    );
    expect(rows.map((r) => [r.month, r.a])).toEqual([
      ['2026-11', 10_000],
      ['2026-12', 0],
      ['2027-01', 2_000],
    ]);
  });

  test('clients past the limit go into Other', () => {
    const list = ['a', 'b', 'c'].map((k, i) => payment({ customer: client(k), amount: 300 - i * 100 }));
    const { rows, series } = monthlyByClient(list, '2026-11-01', '2026-11-30', 2);
    expect(series.map((s) => s.key)).toEqual(['a', OTHER_CLIENTS]);
    expect(rows[0]![OTHER_CLIENTS]).toBe(200 + 100);
  });
});

test('currenciesOf', () => {
  expect(
    currenciesOf({ payments: [payment({}), payment({ currency: 'eur' })], openInvoices: [], subscriptions: [sub({})] }).sort(),
  ).toEqual(['eur', 'usd']);
});
