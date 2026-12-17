// SPA-754: the pure part of hourly billing — currencies, invoice periods, the
// rates and hours an admin sends, and the invoice lines they make. No Deno or
// Stripe imports, so the unit tests can load it. lib/hourly-billing.ts mirrors
// CURRENCIES and periodEnd for the page (it can't import from here).

export type Interval = "day" | "week" | "month" | "year";

// Two-decimal currencies only: every amount here is cents (× 100), which
// would be wrong for zero-decimal ones like JPY or CLP.
export const CURRENCIES = ["usd", "eur", "gbp", "cad", "aud", "mxn", "brl", "ars", "chf"];

export const MAX_HOURS = 10000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCurrency(value: unknown): value is string {
  return typeof value === "string" && CURRENCIES.includes(value);
}

/** A "YYYY-MM-DD" that is a real calendar date. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(value: string, days: number): string {
  const date = toDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

// Months land on the same day of the month, or the month's last day when it
// has fewer days (Jan 31 + 1 month = Feb 28), instead of spilling over into
// the next month the way Date does.
function addMonths(value: string, months: number): string {
  const date = toDate(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return toIso(date);
}

/** The last day of a period that starts on `start` and lasts `count` × `interval`. */
export function periodEnd(start: string, interval: Interval, count: number): string {
  let next: string;
  if (interval === "day") next = addDays(start, count);
  else if (interval === "week") next = addDays(start, count * 7);
  else if (interval === "month") next = addMonths(start, count);
  else next = addMonths(start, count * 12);
  return addDays(next, -1);
}

/**
 * The period the next invoice covers: the day after the last invoice's period
 * ends, or — for the first invoice — the start the admin picked.
 */
export function nextPeriod({
  lastPeriodEnd,
  firstStart,
  interval,
  count,
}: {
  lastPeriodEnd: string | null;
  firstStart?: string | null;
  interval: Interval;
  count: number;
}): { start: string; end: string } | { error: string } {
  let start: string;
  if (lastPeriodEnd) {
    start = addDays(lastPeriodEnd, 1);
  } else if (isDate(firstStart)) {
    start = firstStart;
  } else {
    return { error: "period_start (YYYY-MM-DD) is required for the first invoice" };
  }
  return { start, end: periodEnd(start, interval, count) };
}

/** Rates as the admin sends them: [{ user_id, rate }], rate in currency units, null to clear it. */
export function parseRates(
  value: unknown,
): { rates: { user_id: string; rate_cents: number | null }[] } | { error: string } {
  if (!Array.isArray(value)) return { error: "rates must be a list of { user_id, rate }" };
  const rates: { user_id: string; rate_cents: number | null }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || !UUID_RE.test(String(entry.user_id ?? ""))) {
      return { error: "Each rate needs a developer's user_id" };
    }
    if (entry.rate === null || entry.rate === undefined || entry.rate === "") {
      rates.push({ user_id: entry.user_id, rate_cents: null });
      continue;
    }
    const rate = Number(entry.rate);
    if (!Number.isFinite(rate) || rate <= 0) {
      return { error: "Hourly rates must be positive numbers" };
    }
    rates.push({ user_id: entry.user_id, rate_cents: Math.round(rate * 100) });
  }
  return { rates };
}

export type RatedDeveloper = { user_id: string; name: string; rate_cents: number | null };
export type InvoiceLine = {
  user_id: string;
  name: string;
  hours: number;
  rate_cents: number;
  amount_cents: number;
};

/**
 * Hours worked × each developer's saved rate. The rates always come from the
 * database, never from the request, so an invoice can only charge what the
 * admin set up. Developers with 0 hours are left off the invoice.
 */
export function buildInvoiceLines(
  developers: RatedDeveloper[],
  hours: unknown,
): { lines: InvoiceLine[]; total_cents: number } | { error: string } {
  if (!Array.isArray(hours)) return { error: "hours must be a list of { user_id, hours }" };
  const byId = new Map(developers.map((d) => [d.user_id, d]));
  const seen = new Set<string>();
  const lines: InvoiceLine[] = [];
  for (const entry of hours) {
    const developer = byId.get(String(entry?.user_id ?? ""));
    if (!developer) return { error: "Hours were sent for a developer who isn't on this initiative" };
    if (seen.has(developer.user_id)) return { error: `${developer.name} appears twice` };
    seen.add(developer.user_id);
    const worked = Number(entry.hours);
    if (!Number.isFinite(worked) || worked < 0 || worked > MAX_HOURS) {
      return { error: `Enter ${developer.name}'s hours as a number from 0 to ${MAX_HOURS}` };
    }
    if (worked === 0) continue;
    if (!developer.rate_cents) return { error: `${developer.name} has no hourly rate yet` };
    lines.push({
      user_id: developer.user_id,
      name: developer.name,
      hours: worked,
      rate_cents: developer.rate_cents,
      amount_cents: Math.round(worked * developer.rate_cents),
    });
  }
  const total_cents = lines.reduce((sum, line) => sum + line.amount_cents, 0);
  if (total_cents <= 0) return { error: "Enter the hours worked for at least one developer" };
  return { lines, total_cents };
}

export function formatMoney(cents: number, currency: string): string {
  return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

/** What the invoice line says, e.g. "Ana Torres — 12.5 h × 40.00 USD/h". */
export function describeLine(line: InvoiceLine, currency: string): string {
  return `${line.name} — ${line.hours} h × ${formatMoney(line.rate_cents, currency)}/h`;
}

/** A developer's name from their users row, falling back to the email. */
export function developerName(user: {
  firstName?: string | null;
  lastName?: string | null;
  userName?: string | null;
  email?: string | null;
}): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return full || user.userName || user.email || "Developer";
}
