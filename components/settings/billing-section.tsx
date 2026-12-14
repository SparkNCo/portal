"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { NextPaymentPanel } from "./billing-panels/next-payment-panel";
import { InvoicesPanel } from "./billing-panels/invoices-panel";
import { PendingBalancePanel } from "./billing-panels/pending-balance";
import { PaymentMethodPanel } from "./billing-panels/payment-method-expand";
import { LoadingDataPanel } from "../loader";
import { useAuth } from "../AuthContext";
import { supabase } from "@/lib/supabase-client";
import { API_HEADERS, API_JSON_HEADERS } from "@/lib/api-headers";
import { CreditCard, Eye, EyeOff, Pencil } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NumberStepper } from "@/components/shared/number-stepper";
import { cn } from "@/lib/utils";
import {
  CURRENCIES,
  describeCadence,
  formatMoney,
  type ChargeType,
  type Interval,
} from "@/lib/hourly-billing";
import {
  adminJsonHeaders,
  HourlyRatesFields,
  HourlySummary,
  hourlyDetailsKey,
  useHourlyDetails,
} from "./hourly-billing";

export async function fetchBillingData({ user }: { user: any }) {
  const customerId = user?.stripe_customer_id ?? user?.customer_id;
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe/client?customer_id=${customerId}`;
  console.log("[fetchBillingData] requesting", {
    url,
    customerId,
    headers: API_HEADERS,
  });

  const res = await fetch(url, { headers: API_HEADERS });

  console.log("[fetchBillingData] response status", res.status, res.ok);

  if (!res.ok) {
    const body = await res.text().catch(() => "<unreadable body>");
    console.error("[fetchBillingData] failed response body:", body);
    throw new Error("Failed to fetch billing data");
  }

  const data = await res.json();
  console.log("[fetchBillingData] success", data);
  return data;
}

function calculateInvoicesBalance(invoices: any[] = []) {
  let totalOutstanding = 0;
  let currency = "usd";

  invoices.forEach((inv) => {
    const due = inv.amountDue ?? 0;
    const paid = inv.amountPaid ?? 0;

    const remaining = Math.max(due - paid, 0);

    totalOutstanding += remaining;

    if (inv.currency) {
      currency = inv.currency;
    }
  });

  return {
    amount: totalOutstanding,
    currency,
    hasPendingBalance: totalOutstanding > 0,
  };
}

/* ---------------- Stripe Customer ID ---------------- */

/* ---------------- Billing mode (manual vs automatic) ---------------- */
// SPA-384: routed through the standalone `stripe-edit` endpoint rather than
// `users?type=customer`, to keep this in-progress toggle isolated from the
// already-deployed `users` function.

function BillingModeFields({
  customerId,
  billingMode,
  onSaved,
}: {
  customerId?: string;
  billingMode: "automatic" | "manual";
  onSaved?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (nextMode: "automatic" | "manual") => {
      if (!customerId)
        throw new Error("Missing customer record for this account");

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe-edit`,
        {
          method: "PATCH",
          headers: await adminJsonHeaders(),
          body: JSON.stringify({
            customer_id: customerId,
            billing_mode: nextMode,
          }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to save billing mode");
      }

      return res.json();
    },
    onSuccess: () => {
      setError(null);
      onSaved?.();
    },
    onError: (err: any) => {
      setError(err?.message ?? "Failed to save billing mode");
    },
  });

  const nextMode = billingMode === "automatic" ? "manual" : "automatic";
  const nextModeLabel = nextMode === "automatic" ? "Automatic" : "Manual";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="smalltext text-card">Invoicing</p>
        <p className="smalltext text-foreground/70">
          Automatic charges this client through Stripe. Manual hides the
          Stripe billing dashboard — invoice this client outside the portal.
        </p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="smalltext text-foreground">
          Current mode:{" "}
          <span className="font-medium text-primary capitalize">
            {billingMode}
          </span>
        </p>
        <Button
          size="sm"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(nextMode)}
          className="bg-primary text-primary-foreground hover:bg-primary/90 smalltext"
        >
          {mutation.isPending ? "Saving..." : `Change mode to ${nextModeLabel}`}
        </Button>
      </div>
      {error && <p className="smalltext text-destructive">{error}</p>}
    </div>
  );
}

/* ---------------- Invoice settings (both invoicing modes) ---------------- */
// SPA-384: same isolated `stripe-edit` endpoint as the billing mode toggle.
// SPA-754: a flat amount every N interval, or hourly — invoiced every N
// interval from the hours each developer worked × their rate — in the
// client's currency either way.

const INTERVAL_OPTIONS: { value: Interval; label: string }[] = [
  { value: "day", label: "day(s)" },
  { value: "week", label: "week(s)" },
  { value: "month", label: "month(s)" },
  { value: "year", label: "year(s)" },
];

const CHARGE_TYPE_OPTIONS: { value: ChargeType; label: string }[] = [
  { value: "flat", label: "Flat rate" },
  { value: "hourly", label: "Charge hourly" },
];

function describeInvoiceSchedule(
  chargeType: ChargeType,
  amount: number | null,
  interval: Interval | null,
  intervalCount: number | null,
  currency: string,
) {
  if (chargeType === "hourly") {
    const cadence = interval ? `, invoiced ${describeCadence(interval, intervalCount ?? 1)}` : "";
    return `Hourly${cadence} · ${currency.toUpperCase()}`;
  }
  if (amount == null || !interval) return "Not set yet";
  return `${formatMoney(amount, currency)} ${describeCadence(interval, intervalCount ?? 1)}`;
}

function ChargeTypeToggle({
  value,
  onChange,
}: {
  value: ChargeType;
  onChange: (value: ChargeType) => void;
}) {
  return (
    <div role="radiogroup" aria-label="How this client is charged" className="flex gap-1 p-1 rounded-lg bg-muted border border-border w-fit">
      {CHARGE_TYPE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "px-3 py-1.5 rounded-md smalltext font-medium transition-all",
            value === option.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function FrequencyFields({
  intervalCount,
  onIntervalCountChange,
  interval,
  onIntervalChange,
}: {
  intervalCount: string;
  onIntervalCountChange: (value: string) => void;
  interval: Interval;
  onIntervalChange: (value: Interval) => void;
}) {
  const bumpIntervalCount = (delta: number) => {
    const next = Math.max(1, (Number.parseInt(intervalCount, 10) || 1) + delta);
    onIntervalCountChange(String(next));
  };
  return (
    <>
      <span className="smalltext text-foreground/70">every</span>
      <NumberStepper
        min={1}
        step={1}
        value={intervalCount}
        onChange={onIntervalCountChange}
        onBump={bumpIntervalCount}
        className="w-16"
      />
      <Select value={interval} onValueChange={(v) => onIntervalChange(v as Interval)}>
        <SelectTrigger className="h-9 w-28 smalltext" aria-label="Invoice frequency unit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {INTERVAL_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value} className="smalltext">
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

function InvoiceSettingsFields({
  customerId,
  billingMode,
  chargeType: savedChargeType,
  invoiceCurrency,
  invoiceAmount,
  invoiceInterval,
  invoiceIntervalCount,
  onSaved,
}: {
  customerId?: string;
  billingMode: "automatic" | "manual";
  chargeType: ChargeType;
  invoiceCurrency: string;
  invoiceAmount: number | null;
  invoiceInterval: Interval | null;
  invoiceIntervalCount: number | null;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [chargeType, setChargeType] = useState<ChargeType>("flat");
  const [currency, setCurrency] = useState("usd");
  const [amount, setAmount] = useState("");
  const [interval, setInterval] = useState<Interval>("month");
  const [intervalCount, setIntervalCount] = useState("1");
  // Only the rates the admin typed; the rest show what's saved.
  const [rateEdits, setRateEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const hourlyDetails = useHourlyDetails(customerId, editing && chargeType === "hourly");
  const developers = hourlyDetails.data?.developers ?? [];
  const rates: Record<string, string> = Object.fromEntries(
    developers.map((d) => [d.user_id, rateEdits[d.user_id] ?? (d.rate == null ? "" : String(d.rate))]),
  );

  const bumpAmount = (delta: number) => {
    const next = Math.max(0, (Number.parseFloat(amount) || 0) + delta);
    setAmount(next.toFixed(2));
  };

  const mutation = useMutation({
    mutationFn: async () => {
      if (!customerId)
        throw new Error("Missing customer record for this account");

      const countNum = Number(intervalCount);
      if (!Number.isInteger(countNum) || countNum <= 0) {
        throw new Error("Enter a valid frequency");
      }
      const payload: Record<string, unknown> = {
        customer_id: customerId,
        charge_type: chargeType,
        invoice_currency: currency,
        invoice_interval: interval,
        invoice_interval_count: countNum,
      };

      if (chargeType === "flat") {
        const amountNum = Number(amount);
        if (!Number.isFinite(amountNum) || amountNum <= 0) {
          throw new Error("Enter a valid amount");
        }
        payload.invoice_amount = amountNum;
      } else {
        const entries = developers.map((d) => ({ user_id: d.user_id, rate: (rates[d.user_id] ?? "").trim() }));
        if (entries.some((e) => e.rate && !(Number(e.rate) > 0))) {
          throw new Error("Hourly rates must be positive numbers");
        }
        payload.rates = entries.map((e) => ({ user_id: e.user_id, rate: e.rate ? Number(e.rate) : null }));
      }

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe-edit`,
        {
          method: "PATCH",
          headers: await adminJsonHeaders(),
          body: JSON.stringify(payload),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to save invoice settings");
      }

      return res.json() as Promise<{ priceSync?: { applied: boolean } }>;
    },
    onSuccess: (data) => {
      setEditing(false);
      setError(null);
      // Hourly clients aren't charged by the subscription — no notice for them.
      setNotice(
        chargeType === "hourly" || data?.priceSync?.applied
          ? null
          : "Saved, but this client has no active Stripe subscription yet — nothing is being charged until one exists.",
      );
      queryClient.invalidateQueries({ queryKey: hourlyDetailsKey(customerId) });
      onSaved?.();
    },
    onError: (err: any) => {
      setError(err?.message ?? "Failed to save invoice settings");
    },
  });

  const startEditing = () => {
    setChargeType(savedChargeType);
    setCurrency(invoiceCurrency);
    setAmount(invoiceAmount != null ? String(invoiceAmount) : "");
    setInterval(invoiceInterval ?? "month");
    setIntervalCount(String(invoiceIntervalCount ?? 1));
    setRateEdits({});
    setError(null);
    setNotice(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setError(null);
    setEditing(false);
  };

  if (editing) {
    const canSave = chargeType === "hourly" ? !hourlyDetails.isLoading : !!amount.trim();
    return (
      <div className="flex flex-col gap-3">
        <p className="smalltext text-foreground">Invoice settings</p>
        <ChargeTypeToggle value={chargeType} onChange={setChargeType} />
        {chargeType === "hourly" && savedChargeType === "flat" && (
          <p className="smalltext text-foreground/70">
            Switching to hourly pauses this client&apos;s flat-rate Stripe subscription. You&apos;ll
            generate an invoice each period from the hours worked.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="smalltext text-foreground/70">Currency</span>
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger className="h-9 w-52 smalltext" aria-label="Invoice currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="smalltext">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chargeType === "flat" ? (
            <NumberStepper
              autoFocus
              min={0}
              step={0.01}
              value={amount}
              onChange={setAmount}
              onBump={bumpAmount}
              placeholder="0.00"
              className="w-32"
              leadingSlot={
                <span className="flex items-center pl-2 smalltext text-foreground/70">
                  {currency.toUpperCase()}
                </span>
              }
            />
          ) : (
            <span className="smalltext text-foreground/70">Invoice</span>
          )}
          <FrequencyFields
            intervalCount={intervalCount}
            onIntervalCountChange={setIntervalCount}
            interval={interval}
            onIntervalChange={setInterval}
          />
        </div>
        {chargeType === "hourly" && (
          <HourlyRatesFields
            developers={developers}
            rates={rates}
            onRateChange={(userId, value) => setRateEdits((current) => ({ ...current, [userId]: value }))}
            currency={currency}
            isLoading={hourlyDetails.isLoading}
            error={hourlyDetails.error as Error | null}
          />
        )}
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={mutation.isPending || !canSave}
            onClick={() => mutation.mutate()}
            className="bg-primary text-primary-foreground hover:bg-primary/90 smalltext"
          >
            {mutation.isPending ? "Saving..." : "Save"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={cancelEditing}
            disabled={mutation.isPending}
            className="smalltext"
          >
            Cancel
          </Button>
        </div>
        {error && <p className="smalltext text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Same layout as Invoicing above: the summary on the left, an
          orange button on the right. */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="smalltext text-card">Invoice settings</p>
          <p className="smalltext text-foreground/70">
            {describeInvoiceSchedule(
              savedChargeType,
              invoiceAmount,
              invoiceInterval,
              invoiceIntervalCount,
              invoiceCurrency,
            )}
          </p>
        </div>
        <Button
          size="sm"
          onClick={startEditing}
          className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90 smalltext"
        >
          Change settings
        </Button>
      </div>
      {savedChargeType === "hourly" && (
        <HourlySummary
          customerId={customerId}
          isManual={billingMode === "manual"}
          currency={invoiceCurrency}
          interval={invoiceInterval}
          intervalCount={invoiceIntervalCount ?? 1}
        />
      )}
      {notice && <p className="smalltext text-amber-500">{notice}</p>}
    </div>
  );
}

function StripeIdPanel({
  stripeCustomerId,
  isAdmin,
}: {
  stripeCustomerId?: string | null;
  isAdmin: boolean;
}) {
  // Admins manage the Stripe Customer ID from the merged admin billing
  // controls panel instead (see StripeIdField below), which handles both the
  // missing-ID and existing-ID states — this component only needs to explain
  // the missing-ID state to non-admins, who have no way to act on it.
  if (isAdmin || stripeCustomerId) return null;

  return (
    <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground">
      <CardContent className="flex items-center gap-4 pt-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-secondary">
          <CreditCard className="h-6 w-6" />
        </div>
        <div>
          <p className="smalltext font-medium text-foreground">
            Custom Billing
          </p>
          <p className="smalltext text-foreground/70">
            Billing is handled out of system.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// Stripe customer IDs are always "cus_" followed by an alphanumeric string
// (Stripe has changed the exact length before, so this only checks the
// shape, not a fixed length) — catches pasting the wrong kind of Stripe ID
// (e.g. a subscription "sub_..." or price "price_...") or a stray typo
// before it's saved.
const STRIPE_CUSTOMER_ID_RE = /^cus_[A-Za-z0-9]+$/;

// Admin-only fields (Stripe Customer ID, invoicing mode, invoice amount &
// frequency) merged into one panel — all three only ever show for admins and
// only once a Stripe Customer ID is on file, so three stacked cards were
// really one settings group.
function StripeIdField({
  customerId,
  stripeCustomerId,
  onSaved,
}: {
  customerId?: string;
  stripeCustomerId?: string | null;
  onSaved?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  // Hidden like a password until the eye is clicked.
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (nextValue: string) => {
      if (!customerId)
        throw new Error("Missing customer record for this account");

      const trimmed = nextValue.trim();
      if (!STRIPE_CUSTOMER_ID_RE.test(trimmed)) {
        throw new Error("Enter a valid Stripe Customer ID (starts with cus_)");
      }

      // The edge function derives the caller's own customer_id from this
      // token and only trusts a different customer_id in the body when the
      // caller is an admin — the anon key in API_JSON_HEADERS isn't a real
      // session, so the admin's actual session token has to go here instead.
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customer`,
        {
          method: "PATCH",
          headers: {
            ...API_JSON_HEADERS,
            Authorization: `Bearer ${session?.access_token ?? ""}`,
          },
          body: JSON.stringify({
            customer_id: customerId,
            stripe_customer_id: trimmed,
          }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to save Stripe Customer ID");
      }

      return res.json();
    },
    onSuccess: () => {
      setEditing(false);
      setError(null);
      onSaved?.();
    },
    onError: (err: any) => {
      setError(err?.message ?? "Failed to save Stripe Customer ID");
    },
  });

  const startEditing = () => {
    // The current id, hidden until the eye is clicked.
    setValue(stripeCustomerId ?? "");
    setRevealed(false);
    setError(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setError(null);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <p className="smalltext text-foreground">Stripe Customer ID</p>
          {!stripeCustomerId && (
            <p className="smalltext text-foreground/70">
              This customer doesn&apos;t have a customer id yet.
            </p>
          )}
        </div>
        <div className="relative max-w-[28rem]">
          <Input
            autoFocus
            type={revealed ? "text" : "password"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="cus_..."
            className="pr-10 font-mono"
            // Not a password: keep password managers from offering to save it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
          />
          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            aria-label={revealed ? "Hide Stripe Customer ID" : "Show Stripe Customer ID"}
            aria-pressed={revealed}
            title={revealed ? "Hide" : "Show"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={mutation.isPending || !STRIPE_CUSTOMER_ID_RE.test(value.trim())}
            onClick={() => mutation.mutate(value)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 smalltext"
          >
            {mutation.isPending ? "Saving..." : "Save"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={cancelEditing}
            disabled={mutation.isPending}
            className="smalltext"
          >
            Cancel
          </Button>
        </div>
        {value.trim() && !STRIPE_CUSTOMER_ID_RE.test(value.trim()) && (
          <p className="smalltext text-destructive">
            Must start with cus_ followed by letters/numbers
          </p>
        )}
        {error && <p className="smalltext text-destructive">{error}</p>}
      </div>
    );
  }

  // Pencil icon next to the title, current value (or lack thereof)
  // underneath. (Invoice settings below uses an orange "Change settings"
  // button instead, like Invoicing's.)
  return (
    <div>
      <p className="smalltext text-card flex items-center gap-1.5">
        Stripe Customer ID
        <Button
          size="icon"
          variant="ghost"
          onClick={startEditing}
          className="h-6 w-6 flex-shrink-0 text-card/70 hover:text-card"
          aria-label={stripeCustomerId ? "Edit Stripe Customer ID" : "Add Stripe Customer ID"}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </p>
      {/* Shown censored; the edit form has the eye to reveal it. */}
      <p className="smalltext text-foreground/70">
        {stripeCustomerId ? (
          <span className="font-mono tracking-widest" aria-label="Stripe Customer ID on file (hidden)">
            ••••••••••••
          </span>
        ) : (
          "This customer doesn't have a customer id yet."
        )}
      </p>
    </div>
  );
}

function AdminBillingControls({
  customerId,
  stripeCustomerId,
  billingMode,
  chargeType,
  invoiceCurrency,
  invoiceAmount,
  invoiceInterval,
  invoiceIntervalCount,
  onStripeIdSaved,
  onBillingModeSaved,
  onInvoiceSettingsSaved,
}: {
  customerId?: string;
  stripeCustomerId?: string | null;
  billingMode?: "automatic" | "manual";
  chargeType: ChargeType;
  invoiceCurrency: string;
  invoiceAmount: number | null;
  invoiceInterval: Interval | null;
  invoiceIntervalCount: number | null;
  onStripeIdSaved?: () => void;
  onBillingModeSaved?: () => void;
  onInvoiceSettingsSaved?: () => void;
}) {
  // Invoicing mode and invoice amount/frequency only make sense once a
  // Stripe Customer ID actually exists — the ID field itself always shows,
  // handling both the missing- and existing-ID states on its own.
  const hasStripeId = !!stripeCustomerId;
  // billingMode is undefined while its own query is still loading/erroring
  // (see BillingSection) — BillingModeFields needs a real current mode to
  // compute what "switch to X" even means, so hold it back until known
  // rather than showing a toggle that might be wrong.

  return (
    <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground">
      <CardContent
        className={`flex flex-col pt-4 ${hasStripeId ? "divide-y divide-border" : ""}`}
      >
        <div className={hasStripeId ? "pb-4" : ""}>
          <StripeIdField
            customerId={customerId}
            stripeCustomerId={stripeCustomerId}
            onSaved={onStripeIdSaved}
          />
        </div>
        {hasStripeId && billingMode && (
          <>
            <div className="py-4">
              <BillingModeFields
                customerId={customerId}
                billingMode={billingMode}
                onSaved={onBillingModeSaved}
              />
            </div>
            {/* Shown in both modes: in Manual the settings are kept for
                when it's back on Automatic (and generating an hourly
                invoice waits for that). */}
            <div className="pt-4">
                <InvoiceSettingsFields
                  customerId={customerId}
                  billingMode={billingMode}
                  chargeType={chargeType}
                  invoiceCurrency={invoiceCurrency}
                  invoiceAmount={invoiceAmount}
                  invoiceInterval={invoiceInterval}
                  invoiceIntervalCount={invoiceIntervalCount}
                  onSaved={onInvoiceSettingsSaved}
                />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function BillingSection({
  billingData,
  isLoading,
  stripeCustomerId,
  customerId,
  billingMode,
  isBillingModeLoading = false,
  isBillingModeError = false,
  chargeType = "flat",
  invoiceCurrency = "usd",
  invoiceAmount = null,
  invoiceInterval = null,
  invoiceIntervalCount = null,
  isAdmin = false,
  onStripeIdSaved,
  onBillingModeSaved,
  onInvoiceSettingsSaved,
}: {
  billingData: any;
  isLoading: boolean;
  stripeCustomerId?: string | null;
  customerId?: string;
  // Undefined (rather than defaulting to "automatic") means the billing-mode
  // query hasn't resolved yet — see isBillingModeLoading/isBillingModeError.
  billingMode?: "automatic" | "manual";
  isBillingModeLoading?: boolean;
  isBillingModeError?: boolean;
  chargeType?: ChargeType;
  invoiceCurrency?: string;
  invoiceAmount?: number | null;
  invoiceInterval?: Interval | null;
  invoiceIntervalCount?: number | null;
  isAdmin?: boolean;
  onStripeIdSaved?: () => void;
  onBillingModeSaved?: () => void;
  onInvoiceSettingsSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const updatePaymentMethodMutation = useMutation({
    mutationFn: async (email: string) => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe/create-customer-portal`,
        {
          method: "POST",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({ email }),
        },
      );

      if (!res.ok) {
        throw new Error("Failed to create Stripe portal session");
      }

      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: (data) => {
      if (data.url) {
        window.open(data.url, "_blank");
      }
      queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });

  const handleUpdatePaymentMethod = () => {
    updatePaymentMethodMutation.mutate(`${user?.email}`);
  };

  /* ---------------- Balance calc ---------------- */

  const invoices = billingData?.invoices || [];

  const balance = calculateInvoicesBalance(invoices);

  /* ---------------- UI ---------------- */

  const isManual = billingMode === "manual";

  let billingContent: React.ReactNode = null;
  if (stripeCustomerId) {
    if (isBillingModeLoading || isBillingModeError) {
      // Don't guess: showing the Stripe panels (or the "manual" message)
      // before we actually know the mode risks firing Stripe requests for a
      // manually-invoiced client, or briefly claiming a client is manual
      // when they're not.
      billingContent = (
        <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground">
          <CardContent className="flex items-center gap-4 pt-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-secondary">
              <CreditCard className="h-6 w-6" />
            </div>
            <div>
              <p className="text-base font-medium text-foreground">
                {isBillingModeError ? "Couldn't check billing mode" : "Checking billing mode…"}
              </p>
              <p className="smalltext text-foreground/70">
                {isBillingModeError
                  ? "Try refreshing the page — billing details will show once we know how this client is invoiced."
                  : "Billing details will show once we confirm how this client is invoiced."}
              </p>
            </div>
          </CardContent>
        </Card>
      );
    } else if (isManual) {
      billingContent = (
        <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground">
          <CardContent className="flex items-center gap-4 pt-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-secondary">
              <CreditCard className="h-6 w-6" />
            </div>
            <div>
              <p className="text-base font-medium text-foreground">
                This client is invoiced manually
              </p>
              <p className="smalltext text-foreground/70">
                Billing details, invoices, and payment methods are handled
                outside the portal.
              </p>
            </div>
          </CardContent>
        </Card>
      );
    } else if (isLoading) {
      billingContent = <LoadingDataPanel />;
    } else {
      billingContent = (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <PendingBalancePanel balance={balance} />
            <NextPaymentPanel billingData={billingData} isLoading={isLoading} />{" "}
          </div>
          <InvoicesPanel invoices={invoices} />
          <PaymentMethodPanel
            paymentMethod={billingData?.paymentMethod}
            onUpdatePaymentMethod={handleUpdatePaymentMethod}
            canUpdate={!isAdmin}
          />
        </div>
      );
    }
  }

  return (
    <div className="space-y-6">
      <StripeIdPanel stripeCustomerId={stripeCustomerId} isAdmin={isAdmin} />

      {isAdmin && (
        <AdminBillingControls
          customerId={customerId}
          stripeCustomerId={stripeCustomerId}
          billingMode={billingMode}
          chargeType={chargeType}
          invoiceCurrency={invoiceCurrency}
          invoiceAmount={invoiceAmount}
          invoiceInterval={invoiceInterval}
          invoiceIntervalCount={invoiceIntervalCount}
          onStripeIdSaved={onStripeIdSaved}
          onBillingModeSaved={onBillingModeSaved}
          onInvoiceSettingsSaved={onInvoiceSettingsSaved}
        />
      )}

      {billingContent}
    </div>
  );
}
