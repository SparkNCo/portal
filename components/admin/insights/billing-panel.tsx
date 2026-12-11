"use client";

// Admin → Insights → Billing: what came in through Stripe and from which
// clients, what's owed, and what the active subscriptions will bring in. The
// range and customer come from the Insights page (shared with Hours).
// Read-only; data from
// GET /stripe/admin-overview (supabase/functions/stripe/adminOverview.ts).
//
// Clients on manual invoicing are billed outside Stripe, so their income
// isn't here; they're listed so that's visible.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle,
  BarChart3,
  Banknote,
  Building2,
  ExternalLink,
  FileText,
  Receipt,
  Repeat,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadingDataPanel } from "@/components/loader";
import { projectColor } from "@/components/developer/hours-line-chart";
import {
  AXIS_TICK,
  CARD,
  CARD_TITLE,
  DARK_BUTTON,
  ROW_HOVER,
  ChartLegend,
  Empty,
  GRID_STROKE,
  Kpi,
  OTHER_COLOR,
  InvalidRangeMessage,
  ShareRow,
  TOOLTIP_PROPS,
} from "@/components/admin/dashboard-parts";
import { supabase } from "@/lib/supabase-client";
import { cn } from "@/lib/utils";
import {
  OTHER_CLIENTS,
  PROJECTION_MONTHS,
  billingKpis,
  currenciesOf,
  fetchAdminBilling,
  formatMoney,
  isRecurring,
  monthlyByClient,
  totalsByClient,
  type BillingCustomer,
  type BillingKpis,
  type BillingInvoice,
  type BillingPayment,
  type ClientTotal,
} from "@/lib/admin-billing";

const PAYMENTS_PAGE = 25;

const shortMonth = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

function clientDetail(c: ClientTotal, money: (cents: number) => string): string {
  const payments = `${c.payments} payment${c.payments === 1 ? "" : "s"}`;
  return c.mrr ? `${payments} · ${money(c.mrr)}/mo recurring` : payments;
}

function paymentType(p: BillingPayment): string {
  if (p.kind !== "invoice") return "One-time";
  return p.invoiceNumber ? `Invoice ${p.invoiceNumber}` : "Invoice";
}

// No due date: the invoice is charged automatically.
function dueLabel(dueDate: string | null, overdue: boolean): string {
  if (!dueDate) return "On charge";
  return overdue ? `${day(dueDate)} · overdue` : day(dueDate);
}

// A portal client's grouping key in the overview (adminOverview.ts →
// customerResolver): "client:" + its slug. Stripe customers not linked to a
// client ("stripe:…") can't be picked in the shared customer filter.
const CLIENT_PREFIX = "client:";

export function BillingPanel({
  from,
  to,
  valid,
  customer,
  onCustomerChange,
}: Readonly<{
  from: string;
  to: string;
  valid: boolean;
  // The customer's slug (linear_slug, else clientName).
  customer: string;
  onCustomerChange: (slug: string) => void;
}>) {
  const clientKey = customer ? `${CLIENT_PREFIX}${customer}` : "";

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-billing", from, to],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getSession();
      return fetchAdminBilling(from, to, auth.session?.access_token ?? "");
    },
    enabled: valid,
    // Every load is several Stripe API calls.
    staleTime: 5 * 60_000,
  });

  const payments = useMemo(() => data?.payments ?? [], [data]);
  const subscriptions = useMemo(() => data?.subscriptions ?? [], [data]);
  const openInvoices = useMemo(() => data?.openInvoices ?? [], [data]);
  const uncollectible = useMemo(() => data?.uncollectible ?? [], [data]);

  // The client filter, applied to every list.
  const { fPayments, fSubs, fOpen, fUncollectible } = useMemo(() => {
    const byClient = <T extends { customer: BillingCustomer }>(list: T[]) =>
      clientKey ? list.filter((x) => x.customer.key === clientKey) : list;
    return {
      fPayments: byClient(payments),
      fSubs: byClient(subscriptions),
      fOpen: byClient(openInvoices),
      fUncollectible: byClient(uncollectible),
    };
  }, [payments, subscriptions, openInvoices, uncollectible, clientKey]);

  const allClients = useMemo(
    () => totalsByClient(payments, subscriptions, openInvoices),
    [payments, subscriptions, openInvoices],
  );
  // Colors follow each client's rank over the whole range, so they stay put
  // while the filter changes.
  const colorByKey = useMemo(() => {
    const map = new Map<string, string>();
    allClients.forEach((c, i) => map.set(c.key, projectColor(i)));
    return map;
  }, [allClients]);
  const colorOf = (key: string) => (key === OTHER_CLIENTS ? OTHER_COLOR : colorByKey.get(key) ?? OTHER_COLOR);

  const currencies = useMemo(
    () => (data ? currenciesOf(data) : []),
    [data],
  );
  const currency = currencies[0] ?? "usd";
  const money = (cents: number) => formatMoney(cents, currency);

  const kpis = useMemo(() => billingKpis(fPayments, fSubs, fOpen), [fPayments, fSubs, fOpen]);
  const clients = useMemo(() => totalsByClient(fPayments, fSubs, fOpen), [fPayments, fSubs, fOpen]);
  const monthly = useMemo(() => monthlyByClient(fPayments, from, to), [fPayments, from, to]);
  const recurringCount = fSubs.filter(isRecurring).length;
  const unlinked = allClients.filter((c) => !c.linked);

  const toggleClient = (key: string) => {
    if (key === OTHER_CLIENTS || !key.startsWith(CLIENT_PREFIX)) return;
    onCustomerChange(key === clientKey ? "" : key.slice(CLIENT_PREFIX.length));
  };

  let body: React.ReactNode;
  if (!valid) body = <InvalidRangeMessage />;
  else if (isLoading) body = <LoadingDataPanel />;
  else if (error) body = <p className="smalltext text-destructive px-4 sm:px-0">{(error as Error).message}</p>;
  else
    body = (
      <>
        {currencies.length > 1 && (
          <Notice>
            Stripe has amounts in more than one currency ({currencies.map((c) => c.toUpperCase()).join(", ")}). Totals
            add them up as if they were {currency.toUpperCase()}.
          </Notice>
        )}

        <KpiRow kpis={kpis} recurringCount={recurringCount} openCount={fOpen.length} money={money} />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Collected per month, stacked by client */}
          <Card className={cn(CARD, "lg:col-span-2")}>
            <CardHeader>
              <CardTitle className={CARD_TITLE}>
                <BarChart3 className="h-4 w-4 text-primary" />
                Collected per month
              </CardTitle>
            </CardHeader>
            <CardContent>
              {fPayments.length === 0 ? (
                <Empty>No payments in this range</Empty>
              ) : (
                <>
                  <div className="h-80 [&_*:focus]:outline-none [&_*:focus-visible]:outline-none">
                    <ResponsiveContainer width="100%" height={320}>
                      <BarChart data={monthly.rows}>
                        <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                        <XAxis dataKey="month" tickFormatter={shortMonth} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                        <YAxis
                          tick={AXIS_TICK}
                          axisLine={false}
                          tickLine={false}
                          width={60}
                          tickFormatter={(v) => formatMoney(Number(v), currency)}
                        />
                        <Tooltip
                          {...TOOLTIP_PROPS}
                          labelFormatter={(m) => shortMonth(String(m))}
                          formatter={(value, name) => [money(Number(value)), name]}
                          itemSorter={(item) => -Number(item.value)}
                        />
                        {monthly.series.map((s, i) => (
                          <Bar
                            key={s.key}
                            dataKey={s.key}
                            name={s.name}
                            stackId="income"
                            fill={colorOf(s.key)}
                            radius={i === monthly.series.length - 1 ? [3, 3, 0, 0] : undefined}
                            cursor={s.key.startsWith(CLIENT_PREFIX) ? "pointer" : undefined}
                            onClick={() => toggleClient(s.key)}
                          />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <ChartLegend items={monthly.series.map((s) => ({ ...s, color: colorOf(s.key) }))} />
                </>
              )}
            </CardContent>
          </Card>

          {/* Share per client */}
          <Card className={CARD}>
            <CardHeader>
              <CardTitle className={CARD_TITLE}>
                <Building2 className="h-4 w-4 text-primary" />
                By client
              </CardTitle>
            </CardHeader>
            <CardContent>
              {clients.filter((c) => c.gross > 0).length === 0 ? (
                <Empty>No payments in this range</Empty>
              ) : (
                <ul className="space-y-3">
                  {clients
                    .filter((c) => c.gross > 0)
                    .map((c) => (
                      <li key={c.key}>
                        <ShareRow
                          color={colorOf(c.key)}
                          name={<ClientName name={c.name} linked={c.linked} />}
                          value={money(c.gross)}
                          share={c.share}
                          detail={clientDetail(c, money)}
                          active={clientKey === c.key}
                          onClick={c.linked ? () => toggleClient(c.key) : undefined}
                        />
                      </li>
                    ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <ClientsCard
          clients={clients}
          unlinked={unlinked}
          manualClients={data?.manualClients ?? []}
          money={money}
          colorOf={colorOf}
        />

        {/* Open and uncollectible invoices */}
        <Card className={CARD}>
          <CardHeader>
            <CardTitle className={CARD_TITLE}>
              <FileText className="h-4 w-4 text-primary" />
              Open invoices
              <span className="smalltext font-normal text-muted-foreground">({fOpen.length})</span>
            </CardTitle>
            <p className="smalltext text-muted-foreground">Every invoice not paid yet, whatever the range.</p>
          </CardHeader>
          <CardContent>
            {fOpen.length === 0 ? (
              <Empty>No open invoices</Empty>
            ) : (
              <InvoiceTable invoices={fOpen} money={money} colorOf={colorOf} showDue />
            )}
            {fUncollectible.length > 0 && (
              <div className="mt-6">
                <p className="smalltext font-semibold text-foreground mb-2">
                  Marked uncollectible in the range ({money(fUncollectible.reduce((s, i) => s + i.amountDue, 0))})
                </p>
                <InvoiceTable invoices={fUncollectible} money={money} colorOf={colorOf} />
              </div>
            )}
          </CardContent>
        </Card>

        {/* Remounted on a new range or customer, back to the first page. */}
        <PaymentsCard key={`${from}|${to}|${clientKey}`} payments={fPayments} money={money} colorOf={colorOf} />
      </>
    );

  return <>{body}</>;
}

function ClientName({ name, linked }: Readonly<{ name: string; linked: boolean }>) {
  return (
    <span className="truncate">
      {name}
      {!linked && (
        <span className="ml-1.5 text-xs text-amber-400" title="This Stripe customer isn't linked to a portal client">
          not linked
        </span>
      )}
    </span>
  );
}

function Notice({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p className="smalltext flex items-start gap-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-amber-200 mx-4 sm:mx-0">
      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
      <span>{children}</span>
    </p>
  );
}

function ExternalIcon({ href, label }: Readonly<{ href: string; label: string }>) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex text-muted-foreground hover:text-foreground"
      aria-label={label}
      title={label}
    >
      <ExternalLink className="h-3.5 w-3.5" />
    </a>
  );
}

function InvoiceTable({
  invoices,
  money,
  colorOf,
  showDue,
}: Readonly<{
  invoices: BillingInvoice[];
  money: (cents: number) => string;
  colorOf: (key: string) => string;
  showDue?: boolean;
}>) {
  const now = Date.now();
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Created</TableHead>
            {showDue && <TableHead>Due</TableHead>}
            <TableHead className="text-right">Amount</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {invoices.map((inv) => {
            const overdue = !!showDue && !!inv.dueDate && Date.parse(inv.dueDate) < now;
            return (
              <TableRow key={inv.id} className={cn("smalltext", ROW_HOVER)}>
                <TableCell className="whitespace-nowrap">{inv.number ?? inv.id}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: colorOf(inv.customer.key) }} />
                    <ClientName name={inv.customer.name} linked={inv.customer.linked} />
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{day(inv.created)}</TableCell>
                {showDue && (
                  <TableCell className={cn("whitespace-nowrap", overdue ? "text-amber-400" : "text-muted-foreground")}>
                    {dueLabel(inv.dueDate, overdue)}
                  </TableCell>
                )}
                <TableCell className="text-right tabular-nums">{money(inv.amountDue)}</TableCell>
                <TableCell>{inv.hostedUrl && <ExternalIcon href={inv.hostedUrl} label="Open invoice" />}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function ClientsCard({
  clients,
  unlinked,
  manualClients,
  money,
  colorOf,
}: Readonly<{
  clients: ClientTotal[];
  unlinked: ClientTotal[];
  manualClients: { name: string }[];
  money: (cents: number) => string;
  colorOf: (key: string) => string;
}>) {
  return (
    <Card className={CARD}>
      <CardHeader>
        <CardTitle className={CARD_TITLE}>
          <Building2 className="h-4 w-4 text-primary" />
          Clients
        </CardTitle>
      </CardHeader>
      <CardContent>
        {clients.length === 0 ? (
          <Empty />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead className="text-right">Collected</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Payments</TableHead>
                  <TableHead className="text-right">Monthly recurring</TableHead>
                  <TableHead className="text-right">Projected ({PROJECTION_MONTHS} mo)</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {clients.map((c) => (
                  <TableRow key={c.key} className={cn("smalltext", ROW_HOVER)}>
                    <TableCell className="whitespace-nowrap">
                      <span className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: colorOf(c.key) }} />
                        <ClientName name={c.name} linked={c.linked} />
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(c.gross)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{money(c.net)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{c.payments}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.mrr ? money(c.mrr) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.mrr ? money(c.mrr * PROJECTION_MONTHS) : "—"}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums", c.outstanding && "text-amber-400")}>
                      {c.outstanding ? money(c.outstanding) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {(unlinked.length > 0 || manualClients.length > 0) && (
          <div className="mt-4 space-y-1.5 text-xs text-muted-foreground">
            {unlinked.length > 0 && (
              <p>
                <span className="text-amber-400">Not linked:</span> Stripe customers no portal client has as its
                Stripe customer: {unlinked.map((c) => c.name).join(", ")}.
              </p>
            )}
            {manualClients.length > 0 && (
              <p>
                <span className="text-foreground">Manual invoicing:</span> billed outside Stripe, so not counted
                here: {manualClients.map((c) => c.name).join(", ")}.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PaymentsCard({
  payments,
  money,
  colorOf,
}: Readonly<{ payments: BillingPayment[]; money: (cents: number) => string; colorOf: (key: string) => string }>) {
  const [paymentsShown, setPaymentsShown] = useState(PAYMENTS_PAGE);
  return (
    <Card className={CARD}>
      <CardHeader>
        <CardTitle className={CARD_TITLE}>
          <Receipt className="h-4 w-4 text-primary" />
          Payments
          <span className="smalltext font-normal text-muted-foreground">({payments.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {payments.length === 0 ? (
          <Empty>No payments in this range</Empty>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Fee</TableHead>
                    <TableHead className="text-right">Refunded</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.slice(0, paymentsShown).map((p) => (
                    <TableRow key={p.id} className={cn("smalltext", ROW_HOVER)}>
                      <TableCell className="whitespace-nowrap">{day(p.created)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="flex items-center gap-1.5">
                          <span
                            className="inline-block h-2 w-2 rounded-sm"
                            style={{ backgroundColor: colorOf(p.customer.key) }}
                          />
                          <ClientName name={p.customer.name} linked={p.customer.linked} />
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {paymentType(p)}
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-xs truncate" title={p.description ?? ""}>
                        {p.description || "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{money(p.fee)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {p.refunded ? money(p.refunded) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.net)}</TableCell>
                      <TableCell>
                        {p.receiptUrl && <ExternalIcon href={p.receiptUrl} label="Open receipt" />}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {payments.length > paymentsShown && (
              <div className="flex justify-center mt-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn("smalltext", DARK_BUTTON)}
                  onClick={() => setPaymentsShown((n) => n + PAYMENTS_PAGE)}
                >
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function KpiRow({
  kpis,
  recurringCount,
  openCount,
  money,
}: Readonly<{ kpis: BillingKpis; recurringCount: number; openCount: number; money: (cents: number) => string }>) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
      <Kpi icon={Banknote} label="Collected" value={money(kpis.gross)} hint={`${kpis.payments} payments in the range`} />
      <Kpi
        icon={Wallet}
        label="Net"
        value={money(kpis.net)}
        hint={`Fees ${money(kpis.fees)} · Refunds ${money(kpis.refunded)}`}
      />
      <Kpi
        icon={Repeat}
        label="Monthly recurring"
        value={money(kpis.mrr)}
        hint={`${recurringCount} active subscription${recurringCount === 1 ? "" : "s"}`}
      />
      <Kpi
        icon={TrendingUp}
        label={`Projected, next ${PROJECTION_MONTHS} months`}
        value={money(kpis.projected)}
        hint="From active subscriptions"
      />
      <Kpi
        icon={FileText}
        label="Outstanding"
        value={money(kpis.outstanding)}
        hint={kpis.overdue ? `${money(kpis.overdue)} overdue` : `${openCount} open invoices`}
        tone={kpis.overdue ? "text-amber-400" : undefined}
      />
    </div>
  );
}
