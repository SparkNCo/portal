"use client";

// Admin → Insights: the admin dashboards, one tab each (Hours, Billing,
// Leads).
// The date range and customer filters sit above the tabs and are kept here,
// so they stay as they are when switching tabs. Each tab's data is cached by
// React Query, so switching back doesn't load it again.

import { useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clock, CreditCard, Users, X, type LucideIcon } from "lucide-react";
import { Header } from "@/components/headerDashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CARD, DateRangeFilter, PRESETS, useDateRange } from "@/components/admin/dashboard-parts";
import { HoursPanel } from "@/components/admin/insights/hours-panel";
import { BillingPanel } from "@/components/admin/insights/billing-panel";
import { FollowupsCard } from "@/components/admin/insights/followups-card";
import { LeadsPanel } from "@/components/admin/insights/leads-panel";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { cn } from "@/lib/utils";

type TabId = "hours" | "billing" | "leads";
const TABS: { id: TabId; label: string; Icon: LucideIcon }[] = [
  { id: "hours", label: "Hours", Icon: Clock },
  { id: "billing", label: "Billing", Icon: CreditCard },
  { id: "leads", label: "Leads", Icon: Users },
];

const RANGE_PRESETS = [
  PRESETS["30d"],
  PRESETS["90d"],
  PRESETS.month,
  PRESETS["last-month"],
  PRESETS["6m"],
  PRESETS["12m"],
  PRESETS.ytd,
];

const ALL = "__all__";

// Same list (and cache key) as the customers query elsewhere in the admin UI.
type CustomerSummary = { clientName: string | null; linear_slug: string | null };

// A customer's slug: what Log Hours saves as project_slug and what Billing
// links Stripe customers by.
const customerSlug = (c: CustomerSummary) => c.linear_slug ?? c.clientName ?? "";

const tabId = (id: TabId) => `insights-tab-${id}`;
const panelId = (id: TabId) => `insights-panel-${id}`;

export default function AdminInsightsPage() {
  const [tab, setTab] = useState<TabId>("hours");
  const range = useDateRange(RANGE_PRESETS, "90d");
  const [customer, setCustomer] = useState("");
  const [developerId, setDeveloperId] = useState("");
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`, {
        headers: API_JSON_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json() as Promise<CustomerSummary[]>;
    },
  });
  const customerOptions = customers
    .map((c) => ({ slug: customerSlug(c), name: c.clientName ?? c.linear_slug ?? "" }))
    .filter((c) => c.slug)
    .sort((a, b) => a.name.localeCompare(b.name));
  // A slug picked from a chart may not be in the list (e.g. hours logged on
  // a project slug no customer has anymore): still shown as picked.
  if (customer && !customerOptions.some((c) => c.slug === customer)) {
    customerOptions.unshift({ slug: customer, name: customer });
  }

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onTabKeyDown = (e: KeyboardEvent, index: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = TABS[(index + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  };

  const shared = { from: range.from, to: range.to, valid: range.valid, customer, onCustomerChange: setCustomer };

  return (
    <div className="min-h-screen">
      <Header title="Insights" subtitle="Where the team's time goes and where the money comes from" subtitleClassName="smalltext" />
      <div className="sm:px-6 py-6 space-y-4">
        <div
          role="tablist"
          aria-label="Insights"
          className="grid w-full grid-cols-3 gap-1 rounded-lg border border-surface-line bg-background p-1 sm:w-auto sm:inline-grid"
        >
          {TABS.map(({ id, label, Icon }, index) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={tabId(id)}
                aria-selected={selected}
                aria-controls={panelId(id)}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(id)}
                onKeyDown={(e) => onTabKeyDown(e, index)}
                className={cn(
                  "flex min-h-11 items-center justify-center gap-2 rounded-md border px-2 py-1.5 smalltext font-semibold transition-colors sm:min-h-9 sm:px-6",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  selected
                    ? "border-surface-line bg-surface-raised text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", selected && "text-primary")} aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Shared by the tabs. Leads has no customer filter: a lead has no
            portal client until it signs up. */}
        <Card className={CARD}>
          <CardContent className="pt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:flex-wrap">
            <DateRangeFilter range={range} />
            {tab !== "leads" && (
              <Select value={customer || ALL} onValueChange={(v) => setCustomer(v === ALL ? "" : v)}>
                <SelectTrigger className="w-full lg:w-56 smalltext" aria-label="Filter by customer">
                  <SelectValue placeholder="All customers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All customers</SelectItem>
                  {customerOptions.map((c) => (
                    <SelectItem key={c.slug} value={c.slug}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {tab !== "leads" && customer && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="smalltext h-8 text-muted-foreground hover:text-foreground"
                onClick={() => setCustomer("")}
              >
                <X className="h-3.5 w-3.5 mr-1" /> Clear customer
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Only the open tab is mounted, so Billing's Stripe calls run only
            when it's opened. */}
        <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className="space-y-4">
          {tab === "hours" && (
            <HoursPanel {...shared} developerId={developerId} onDeveloperChange={setDeveloperId} />
          )}
          {tab === "billing" && <BillingPanel {...shared} />}
          {tab === "leads" && (
            <>
              {/* Every email waiting, whatever the dates picked above. */}
              <FollowupsCard />
              <LeadsPanel from={range.from} to={range.to} valid={range.valid} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
