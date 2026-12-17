// SPA-754: what the Billing tab needs for hourly billing. CURRENCIES and
// periodEnd mirror supabase/functions/stripe-edit/hourlyBilling.ts (the page
// can't import from the edge functions); the server is the one that decides
// an invoice's period — periodEnd here only previews it.

export type Interval = "day" | "week" | "month" | "year";
export type ChargeType = "flat" | "hourly";

// Two-decimal currencies only (amounts are sent and stored in cents).
export const CURRENCIES: { value: string; label: string }[] = [
  { value: "usd", label: "USD — US dollar" },
  { value: "eur", label: "EUR — Euro" },
  { value: "gbp", label: "GBP — British pound" },
  { value: "cad", label: "CAD — Canadian dollar" },
  { value: "aud", label: "AUD — Australian dollar" },
  { value: "mxn", label: "MXN — Mexican peso" },
  { value: "brl", label: "BRL — Brazilian real" },
  { value: "ars", label: "ARS — Argentine peso" },
  { value: "chf", label: "CHF — Swiss franc" },
];

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`;
  }
}

/** "every month", "every 2 weeks". */
export function describeCadence(interval: Interval, count: number): string {
  return count === 1 ? `every ${interval}` : `every ${count} ${interval}s`;
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(value: string, months: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

/** The last day of a period that starts on `start` ("YYYY-MM-DD"). */
export function periodEnd(start: string, interval: Interval, count: number): string {
  let next: string;
  if (interval === "day") next = addDays(start, count);
  else if (interval === "week") next = addDays(start, count * 7);
  else if (interval === "month") next = addMonths(start, count);
  else next = addMonths(start, count * 12);
  return addDays(next, -1);
}

/** "Dec 1, 2026" from "2026-12-01", without the time zone moving the day. */
export function formatDay(value: string): string {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
