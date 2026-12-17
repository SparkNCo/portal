import { test, expect } from '@playwright/test';
import {
  buildInvoiceLines,
  CURRENCIES,
  describeLine,
  developerName,
  isCurrency,
  isDate,
  nextPeriod,
  parseRates,
  periodEnd,
} from '../../supabase/functions/stripe-edit/hourlyBilling';
import {
  CURRENCIES as PAGE_CURRENCIES,
  describeCadence,
  periodEnd as pagePeriodEnd,
} from '../../lib/hourly-billing';

const ANA = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';

test.describe('SPA-754 hourly billing — periods', () => {
  test('a period lasts count × interval and ends the day before the next one starts', () => {
    expect(periodEnd('2026-12-01', 'week', 2)).toBe('2026-12-14');
    expect(periodEnd('2026-12-01', 'day', 1)).toBe('2026-12-01');
    expect(periodEnd('2026-12-01', 'month', 1)).toBe('2026-12-31');
    expect(periodEnd('2026-01-01', 'year', 1)).toBe('2026-12-31');
  });

  test('months clamp to the shorter month instead of spilling over', () => {
    expect(periodEnd('2026-01-31', 'month', 1)).toBe('2026-02-27');
    expect(periodEnd('2028-01-31', 'month', 1)).toBe('2028-02-28'); // leap year
  });

  test('the next period starts the day after the last invoice ended', () => {
    expect(nextPeriod({ lastPeriodEnd: '2026-12-14', interval: 'week', count: 2 })).toEqual({
      start: '2026-12-15',
      end: '2026-12-28',
    });
  });

  test("the last invoice wins over a start the admin sends", () => {
    expect(
      nextPeriod({ lastPeriodEnd: '2026-12-14', firstStart: '2026-01-01', interval: 'week', count: 1 }),
    ).toEqual({ start: '2026-12-15', end: '2026-12-21' });
  });

  test('the first invoice needs a valid start date', () => {
    expect(nextPeriod({ lastPeriodEnd: null, firstStart: '2026-12-01', interval: 'month', count: 1 })).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
    });
    expect(nextPeriod({ lastPeriodEnd: null, interval: 'month', count: 1 })).toHaveProperty('error');
    expect(nextPeriod({ lastPeriodEnd: null, firstStart: '2026-02-30', interval: 'month', count: 1 })).toHaveProperty('error');
  });

  test('isDate only takes real calendar days', () => {
    expect(isDate('2026-12-31')).toBe(true);
    expect(isDate('2026-13-01')).toBe(false);
    expect(isDate('2026-12-1')).toBe(false);
    expect(isDate(20261231)).toBe(false);
  });

  test("the page's preview of a period matches the server's", () => {
    for (const [start, interval, count] of [
      ['2026-01-31', 'month', 1],
      ['2026-12-01', 'week', 2],
      ['2027-02-28', 'year', 1],
      ['2026-12-15', 'day', 10],
    ] as const) {
      expect(pagePeriodEnd(start, interval, count)).toBe(periodEnd(start, interval, count));
    }
  });
});

test.describe('SPA-754 hourly billing — currencies', () => {
  test('the page offers the same currencies the server accepts', () => {
    expect(PAGE_CURRENCIES.map((c) => c.value)).toEqual(CURRENCIES);
  });

  test('only lower-case known codes are accepted', () => {
    expect(isCurrency('usd')).toBe(true);
    expect(isCurrency('USD')).toBe(false);
    expect(isCurrency('jpy')).toBe(false); // zero-decimal: amounts would be off by 100
  });

  test('cadence reads naturally', () => {
    expect(describeCadence('month', 1)).toBe('every month');
    expect(describeCadence('week', 2)).toBe('every 2 weeks');
  });
});

test.describe('SPA-754 hourly billing — rates', () => {
  test('rates become cents; an empty rate clears it', () => {
    expect(parseRates([{ user_id: ANA, rate: 40.5 }, { user_id: BRUNO, rate: null }])).toEqual({
      rates: [
        { user_id: ANA, rate_cents: 4050 },
        { user_id: BRUNO, rate_cents: null },
      ],
    });
  });

  test('zero, negative or non-numeric rates and bad ids are refused', () => {
    expect(parseRates([{ user_id: ANA, rate: 0 }])).toHaveProperty('error');
    expect(parseRates([{ user_id: ANA, rate: -5 }])).toHaveProperty('error');
    expect(parseRates([{ user_id: ANA, rate: 'abc' }])).toHaveProperty('error');
    expect(parseRates([{ user_id: 'nope', rate: 10 }])).toHaveProperty('error');
    expect(parseRates('nope')).toHaveProperty('error');
  });
});

test.describe('SPA-754 hourly billing — invoice lines', () => {
  const developers = [
    { user_id: ANA, name: 'Ana Torres', rate_cents: 4000 },
    { user_id: BRUNO, name: 'Bruno Silva', rate_cents: null },
  ];

  test('hours × the saved rate, developers with 0 hours left off', () => {
    const result = buildInvoiceLines(developers, [
      { user_id: ANA, hours: 12.5 },
      { user_id: BRUNO, hours: 0 },
    ]);
    expect(result).toEqual({
      lines: [{ user_id: ANA, name: 'Ana Torres', hours: 12.5, rate_cents: 4000, amount_cents: 50000 }],
      total_cents: 50000,
    });
  });

  test('a rate sent in the request is ignored: only the saved one counts', () => {
    const result = buildInvoiceLines(developers, [{ user_id: ANA, hours: 1, rate: 99999 }]);
    expect(result).toHaveProperty('total_cents', 4000);
  });

  test('hours for a developer without a rate are refused', () => {
    expect(buildInvoiceLines(developers, [{ user_id: BRUNO, hours: 3 }])).toEqual({
      error: 'Bruno Silva has no hourly rate yet',
    });
  });

  test("someone who isn't on the initiative, duplicates, bad hours and a zero total are refused", () => {
    expect(buildInvoiceLines(developers, [{ user_id: STRANGER, hours: 1 }])).toHaveProperty('error');
    expect(
      buildInvoiceLines(developers, [
        { user_id: ANA, hours: 1 },
        { user_id: ANA, hours: 2 },
      ]),
    ).toHaveProperty('error');
    expect(buildInvoiceLines(developers, [{ user_id: ANA, hours: -1 }])).toHaveProperty('error');
    expect(buildInvoiceLines(developers, [{ user_id: ANA, hours: 'many' }])).toHaveProperty('error');
    expect(buildInvoiceLines(developers, [{ user_id: ANA, hours: 0 }])).toHaveProperty('error');
    expect(buildInvoiceLines(developers, 'nope')).toHaveProperty('error');
  });

  test('fractional cents are rounded', () => {
    const result = buildInvoiceLines([{ user_id: ANA, name: 'Ana', rate_cents: 3333 }], [
      { user_id: ANA, hours: 1.5 },
    ]);
    expect(result).toHaveProperty('total_cents', 5000); // 4999.5 → 5000
  });

  test('the invoice line and developer names read well', () => {
    expect(
      describeLine({ user_id: ANA, name: 'Ana Torres', hours: 12.5, rate_cents: 4000, amount_cents: 50000 }, 'usd'),
    ).toBe('Ana Torres — 12.5 h × 40.00 USD/h');
    expect(developerName({ firstName: 'Ana', lastName: 'Torres', email: 'a@x.com' })).toBe('Ana Torres');
    expect(developerName({ userName: 'ana', email: 'a@x.com' })).toBe('ana');
    expect(developerName({ email: 'a@x.com' })).toBe('a@x.com');
  });
});
