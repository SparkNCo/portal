// @ts-nocheck
// Manual vs automatic invoicing, plus invoice amount/frequency while automatic.
// SPA-754: a client can also be charged hourly (charge_type "hourly") — see
// hourly.ts — and every client has an invoice currency.
// Self-contained on purpose (no imports from `users`/`stripe`); meant to be
// folded into those once verified.
//
// "manual" pauses collection on the customer's Stripe subscriptions so the admin
// can invoice outside the portal; "automatic" resumes it. Changing amount or
// frequency swaps a new Price onto the subscription (see syncSubscriptionPrice).
// With no subscription yet, values are just saved for later.
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { generateInvoice, getHourlyDetails, resolveAdmin, saveRates } from "./hourly.ts";
import { CURRENCIES, isCurrency } from "./hourlyBilling.ts";

const schema = "portal";
const INTERVALS = ["day", "week", "month", "year"];
const CHARGE_TYPES = ["flat", "hourly"];
const CUSTOMER_COLUMNS =
  "customer_id, stripe_customer_id, billing_mode, invoice_amount_cents, invoice_interval, invoice_interval_count, charge_type, invoice_currency, hourly_since";

// Duplicate of ../stripe/client.ts, kept local so this endpoint stays self-contained.
const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method === "GET") return await handleGet(req);
    if (req.method === "PATCH") return await handlePatch(req);
    if (req.method === "POST") return await handlePost(req);

    return jsonResponse({ error: "Method not allowed" }, 405);
  } catch (error) {
    console.error("[stripe-edit] error", error);
    return jsonResponse({ error: error.message }, 500);
  }
});

const handleGet = async (req: Request) => {
  const url = new URL(req.url);
  const customerId = url.searchParams.get("customer_id");

  if (!customerId) {
    return jsonResponse({ error: "customer_id is required" }, 400);
  }

  const { data, error } = await supabase.schema(schema)
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .eq("customer_id", customerId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return jsonResponse({ error: "Customer not found" }, 404);

  // The developers' rates and the next invoice's period: admin only.
  if (url.searchParams.get("view") === "hourly") {
    if (!(await resolveAdmin(req))) return jsonResponse({ error: "Admins only" }, 403);
    return jsonResponse(await getHourlyDetails(data));
  }

  return jsonResponse(formatCustomer(data));
};

// POST ?action=generate-invoice — see generateInvoice in hourly.ts.
const handlePost = async (req: Request) => {
  const action = new URL(req.url).searchParams.get("action");
  if (action !== "generate-invoice") return jsonResponse({ error: "Unknown action" }, 400);

  const adminId = await resolveAdmin(req);
  if (!adminId) return jsonResponse({ error: "Admins only" }, 403);

  const body = await req.json();
  if (!body?.customer_id) return jsonResponse({ error: "customer_id is required" }, 400);

  const { data: customer, error } = await supabase.schema(schema)
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .eq("customer_id", body.customer_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!customer) return jsonResponse({ error: "Customer not found" }, 404);

  const result = await generateInvoice(stripe, customer, body, adminId);
  return jsonResponse(result.body, result.status);
};

const handlePatch = async (req: Request) => {
  // Billing settings are the admin's to change (SPA-754 added rates, which set
  // what a client is charged) — the anon key alone isn't enough any more.
  if (!(await resolveAdmin(req))) return jsonResponse({ error: "Admins only" }, 403);

  const body = await req.json();
  const { customer_id, billing_mode, charge_type, rates } = body;

  if (!customer_id) {
    return jsonResponse({ error: "customer_id is required" }, 400);
  }

  const { data: customer, error: customerError } = await supabase
    .schema(schema)
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .eq("customer_id", customer_id)
    .maybeSingle();

  if (customerError) throw new Error(customerError.message);
  if (!customer) return jsonResponse({ error: "Customer not found" }, 404);

  const validation = validatePatchBody(body, customer);
  if (validation.error) return jsonResponse({ error: validation.error }, 400);

  const { updateFields } = validation;
  if (Object.keys(updateFields).length === 0 && rates === undefined) {
    return jsonResponse({ error: "No fields to update" }, 400);
  }

  // Rates have their own table and nothing to do with Stripe: saved first, so
  // a bad rate stops the request before anything else changes.
  if (rates !== undefined) {
    const ratesError = await saveRates(customer_id, rates);
    if (ratesError) return jsonResponse({ error: ratesError }, 400);
  }
  if (Object.keys(updateFields).length === 0) {
    return jsonResponse(formatCustomer(customer));
  }

  // Persist first, then Stripe; if Stripe fails the row is reverted (catch
  // below), so DB and Stripe never silently disagree.
  const { data, error } = await supabase.schema(schema)
    .from("customers")
    .update(updateFields)
    .eq("customer_id", customer_id)
    .select(CUSTOMER_COLUMNS)
    .single();

  if (error) throw new Error(error.message);

  let pausedSubscriptions: string[] = [];
  let resumedSubscriptions: string[] = [];
  let priceSync: { applied: boolean; subscriptionId?: string; priceId?: string } = {
    applied: false,
  };

  try {
    ({ pausedSubscriptions, resumedSubscriptions } = await applyBillingModeChange(
      customer,
      billing_mode,
      charge_type ?? customer.charge_type ?? "flat",
    ));
    const chargeChange = await applyChargeTypeChange(customer, updateFields);
    pausedSubscriptions.push(...chargeChange.pausedSubscriptions);
    resumedSubscriptions.push(...chargeChange.resumedSubscriptions);
    priceSync = await applyInvoiceSettingsChange(customer, updateFields);
  } catch (stripeError) {
    // If the revert also fails, DB and Stripe are out of sync and need a
    // human — surface a distinct error, not a generic 500.
    const { error: revertError } = await supabase.schema(schema)
      .from("customers")
      .update(revertValues(customer, updateFields))
      .eq("customer_id", customer_id);

    if (revertError) {
      console.error(
        "[stripe-edit] Stripe update failed AND revert failed — customer row is out of sync with Stripe",
        { customer_id, stripeError: stripeError.message, revertError: revertError.message },
      );
      throw new Error(
        `Stripe update failed and the database could not be reverted — customer ${customer_id} needs manual reconciliation. Original error: ${stripeError.message}`,
      );
    }

    throw new Error(stripeError.message);
  }

  return jsonResponse({
    ...formatCustomer(data),
    pausedSubscriptions,
    resumedSubscriptions,
    priceSync,
  });
};

// Builds the revert payload for a failed Stripe call — same keys as
// `updateFields`, but with each value taken from the pre-update `customer`
// row instead, so the DB update above can be undone field-for-field.
function revertValues(customer: any, updateFields: Record<string, unknown>) {
  const original: Record<string, unknown> = {};
  for (const key of Object.keys(updateFields)) {
    original[key] = customer[key] ?? null;
  }
  return original;
}

// Pure validation — figures out which columns this request actually wants to
// change and rejects anything malformed, without touching Stripe or the DB.
function validatePatchBody(
  body: any,
  customer: any,
): { error?: string; updateFields: Record<string, unknown> } {
  const {
    billing_mode,
    invoice_amount,
    invoice_interval,
    invoice_interval_count,
    charge_type,
    invoice_currency,
  } = body;
  const updateFields: Record<string, unknown> = {};

  if (billing_mode !== undefined) {
    if (billing_mode !== "automatic" && billing_mode !== "manual") {
      return { error: "billing_mode must be 'automatic' or 'manual'", updateFields };
    }
    updateFields.billing_mode = billing_mode;
  }

  const chargeError = applyChargeFields(updateFields, customer, charge_type, invoice_currency);
  if (chargeError) return { error: chargeError, updateFields };

  const wantsInvoiceSettings =
    invoice_amount !== undefined ||
    invoice_interval !== undefined ||
    invoice_interval_count !== undefined;

  if (!wantsInvoiceSettings) return { updateFields };

  const effectiveBillingMode = billing_mode ?? customer.billing_mode ?? "automatic";
  if (effectiveBillingMode !== "automatic") {
    return {
      error:
        "invoice_amount/invoice_interval/invoice_interval_count can only be set while billing_mode is 'automatic'",
      updateFields,
    };
  }

  const amountError = applyAmountField(updateFields, invoice_amount);
  if (amountError) return { error: amountError, updateFields };

  const intervalError = applyIntervalField(updateFields, invoice_interval);
  if (intervalError) return { error: intervalError, updateFields };

  const countError = applyIntervalCountField(updateFields, invoice_interval_count);
  if (countError) return { error: countError, updateFields };

  return { updateFields };
}

// charge_type ("flat" | "hourly") and invoice_currency. Switching to hourly
// records when, as the suggested start of the first hourly invoice.
function applyChargeFields(
  updateFields: Record<string, unknown>,
  customer: any,
  charge_type: unknown,
  invoice_currency: unknown,
) {
  if (charge_type !== undefined) {
    if (!CHARGE_TYPES.includes(charge_type as string)) {
      return "charge_type must be 'flat' or 'hourly'";
    }
    if (charge_type !== (customer.charge_type ?? "flat")) {
      updateFields.charge_type = charge_type;
      if (charge_type === "hourly") updateFields.hourly_since = new Date().toISOString();
    }
  }
  if (invoice_currency !== undefined) {
    if (!isCurrency(invoice_currency)) {
      return `invoice_currency must be one of: ${CURRENCIES.join(", ")}`;
    }
    updateFields.invoice_currency = invoice_currency;
  }
  return null;
}

function applyAmountField(updateFields: Record<string, unknown>, invoice_amount: unknown) {
  if (invoice_amount === undefined) return null;
  const amount = Number(invoice_amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return "invoice_amount must be a positive number";
  }
  updateFields.invoice_amount_cents = Math.round(amount * 100);
  return null;
}

function applyIntervalField(updateFields: Record<string, unknown>, invoice_interval: unknown) {
  if (invoice_interval === undefined) return null;
  if (!INTERVALS.includes(invoice_interval as string)) {
    return `invoice_interval must be one of: ${INTERVALS.join(", ")}`;
  }
  updateFields.invoice_interval = invoice_interval;
  return null;
}

function applyIntervalCountField(
  updateFields: Record<string, unknown>,
  invoice_interval_count: unknown,
) {
  if (invoice_interval_count === undefined) return null;
  const count = Number(invoice_interval_count);
  if (!Number.isInteger(count) || count <= 0) {
    return "invoice_interval_count must be a positive integer";
  }
  updateFields.invoice_interval_count = count;
  return null;
}

// Pauses/resumes Stripe collection when billing_mode actually changed and a
// Stripe customer is on file. No-op otherwise. An hourly client's
// subscription stays paused when going back to automatic: it's invoiced by
// the hour, not by the subscription.
async function applyBillingModeChange(
  customer: any,
  billing_mode: string | undefined,
  chargeType: string,
) {
  const result = { pausedSubscriptions: [] as string[], resumedSubscriptions: [] as string[] };

  if (billing_mode === undefined) return result;
  if (customer.billing_mode === billing_mode) return result;
  if (!customer.stripe_customer_id) return result;

  if (billing_mode === "manual") {
    result.pausedSubscriptions = await pauseCollection(customer.stripe_customer_id);
  } else if (chargeType !== "hourly") {
    result.resumedSubscriptions = await resumeCollection(customer.stripe_customer_id);
  }

  return result;
}

// SPA-754: switching to hourly pauses the flat subscription's collection (the
// admin invoices each period instead); back to flat resumes it — unless the
// client is invoiced manually, which keeps it paused anyway.
async function applyChargeTypeChange(customer: any, updateFields: Record<string, unknown>) {
  const result = { pausedSubscriptions: [] as string[], resumedSubscriptions: [] as string[] };
  const next = updateFields.charge_type;
  if (next === undefined || !customer.stripe_customer_id) return result;

  const billingMode = (updateFields.billing_mode as string | undefined) ??
    customer.billing_mode ?? "automatic";
  if (next === "hourly") {
    result.pausedSubscriptions = await pauseCollection(customer.stripe_customer_id);
  } else if (billingMode === "automatic") {
    result.resumedSubscriptions = await resumeCollection(customer.stripe_customer_id);
  }
  return result;
}

// Syncs the customer's Stripe subscription price when invoice settings
// changed and both an amount and an interval are known (from this request or
// what's already saved). No-op otherwise.
async function applyInvoiceSettingsChange(
  customer: any,
  updateFields: Record<string, unknown>,
): Promise<{ applied: boolean; subscriptionId?: string; priceId?: string }> {
  const effectiveChargeType =
    (updateFields.charge_type as string | undefined) ?? customer.charge_type ?? "flat";
  const touchesInvoiceSettings =
    "invoice_amount_cents" in updateFields ||
    "invoice_interval" in updateFields ||
    "invoice_interval_count" in updateFields ||
    "invoice_currency" in updateFields ||
    // Back to flat: the subscription gets the current amount and frequency.
    updateFields.charge_type === "flat";

  // An hourly client's subscription is paused and unused: nothing to sync.
  if (!touchesInvoiceSettings || !customer.stripe_customer_id || effectiveChargeType === "hourly") {
    return { applied: false };
  }
  const effectiveCurrency =
    (updateFields.invoice_currency as string | undefined) ?? customer.invoice_currency ?? "usd";

  const effectiveAmountCents =
    (updateFields.invoice_amount_cents as number | undefined) ?? customer.invoice_amount_cents;
  const effectiveInterval =
    (updateFields.invoice_interval as string | undefined) ?? customer.invoice_interval;
  const effectiveIntervalCount =
    (updateFields.invoice_interval_count as number | undefined) ??
    customer.invoice_interval_count ??
    1;

  if (!effectiveAmountCents || !effectiveInterval) {
    return { applied: false };
  }

  return syncSubscriptionPrice(
    customer.stripe_customer_id,
    effectiveAmountCents,
    effectiveInterval,
    effectiveIntervalCount,
    effectiveCurrency,
  );
}

// Pauses collection on every active/trialing/past_due subscription for this
// Stripe customer. `behavior: "void"` leaves invoices uncollected rather than
// marking them uncollectible — nothing is written off, it's just not charged
// while paused.
async function pauseCollection(stripeCustomerId: string): Promise<string[]> {
  const subscriptions = await stripe.subscriptions.list({
    customer: stripeCustomerId,
    status: "all",
  });

  const toPause = subscriptions.data.filter((sub) =>
    ["active", "trialing", "past_due"].includes(sub.status) &&
    !sub.pause_collection,
  );

  const paused: string[] = [];
  for (const sub of toPause) {
    console.log("[stripe-edit] pausing collection on subscription", sub.id);
    await stripe.subscriptions.update(sub.id, {
      pause_collection: { behavior: "void" },
    });
    paused.push(sub.id);
  }

  return paused;
}

// Resumes collection on every subscription for this Stripe customer that was
// previously paused.
async function resumeCollection(stripeCustomerId: string): Promise<string[]> {
  const subscriptions = await stripe.subscriptions.list({
    customer: stripeCustomerId,
    status: "all",
  });

  const toResume = subscriptions.data.filter((sub) => sub.pause_collection);

  const resumed: string[] = [];
  for (const sub of toResume) {
    console.log("[stripe-edit] resuming collection on subscription", sub.id);
    await stripe.subscriptions.update(sub.id, { pause_collection: "" });
    resumed.push(sub.id);
  }

  return resumed;
}

// Stripe prices are immutable: create a new recurring Price and re-point the
// subscription item at it, without proration (takes effect next invoice).
async function syncSubscriptionPrice(
  stripeCustomerId: string,
  amountCents: number,
  interval: string,
  intervalCount: number,
  currency: string,
): Promise<{ applied: boolean; subscriptionId?: string; priceId?: string }> {
  const subscriptions = await stripe.subscriptions.list({
    customer: stripeCustomerId,
    status: "all",
  });

  // Canceled subscriptions can't be updated (Stripe throws).
  const subscription = subscriptions.data.find((sub) => sub.status !== "canceled");

  const itemId = subscription?.items?.data?.[0]?.id;
  if (!subscription || !itemId) {
    // Settings stay saved in `customers` until a subscription exists.
    return { applied: false };
  }

  // Stripe can't move an existing subscription to another currency.
  if (subscription.currency && subscription.currency !== currency) {
    throw new Error(
      `This client's Stripe subscription is in ${subscription.currency.toUpperCase()}; Stripe can't switch an existing subscription to ${currency.toUpperCase()}.`,
    );
  }

  console.log(
    "[stripe-edit] creating new price",
    { amountCents, interval, intervalCount },
    "for subscription",
    subscription.id,
  );
  const price = await stripe.prices.create({
    unit_amount: amountCents,
    currency,
    recurring: { interval, interval_count: intervalCount },
    product_data: { name: `Portal invoice — ${stripeCustomerId}` },
  });

  await stripe.subscriptions.update(subscription.id, {
    items: [{ id: itemId, price: price.id }],
    proration_behavior: "none",
  });

  return { applied: true, subscriptionId: subscription.id, priceId: price.id };
}

const formatCustomer = (data: any) => ({
  ...data,
  billing_mode: data.billing_mode ?? "automatic",
  charge_type: data.charge_type ?? "flat",
  invoice_currency: data.invoice_currency ?? "usd",
  invoice_amount:
    typeof data.invoice_amount_cents === "number"
      ? data.invoice_amount_cents / 100
      : null,
});

const jsonResponse = (data: any, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
};
