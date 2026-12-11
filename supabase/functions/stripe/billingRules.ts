// Pure rules for Admin → Billing, shared by the Edge Function
// (adminOverview.ts) and the unit tests (tests/unit/admin-billing.spec.ts).
// No Deno or Stripe imports here.

export type RecurringInterval = "day" | "week" | "month" | "year";

// What a recurring price brings in per month: a yearly $12,000 is $1,000 a
// month, every 2 weeks $500 is ~$1,083. Amounts in cents, rounded.
export function monthlyAmount(amountCents: number, interval: RecurringInterval, intervalCount = 1): number {
  const count = intervalCount > 0 ? intervalCount : 1;
  const perMonth: Record<RecurringInterval, number> = {
    day: 365 / 12,
    week: 52 / 12,
    month: 1,
    year: 1 / 12,
  };
  const factor = perMonth[interval];
  if (factor === undefined) return 0;
  return Math.round((amountCents * factor) / count);
}

type SubscriptionItemLike = {
  quantity?: number | null;
  price?: {
    unit_amount?: number | null;
    recurring?: { interval?: RecurringInterval; interval_count?: number } | null;
  } | null;
};

// A subscription's monthly amount: every item's price × quantity, each
// brought to a month. Discounts and taxes aren't counted.
export function subscriptionMonthlyAmount(items: SubscriptionItemLike[]): number {
  return items.reduce((sum, item) => {
    const price = item.price;
    if (!price?.unit_amount || !price.recurring?.interval) return sum;
    return sum + monthlyAmount(price.unit_amount * (item.quantity ?? 1), price.recurring.interval, price.recurring.interval_count ?? 1);
  }, 0);
}

// Stripe timestamps are seconds.
export const unixToIso = (seconds: number | null | undefined): string | null =>
  seconds ? new Date(seconds * 1000).toISOString() : null;

// YYYY-MM-DD → the range's Unix bounds, the whole `to` day included (UTC).
export function rangeToUnix(from: string, to: string): { gte: number; lte: number } {
  return {
    gte: Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000),
    lte: Math.floor(Date.parse(`${to}T23:59:59Z`) / 1000),
  };
}
