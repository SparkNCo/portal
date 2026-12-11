// @ts-nocheck
// GET /stripe/admin-overview?from=YYYY-MM-DD&to=YYYY-MM-DD — Admin → Billing,
// read-only. Admins only (checked from the caller's session token).
//
// - payments: succeeded charges created in the range, with Stripe's fee,
//   refunds and net. Charges, not invoices, so one-time payments (a payment
//   link with no invoice) are counted too; `kind` tells them apart.
// - openInvoices: every invoice still open today (owed), whatever its date.
// - uncollectible: invoices marked uncollectible, created in the range.
// - subscriptions: active and past-due ones, with what each brings in a
//   month. Paused ones (manual invoicing pauses collection) are flagged.
// - manualClients: clients on manual invoicing, billed outside Stripe, so
//   their income isn't here.
//
// Each Stripe customer is matched to a portal client by
// customers.stripe_customer_id; the rest come back unlinked, with Stripe's
// name or email, so missing links show up.
import { supabase } from "../client.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { stripe } from "./client.ts";
import { rangeToUnix, subscriptionMonthlyAmount, unixToIso } from "./billingRules.ts";
import { corsHeaders } from "../utils/headers.ts";

// The route as index.ts serves it: CORS headers, errors as JSON 500s.
export async function adminBillingOverviewRoute(req: Request): Promise<Response> {
  try {
    const res = await adminBillingOverview(req);
    return new Response(res.body, {
      status: res.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[stripe/admin-overview]", err);
    return new Response(JSON.stringify({ error: String(err?.message ?? err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Upper bound per list, well past an agency's volume; Stripe pages 100 at a time.
const MAX_ITEMS = 5000;

const json = (body: unknown, status = 200) => Response.json(body, { status });

async function portalClients() {
  const { data, error } = await supabase
    .schema("portal")
    .from("customers")
    .select("clientName, linear_slug, stripe_customer_id, billing_mode");
  if (error) throw new Error(error.message);
  return data ?? [];
}

// The Stripe customer, expanded or as an id, → who it is in the portal.
function customerResolver(clients) {
  const byStripeId = new Map(
    clients.filter((c) => c.stripe_customer_id).map((c) => [c.stripe_customer_id, c]),
  );
  return (customer, fallback: { name?: string | null; email?: string | null } = {}) => {
    const stripeId = typeof customer === "string" ? customer : customer?.id ?? null;
    const expanded = typeof customer === "object" && customer && !customer.deleted ? customer : null;
    const client = stripeId ? byStripeId.get(stripeId) : null;
    const stripeLabel = expanded?.name || expanded?.email || fallback.name || fallback.email || stripeId || "Unknown";
    return {
      stripeId,
      linked: !!client,
      // Grouping key: the portal client, else the Stripe customer.
      key: client ? `client:${client.linear_slug ?? client.clientName}` : `stripe:${stripeId ?? stripeLabel}`,
      name: client?.clientName ?? stripeLabel,
      email: expanded?.email ?? fallback.email ?? null,
    };
  };
}

export async function adminBillingOverview(req: Request): Promise<Response> {
  const caller = await resolveCaller(req, "portal");
  if (!caller) return json({ error: "Unauthorized" }, 401);
  if (caller.role !== "admin") return json({ error: "Admins only" }, 403);

  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || from > to) {
    return json({ error: "from and to must be dates (YYYY-MM-DD), from on or before to" }, 400);
  }
  const created = rangeToUnix(from, to);

  const [clients, charges, openInvoices, uncollectible, active, pastDue] = await Promise.all([
    portalClients(),
    stripe.charges
      .list({ created, limit: 100, expand: ["data.balance_transaction", "data.customer", "data.invoice"] })
      .autoPagingToArray({ limit: MAX_ITEMS }),
    stripe.invoices
      .list({ status: "open", limit: 100, expand: ["data.customer"] })
      .autoPagingToArray({ limit: MAX_ITEMS }),
    stripe.invoices
      .list({ status: "uncollectible", created, limit: 100, expand: ["data.customer"] })
      .autoPagingToArray({ limit: MAX_ITEMS }),
    stripe.subscriptions
      .list({ status: "active", limit: 100, expand: ["data.customer"] })
      .autoPagingToArray({ limit: MAX_ITEMS }),
    stripe.subscriptions
      .list({ status: "past_due", limit: 100, expand: ["data.customer"] })
      .autoPagingToArray({ limit: MAX_ITEMS }),
  ]);

  const resolve = customerResolver(clients);

  const payments = charges
    .filter((c) => c.status === "succeeded")
    .map((c) => {
      const bt = typeof c.balance_transaction === "object" ? c.balance_transaction : null;
      const invoice = typeof c.invoice === "object" ? c.invoice : null;
      return {
        id: c.id,
        created: unixToIso(c.created),
        currency: c.currency,
        amount: c.amount,
        refunded: c.amount_refunded ?? 0,
        // From the balance transaction; without it (rare) fee unknown → 0.
        // Its amounts are in the account's currency, same as amount for a
        // single-currency account.
        fee: bt?.fee ?? 0,
        net: (bt?.net ?? c.amount) - (c.amount_refunded ?? 0),
        kind: c.invoice ? "invoice" : "one_time",
        invoiceNumber: invoice?.number ?? null,
        description: c.description ?? invoice?.lines?.data?.[0]?.description ?? null,
        receiptUrl: c.receipt_url ?? null,
        customer: resolve(c.customer, { name: c.billing_details?.name, email: c.billing_details?.email }),
      };
    });

  const invoiceRow = (inv) => ({
    id: inv.id,
    number: inv.number ?? null,
    created: unixToIso(inv.created),
    dueDate: unixToIso(inv.due_date),
    currency: inv.currency,
    amountDue: inv.amount_remaining ?? inv.amount_due ?? 0,
    hostedUrl: inv.hosted_invoice_url ?? null,
    customer: resolve(inv.customer, { name: inv.customer_name, email: inv.customer_email }),
  });

  const subscriptions = [...active, ...pastDue].map((s) => ({
    id: s.id,
    status: s.status,
    paused: !!s.pause_collection,
    currency: s.currency,
    monthlyAmount: subscriptionMonthlyAmount(s.items?.data ?? []),
    nextChargeAt: unixToIso(s.current_period_end),
    customer: resolve(s.customer),
  }));

  const manualClients = clients
    .filter((c) => c.billing_mode === "manual")
    .map((c) => ({ name: c.clientName ?? c.linear_slug ?? "Unnamed", linkedToStripe: !!c.stripe_customer_id }));

  return json({
    from,
    to,
    payments,
    openInvoices: openInvoices.map(invoiceRow),
    uncollectible: uncollectible.map(invoiceRow),
    subscriptions,
    manualClients,
  });
}
