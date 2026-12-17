// @ts-nocheck
// SPA-754: hourly billing — the developers on an initiative and their rates,
// and generating an invoice from the hours they worked. Admin only: the caller
// must send their own session token (the anon key isn't enough), because this
// sets what a client is charged and emails them an invoice.
import { supabase } from "../client.ts";
import {
  buildInvoiceLines,
  describeLine,
  developerName,
  nextPeriod,
  parseRates,
} from "./hourlyBilling.ts";

const schema = "portal";

/** The calling admin's users.id, or null when the caller isn't a signed-in admin. */
export async function resolveAdmin(req: Request): Promise<string | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  const email = data?.user?.email;
  if (error || !email) return null;
  const { data: caller } = await supabase.schema(schema)
    .from("users")
    .select("id, role")
    .eq("email", email)
    .maybeSingle();
  return caller?.role === "admin" ? caller.id : null;
}

// The developers assigned to this initiative, with their rate (null when not
// set yet). `assignments.customer_id` holds the client's own users.id, not
// customers.customer_id, so this goes through the client's users row first.
export async function ratedDevelopers(customerId: string) {
  const { data: clientUsers, error: clientError } = await supabase.schema(schema)
    .from("users")
    .select("id")
    .eq("customer_id", customerId)
    .eq("role", "customer");
  if (clientError) throw new Error(clientError.message);
  const clientIds = (clientUsers ?? []).map((u) => u.id);
  if (clientIds.length === 0) return [];

  const { data: assignments, error: assignmentsError } = await supabase.schema(schema)
    .from("assignments")
    .select("user_id, allocation")
    .in("customer_id", clientIds)
    .eq("role", "developer");
  if (assignmentsError) throw new Error(assignmentsError.message);
  const allocationById = new Map((assignments ?? []).map((a) => [a.user_id, a.allocation]));
  const developerIds = [...allocationById.keys()];
  if (developerIds.length === 0) return [];

  const [{ data: users, error: usersError }, { data: rates, error: ratesError }] = await Promise.all([
    supabase.schema(schema)
      .from("users")
      .select("id, email, firstName, lastName, userName")
      .in("id", developerIds),
    supabase.schema(schema)
      .from("customer_hourly_rates")
      .select("user_id, rate_cents")
      .eq("customer_id", customerId),
  ]);
  if (usersError) throw new Error(usersError.message);
  if (ratesError) throw new Error(ratesError.message);
  const rateById = new Map((rates ?? []).map((r) => [r.user_id, r.rate_cents]));

  return (users ?? [])
    .map((user) => ({
      user_id: user.id,
      name: developerName(user),
      email: user.email ?? null,
      allocation: allocationById.get(user.id) ?? null,
      rate_cents: rateById.get(user.id) ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function lastInvoice(customerId: string) {
  const { data, error } = await supabase.schema(schema)
    .from("hourly_invoices")
    .select("period_start, period_end, currency, total_cents, hosted_invoice_url, created_at")
    .eq("customer_id", customerId)
    .order("period_end", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// GET ?customer_id=…&view=hourly — what the rates form and the Generate
// invoice modal need.
export async function getHourlyDetails(customer: any) {
  const [developers, last] = await Promise.all([
    ratedDevelopers(customer.customer_id),
    lastInvoice(customer.customer_id),
  ]);
  const interval = customer.invoice_interval ?? "month";
  const count = customer.invoice_interval_count ?? 1;
  const period = last
    ? nextPeriod({ lastPeriodEnd: last.period_end, interval, count })
    : null;
  return {
    developers: developers.map(({ rate_cents, ...d }) => ({
      ...d,
      rate: rate_cents == null ? null : rate_cents / 100,
    })),
    last_invoice: last
      ? { ...last, total: last.total_cents / 100, total_cents: undefined }
      : null,
    // Null for the first invoice: the admin picks its start date.
    next_period: period && !("error" in period) ? period : null,
    suggested_start: (customer.hourly_since ?? new Date().toISOString()).slice(0, 10),
  };
}

/** Saves the rates the admin set: a null rate removes that developer's rate. */
export async function saveRates(customerId: string, value: unknown): Promise<string | null> {
  const parsed = parseRates(value);
  if ("error" in parsed) return parsed.error;

  const developerIds = new Set((await ratedDevelopers(customerId)).map((d) => d.user_id));
  if (parsed.rates.some((r) => !developerIds.has(r.user_id))) {
    return "Rates can only be set for developers assigned to this initiative";
  }

  const toSave = parsed.rates.filter((r) => r.rate_cents != null);
  const toClear = parsed.rates.filter((r) => r.rate_cents == null).map((r) => r.user_id);
  if (toSave.length > 0) {
    const { error } = await supabase.schema(schema)
      .from("customer_hourly_rates")
      .upsert(
        toSave.map((r) => ({
          customer_id: customerId,
          user_id: r.user_id,
          rate_cents: r.rate_cents,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: "customer_id,user_id" },
      );
    if (error) throw new Error(error.message);
  }
  if (toClear.length > 0) {
    const { error } = await supabase.schema(schema)
      .from("customer_hourly_rates")
      .delete()
      .eq("customer_id", customerId)
      .in("user_id", toClear);
    if (error) throw new Error(error.message);
  }
  return null;
}

// POST ?action=generate-invoice — { customer_id, hours: [{ user_id, hours }],
// period_start (first invoice only) }. Reserves the period in hourly_invoices
// first (its unique period start stops a second invoice for the same period),
// then creates the Stripe invoice, finalizes it and emails it to the client.
// If Stripe fails, the reservation and any draft invoice are removed.
export async function generateInvoice(stripe: any, customer: any, body: any, adminId: string) {
  if (customer.charge_type !== "hourly") {
    return { status: 400, body: { error: "This client isn't charged hourly" } };
  }
  if ((customer.billing_mode ?? "automatic") !== "automatic") {
    return { status: 400, body: { error: "This client is invoiced manually, outside the portal" } };
  }
  if (!customer.stripe_customer_id) {
    return { status: 400, body: { error: "This client has no Stripe Customer ID" } };
  }
  if (!customer.invoice_interval) {
    return { status: 400, body: { error: "Set the invoice frequency first" } };
  }

  const developers = await ratedDevelopers(customer.customer_id);
  const built = buildInvoiceLines(developers, body.hours);
  if ("error" in built) return { status: 400, body: { error: built.error } };

  const last = await lastInvoice(customer.customer_id);
  const period = nextPeriod({
    lastPeriodEnd: last?.period_end ?? null,
    firstStart: body.period_start,
    interval: customer.invoice_interval,
    count: customer.invoice_interval_count ?? 1,
  });
  if ("error" in period) return { status: 400, body: { error: period.error } };

  const currency = customer.invoice_currency ?? "usd";
  const { data: row, error: reserveError } = await supabase.schema(schema)
    .from("hourly_invoices")
    .insert({
      customer_id: customer.customer_id,
      period_start: period.start,
      period_end: period.end,
      currency,
      total_cents: built.total_cents,
      lines: built.lines,
      created_by: adminId,
    })
    .select("id")
    .single();
  if (reserveError) {
    if (reserveError.code === "23505") {
      return { status: 409, body: { error: `The period starting ${period.start} was already invoiced` } };
    }
    throw new Error(reserveError.message);
  }

  let draftId: string | null = null;
  let finalizedId: string | null = null;
  try {
    const invoice = await stripe.invoices.create({
      customer: customer.stripe_customer_id,
      currency,
      collection_method: "send_invoice",
      days_until_due: 30,
      auto_advance: false,
      // Only this invoice's own lines, not stray pending invoice items.
      pending_invoice_items_behavior: "exclude",
      description: `Hours worked from ${period.start} to ${period.end}`,
      metadata: {
        portal_hourly_invoice_id: row.id,
        period_start: period.start,
        period_end: period.end,
      },
    });
    draftId = invoice.id;
    // One after another, so the lines keep their order on the invoice.
    await built.lines.reduce(
      (previous, line) =>
        previous.then(() =>
          stripe.invoiceItems.create({
            customer: customer.stripe_customer_id,
            invoice: invoice.id,
            currency,
            amount: line.amount_cents,
            description: describeLine(line, currency),
            period: {
              start: Math.floor(Date.parse(`${period.start}T00:00:00Z`) / 1000),
              end: Math.floor(Date.parse(`${period.end}T23:59:59Z`) / 1000),
            },
          }),
        ),
      Promise.resolve(),
    );
    const finalized = await stripe.invoices.finalizeInvoice(invoice.id);
    // Finalized: it can't be deleted any more, only voided.
    finalizedId = finalized.id;
    const sent = await stripe.invoices.sendInvoice(finalized.id);

    await supabase.schema(schema)
      .from("hourly_invoices")
      .update({ stripe_invoice_id: sent.id, hosted_invoice_url: sent.hosted_invoice_url ?? null })
      .eq("id", row.id);

    return {
      status: 200,
      body: {
        period_start: period.start,
        period_end: period.end,
        currency,
        total: built.total_cents / 100,
        lines: built.lines,
        stripe_invoice_id: sent.id,
        hosted_invoice_url: sent.hosted_invoice_url ?? null,
      },
    };
  } catch (stripeError) {
    console.error("[stripe-edit] generating the hourly invoice failed", stripeError);
    if (finalizedId) {
      // Finalized but not sent: keep the row (with the invoice's id) so the
      // period isn't invoiced twice; the admin can send it from Stripe.
      await supabase.schema(schema)
        .from("hourly_invoices")
        .update({ stripe_invoice_id: finalizedId })
        .eq("id", row.id);
      throw new Error(
        `The invoice ${finalizedId} was created in Stripe but couldn't be emailed — send it from the Stripe dashboard. (${stripeError.message})`,
      );
    }
    if (draftId) {
      await stripe.invoices.del(draftId).catch((e) =>
        console.error("[stripe-edit] couldn't delete the draft invoice", draftId, e),
      );
    }
    await supabase.schema(schema).from("hourly_invoices").delete().eq("id", row.id);
    throw new Error(`Stripe couldn't create the invoice: ${stripeError.message}`);
  }
}
