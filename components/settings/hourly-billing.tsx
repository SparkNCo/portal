"use client";

// SPA-754: hourly billing in the admin's Billing controls — each developer's
// rate (while editing the invoice settings), the summary with a "Generate
// invoice" button, and the modal that asks for the hours worked.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DialogFooterActions } from "@/components/shared/dialog-footer-actions";
import { supabase } from "@/lib/supabase-client";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import {
  formatDay,
  formatMoney,
  periodEnd,
  type Interval,
} from "@/lib/hourly-billing";

const STRIPE_EDIT_URL = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/stripe-edit`;

/**
 * stripe-edit's billing settings are admin only: they need the admin's own
 * session token, not the anon key API_JSON_HEADERS carries.
 */
export async function adminJsonHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return { ...API_JSON_HEADERS, Authorization: `Bearer ${session?.access_token ?? ""}` };
}

export type HourlyDeveloper = {
  user_id: string;
  name: string;
  email: string | null;
  allocation: number | null;
  rate: number | null;
};

type HourlyDetails = {
  developers: HourlyDeveloper[];
  last_invoice: {
    period_start: string;
    period_end: string;
    currency: string;
    total: number;
    hosted_invoice_url: string | null;
  } | null;
  next_period: { start: string; end: string } | null;
  suggested_start: string;
};

export function hourlyDetailsKey(customerId?: string) {
  return ["hourly-billing", customerId];
}

export function useHourlyDetails(customerId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: hourlyDetailsKey(customerId),
    enabled: !!customerId && enabled,
    queryFn: async () => {
      const res = await fetch(`${STRIPE_EDIT_URL}?customer_id=${customerId}&view=hourly`, {
        headers: await adminJsonHeaders(),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to load the developers' rates");
      }
      return res.json() as Promise<HourlyDetails>;
    },
  });
}

/** One rate input per developer assigned to the initiative, pre-filled. */
export function HourlyRatesFields({
  developers,
  rates,
  onRateChange,
  currency,
  isLoading,
  error,
}: {
  developers: HourlyDeveloper[];
  rates: Record<string, string>;
  onRateChange: (userId: string, value: string) => void;
  currency: string;
  isLoading: boolean;
  error: Error | null;
}) {
  if (isLoading) {
    return (
      <p className="smalltext text-foreground/70 flex items-center gap-2">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading developers…
      </p>
    );
  }
  if (error) return <p className="smalltext text-destructive">{error.message}</p>;
  if (developers.length === 0) {
    return (
      <p className="smalltext text-foreground/70">
        No developers are assigned to this initiative yet — assign them from the Admin Panel first.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="smalltext text-foreground">Hourly rate per developer ({currency.toUpperCase()})</p>
      {developers.map((developer) => (
        <div key={developer.user_id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="smalltext text-foreground truncate">{developer.name}</p>
            {developer.email && (
              <p className="smalltext text-foreground/60 truncate">{developer.email}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Input
              type="number"
              min={0}
              step={0.01}
              inputMode="decimal"
              aria-label={`${developer.name}'s hourly rate`}
              placeholder="0.00"
              value={rates[developer.user_id] ?? ""}
              onChange={(e) => onRateChange(developer.user_id, e.target.value)}
              className="h-9 w-28 smalltext [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="smalltext text-foreground/70">/h</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The hourly summary: each developer's rate, the last invoice, and Generate invoice. */
export function HourlySummary({
  customerId,
  isManual,
  currency,
  interval,
  intervalCount,
}: {
  customerId?: string;
  /** Invoicing is Manual: invoices are made outside the portal. */
  isManual: boolean;
  currency: string;
  interval: Interval | null;
  intervalCount: number;
}) {
  const [generating, setGenerating] = useState(false);
  const { data, isLoading, error } = useHourlyDetails(customerId, true);

  if (isLoading) {
    return (
      <p className="smalltext text-foreground/70 flex items-center gap-2">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading rates…
      </p>
    );
  }
  if (error) return <p className="smalltext text-destructive">{(error as Error).message}</p>;

  const developers = data?.developers ?? [];
  const rated = developers.filter((d) => d.rate != null);
  const last = data?.last_invoice ?? null;
  let blocker: string | null = null;
  if (isManual) blocker = "Invoicing is Manual — switch it to Automatic to generate invoices from the portal.";
  else if (!interval) blocker = "Set the invoice frequency to generate invoices.";
  else if (rated.length === 0) blocker = "Set at least one developer's hourly rate to generate invoices.";

  return (
    <div className="flex flex-col gap-3">
      {developers.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {developers.map((developer) => (
            <li key={developer.user_id} className="flex items-center justify-between gap-3 smalltext">
              <span className="text-foreground truncate">{developer.name}</span>
              <span className="shrink-0 text-foreground/70 tabular-nums">
                {developer.rate == null ? "No rate" : `${formatMoney(developer.rate, currency)}/h`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="smalltext text-foreground/70">No developers are assigned to this initiative yet.</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="smalltext text-foreground/70">
          {last ? (
            <>
              Last invoice: {formatDay(last.period_start)} – {formatDay(last.period_end)},{" "}
              {formatMoney(last.total, last.currency)}
              {last.hosted_invoice_url && (
                <a
                  href={last.hosted_invoice_url}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-1.5 inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  View <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </>
          ) : (
            "No hourly invoices yet."
          )}
        </p>
        <Button
          size="sm"
          disabled={!!blocker}
          onClick={() => setGenerating(true)}
          className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 smalltext"
        >
          <FileText className="h-3.5 w-3.5" />
          Generate invoice
        </Button>
      </div>
      {blocker && <p className="smalltext text-amber-500">{blocker}</p>}

      {generating && data && interval && (
        <GenerateInvoiceModal
          customerId={customerId}
          details={data}
          currency={currency}
          interval={interval}
          intervalCount={intervalCount}
          onClose={() => setGenerating(false)}
        />
      )}
    </div>
  );
}

// Asks for each rated developer's hours, shows hours × rate as it's typed, and
// generates the invoice: the server re-reads the rates and works out the
// period itself — what's shown here is only a preview of it.
function GenerateInvoiceModal({
  customerId,
  details,
  currency,
  interval,
  intervalCount,
  onClose,
}: {
  customerId?: string;
  details: HourlyDetails;
  currency: string;
  interval: Interval;
  intervalCount: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const developers = details.developers.filter((d) => d.rate != null);
  const unrated = details.developers.filter((d) => d.rate == null);
  const isFirst = !details.next_period;
  const [hours, setHours] = useState<Record<string, string>>({});
  const [firstStart, setFirstStart] = useState(details.suggested_start);
  const [error, setError] = useState<string | null>(null);

  const period = details.next_period ?? (firstStart
    ? { start: firstStart, end: periodEnd(firstStart, interval, intervalCount) }
    : null);

  const lines = developers.map((developer) => {
    const worked = Number(hours[developer.user_id] || 0);
    const valid = Number.isFinite(worked) && worked >= 0;
    return {
      developer,
      worked: valid ? worked : 0,
      valid,
      amount: valid ? Math.round(worked * (developer.rate ?? 0) * 100) / 100 : 0,
    };
  });
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const allValid = lines.every((line) => line.valid);

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`${STRIPE_EDIT_URL}?action=generate-invoice`, {
        method: "POST",
        headers: await adminJsonHeaders(),
        body: JSON.stringify({
          customer_id: customerId,
          ...(isFirst ? { period_start: firstStart } : {}),
          hours: lines.map((line) => ({ user_id: line.developer.user_id, hours: line.worked })),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? "Failed to generate the invoice");
      return body as { hosted_invoice_url: string | null; total: number; currency: string };
    },
    onSuccess: (data) => {
      toast.success(`Invoice for ${formatMoney(data.total, data.currency)} sent to the client`, {
        action: data.hosted_invoice_url
          ? { label: "View", onClick: () => window.open(data.hosted_invoice_url!, "_blank") }
          : undefined,
      });
      queryClient.invalidateQueries({ queryKey: hourlyDetailsKey(customerId) });
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      onClose();
    },
    onError: (err: Error) => setError(err.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent className="w-[95vw] sm:w-full sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-primary">
            <FileText className="h-4 w-4" />
            Generate invoice
          </DialogTitle>
          <DialogDescription className="smalltext">
            Hours worked × each developer&apos;s rate. The invoice is sent to the client by Stripe.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <p className="smalltext text-foreground">Period</p>
            {isFirst && (
              <div className="flex items-center gap-2">
                <label htmlFor="hourly-first-start" className="smalltext text-foreground/70">
                  Starts on
                </label>
                <Input
                  id="hourly-first-start"
                  type="date"
                  value={firstStart}
                  onChange={(e) => setFirstStart(e.target.value)}
                  className="h-9 w-44 smalltext"
                />
              </div>
            )}
            <p className="smalltext text-foreground/70">
              {period
                ? `${formatDay(period.start)} – ${formatDay(period.end)}`
                : "Pick the day the first period starts."}
              {isFirst && " (first invoice; the next ones follow on from it)"}
            </p>
          </div>

          <div className="space-y-2">
            <p className="smalltext text-foreground">Hours worked</p>
            {lines.map(({ developer, amount, valid }) => (
              <div key={developer.user_id} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="smalltext text-foreground truncate">{developer.name}</p>
                  <p className="smalltext text-foreground/60">
                    {formatMoney(developer.rate ?? 0, currency)}/h
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    step={0.25}
                    inputMode="decimal"
                    aria-label={`Hours ${developer.name} worked`}
                    aria-invalid={!valid || undefined}
                    placeholder="0"
                    value={hours[developer.user_id] ?? ""}
                    onChange={(e) =>
                      setHours((current) => ({ ...current, [developer.user_id]: e.target.value }))
                    }
                    className="h-9 w-20 smalltext [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="w-24 text-right smalltext text-foreground tabular-nums">
                    {formatMoney(amount, currency)}
                  </span>
                </div>
              </div>
            ))}
            {unrated.length > 0 && (
              <p className="smalltext text-foreground/60">
                Not on this invoice (no rate yet): {unrated.map((d) => d.name).join(", ")}
              </p>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border pt-3">
            <p className="smalltext font-medium text-foreground">Total</p>
            <p className="body font-semibold text-foreground tabular-nums">{formatMoney(total, currency)}</p>
          </div>

          {error && <p className="smalltext text-destructive">{error}</p>}

          <DialogFooterActions
            onCancel={onClose}
            onSubmit={() => {
              setError(null);
              mutation.mutate();
            }}
            submitDisabled={total <= 0 || !allValid || !period}
            pending={mutation.isPending}
            submitLabel="Generate and send"
            buttonClassName="smalltext"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
