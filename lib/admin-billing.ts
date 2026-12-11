// Admin → Billing: the fetch and the pure aggregation the page draws
// (totals, income per month and per client, recurring and projected income,
// what's owed). Amounts are Stripe's: integer cents. Tested in
// tests/unit/admin-billing.spec.ts.

export type BillingCustomer = {
  stripeId: string | null;
  linked: boolean; // matched to a portal client by customers.stripe_customer_id
  key: string;
  name: string;
  email: string | null;
};

export type BillingPayment = {
  id: string;
  created: string; // ISO
  currency: string;
  amount: number;
  refunded: number;
  fee: number;
  net: number;
  kind: "invoice" | "one_time";
  invoiceNumber: string | null;
  description: string | null;
  receiptUrl: string | null;
  customer: BillingCustomer;
};

export type BillingInvoice = {
  id: string;
  number: string | null;
  created: string | null;
  dueDate: string | null;
  currency: string;
  amountDue: number;
  hostedUrl: string | null;
  customer: BillingCustomer;
};

export type BillingSubscription = {
  id: string;
  status: "active" | "past_due" | string;
  paused: boolean;
  currency: string;
  monthlyAmount: number;
  nextChargeAt: string | null;
  customer: BillingCustomer;
};

export type BillingOverview = {
  from: string;
  to: string;
  payments: BillingPayment[];
  openInvoices: BillingInvoice[];
  uncollectible: BillingInvoice[];
  subscriptions: BillingSubscription[];
  manualClients: { name: string; linkedToStripe: boolean }[];
};

export const PROJECTION_MONTHS = 3;

export function formatMoney(cents: number, currency = "usd"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    maximumFractionDigits: Math.abs(cents) >= 100_000 ? 0 : 2,
  }).format(cents / 100);
}

// Subscriptions that will charge: active and not paused (manual invoicing
// pauses collection). Past-due ones are owed, not projected.
export const isRecurring = (s: BillingSubscription) => s.status === "active" && !s.paused;

export type BillingKpis = {
  gross: number;
  refunded: number;
  fees: number;
  net: number;
  payments: number;
  mrr: number;
  projected: number;
  outstanding: number;
  overdue: number;
};

export function billingKpis(
  payments: BillingPayment[],
  subscriptions: BillingSubscription[],
  openInvoices: BillingInvoice[],
  now: Date = new Date(),
): BillingKpis {
  const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0);
  const mrr = sum(subscriptions.filter(isRecurring), (s) => s.monthlyAmount);
  const overdue = openInvoices.filter((i) => i.dueDate && Date.parse(i.dueDate) < now.getTime());
  return {
    gross: sum(payments, (p) => p.amount),
    refunded: sum(payments, (p) => p.refunded),
    fees: sum(payments, (p) => p.fee),
    net: sum(payments, (p) => p.net),
    payments: payments.length,
    mrr,
    projected: mrr * PROJECTION_MONTHS,
    outstanding: sum(openInvoices, (i) => i.amountDue),
    overdue: sum(overdue, (i) => i.amountDue),
  };
}

export type ClientTotal = {
  key: string;
  name: string;
  linked: boolean;
  gross: number;
  net: number;
  payments: number;
  share: number; // of gross, 0–1
  mrr: number;
  outstanding: number;
};

// One row per client with payments, a recurring subscription or an open
// invoice; most collected first.
export function totalsByClient(
  payments: BillingPayment[],
  subscriptions: BillingSubscription[] = [],
  openInvoices: BillingInvoice[] = [],
): ClientTotal[] {
  const rows = new Map<string, ClientTotal>();
  const row = (c: BillingCustomer) => {
    let r = rows.get(c.key);
    if (!r) {
      r = { key: c.key, name: c.name, linked: c.linked, gross: 0, net: 0, payments: 0, share: 0, mrr: 0, outstanding: 0 };
      rows.set(c.key, r);
    }
    return r;
  };
  for (const p of payments) {
    const r = row(p.customer);
    r.gross += p.amount;
    r.net += p.net;
    r.payments += 1;
  }
  for (const s of subscriptions.filter(isRecurring)) row(s.customer).mrr += s.monthlyAmount;
  for (const i of openInvoices) row(i.customer).outstanding += i.amountDue;

  const total = payments.reduce((s, p) => s + p.amount, 0);
  for (const r of rows.values()) r.share = total ? r.gross / total : 0;
  return [...rows.values()].sort(
    (a, b) => b.gross - a.gross || b.mrr - a.mrr || b.outstanding - a.outstanding || a.name.localeCompare(b.name),
  );
}

export const OTHER_CLIENTS = "__other__";

export type MonthlyRow = { month: string } & Record<string, number | string>;

// Every month of the range (empty ones too), gross collected per client;
// past `maxSeries` clients the smallest are summed into OTHER_CLIENTS.
export function monthlyByClient(
  payments: BillingPayment[],
  from: string,
  to: string,
  maxSeries = 7,
): { rows: MonthlyRow[]; series: { key: string; name: string }[] } {
  const clients = totalsByClient(payments);
  const shown = clients.length > maxSeries ? clients.slice(0, maxSeries - 1) : clients;
  const shownKeys = new Set(shown.map((c) => c.key));
  const series = shown.map((c) => ({ key: c.key, name: c.name }));
  if (clients.length > shown.length) series.push({ key: OTHER_CLIENTS, name: "Other" });

  const rows = new Map<string, MonthlyRow>();
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const last = to.slice(0, 7);
  for (;;) {
    const month = `${y}-${String(m).padStart(2, "0")}`;
    if (month > last) break;
    rows.set(month, Object.fromEntries([["month", month], ...series.map((s) => [s.key, 0])]) as MonthlyRow);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  for (const p of payments) {
    const r = rows.get(p.created.slice(0, 7));
    if (!r) continue;
    const key = shownKeys.has(p.customer.key) ? p.customer.key : OTHER_CLIENTS;
    r[key] = (r[key] as number) + p.amount;
  }
  return { rows: [...rows.values()], series };
}

// The currencies seen; totals only add up when there's one.
export function currenciesOf(overview: Pick<BillingOverview, "payments" | "openInvoices" | "subscriptions">): string[] {
  return [
    ...new Set([
      ...overview.payments.map((p) => p.currency),
      ...overview.openInvoices.map((i) => i.currency),
      ...overview.subscriptions.map((s) => s.currency),
    ]),
  ];
}

export async function fetchAdminBilling(from: string, to: string, accessToken: string): Promise<BillingOverview> {
  const params = new URLSearchParams({ from, to });
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe/admin-overview?${params}`, {
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY!,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? "Failed to load billing");
  return body as BillingOverview;
}
