"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { useParams } from "next/navigation";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IssueMetricsView } from "./issues-metrics";
import {
  CycleBarChart,
  CycleHistoryChart,
  CycleTable,
  UncompletedIssuesList,
} from "./cycle-metrics";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { Input } from "@/components/ui/input";
import { cn, safeDecodeURIComponent } from "@/lib/utils";
import { PagePanel } from "@/components/dashboard/page-panel";
import { PinButton } from "@/components/dashboard/pin-button";
import type { PinnablePanelId } from "@/lib/pinnable-panels";

type LineFilter = "all" | "scope" | "done";

interface Project {
  name: string;
}

const ALL_PROJECTS_VALUE = "__all_projects__";
const ALL_CYCLES_VALUE = "__all_cycles__";

type CycleRow = { number: number; starts_at?: string | null; ends_at?: string | null };

const isoDay = (ms: number) => new Date(ms).toISOString().split("T")[0] ?? "";

// From the earliest start to the latest end of these cycles; each side null
// when none of them has that date.
function cycleDateSpan(cycles: CycleRow[]): { from: string | null; to: string | null } {
  const starts = cycles.map((c) => c.starts_at).filter(Boolean).map((d) => new Date(d!).getTime());
  const ends = cycles.map((c) => c.ends_at).filter(Boolean).map((d) => new Date(d!).getTime());
  return {
    from: starts.length ? isoDay(Math.min(...starts)) : null,
    to: ends.length ? isoDay(Math.max(...ends)) : null,
  };
}

// The cycle overlaps the From–To range (either side empty: open).
function overlapsRange(c: CycleRow, dateFrom: string, dateTo: string): boolean {
  const start = c.starts_at ? new Date(c.starts_at) : null;
  const end = c.ends_at ? new Date(c.ends_at) : null;
  const from = dateFrom ? new Date(dateFrom) : null;
  const to = dateTo ? new Date(dateTo + "T23:59:59") : null;
  if (from && end && end < from) return false;
  if (to && start && start > to) return false;
  return true;
}

// The filters of both charts: project, cycle, From–To and Clear.
function MetricsFilters({
  edgeToEdge,
  projects,
  projectValue,
  onProjectChange,
  cycleNumbers,
  cycleValue,
  onCycleChange,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onClearDates,
}: Readonly<{
  edgeToEdge: boolean;
  projects: Project[];
  projectValue: string;
  onProjectChange: (value: string) => void;
  cycleNumbers: number[];
  cycleValue: string;
  onCycleChange: (value: string) => void;
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  onClearDates: () => void;
}>) {
  return (
    <Card
      role="group"
      aria-label="Metrics filters"
      className={cn(
        "bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl",
        !edgeToEdge && "-mx-4 sm:mx-0",
      )}
    >
      <CardContent className="flex flex-wrap items-center gap-3 p-4 sm:px-6">
        <Select value={projectValue} onValueChange={onProjectChange}>
          <SelectTrigger className="w-full sm:w-52 smalltext" aria-label="Filter by project">
            <SelectValue placeholder="Select project" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_PROJECTS_VALUE} className="smalltext">
              All Projects
            </SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.name} value={p.name} className="smalltext">
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {cycleNumbers.length > 0 && (
          <Select value={cycleValue} onValueChange={onCycleChange}>
            <SelectTrigger className="w-full sm:w-36 smalltext" aria-label="Filter by cycle">
              <SelectValue placeholder="Cycle" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_CYCLES_VALUE} className="smalltext">
                All Cycles
              </SelectItem>
              {[...cycleNumbers].reverse().map((number) => (
                <SelectItem key={number} value={String(number)} className="smalltext">
                  Cycle {number}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="metrics-date-from" className="smalltext text-muted-foreground w-8">
              From
            </label>
            <div className="min-w-[10.5rem]">
              <Input
                id="metrics-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => onDateFromChange(e.target.value)}
                className="bg-background"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="metrics-date-to" className="smalltext text-muted-foreground w-8">
              To
            </label>
            <div className="min-w-[10.5rem]">
              <Input
                id="metrics-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => onDateToChange(e.target.value)}
                className="bg-background"
              />
            </div>
          </div>
        </div>
        {(dateFrom || dateTo) && (
          <button
            onClick={onClearDates}
            className="smalltext text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            Clear
          </button>
        )}
      </CardContent>
    </Card>
  );
}

export function MetricsPanel({
  slug: slugProp,
  edgeToEdge = false,
  layoutPage = "monitor",
  pinPanelId,
}: {
  slug?: string;
  // Set when its container already reaches the screen edges on mobile (the
  // Dashboard's pinned panels): the filters get side padding and the charts
  // don't bleed out any further. Monitor's container has its own padding.
  edgeToEdge?: boolean;
  // Which page the charts' expand button saves its state for, so widening
  // one on Monitor doesn't widen it on the Dashboard.
  layoutPage?: string;
  // Monitor: the panel's own pin, level with its title instead of on a strip
  // above the panel.
  pinPanelId?: PinnablePanelId;
} = {}) {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;
  const slug =
    slugProp ?? customerSlug ?? urlSlug ?? profile?.linear_slug ?? "";

  const [selectedProjectName, setSelectedProjectName] = useState("");
  // Keyed by cycle *number*, not cycle_id — with "All Projects" selected,
  // every project has its own row for "Cycle 13", so number is the only key
  // that lets one dropdown entry represent all of them at once.
  const [selectedCycleNumber, setSelectedCycleNumber] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [lineFilter, setLineFilter] = useState<LineFilter>("all");
  // Tracks which control the user touched last, so "Issues by Status" knows
  // whether to stay scoped to the picked cycle or span every cycle the date
  // range covers — only a direct edit to the date inputs should trigger the
  // latter, not the date fields being auto-filled by picking a cycle.
  const [lastFilterTouched, setLastFilterTouched] = useState<"cycle" | "date" | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["metrics", slug],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issueMetrics/?slug=${encodeURIComponent(slug)}`,
        {
          headers: API_JSON_HEADERS,
        },
      );
      if (!res.ok) throw new Error("Failed to fetch metrics");
      return res.json();
    },
  });

  const header = (
    <div className={cn("flex items-start justify-between gap-3", edgeToEdge && "px-4 sm:px-0")}>
      <div className="min-w-0">
        <h2 className="body font-semibold flex items-center gap-2 text-foreground">
          <Gauge className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          Cycle &amp; Issue Metrics
        </h2>
        <p className="smalltext text-muted-foreground">Scope, completion and issue health over time</p>
      </div>
      {pinPanelId && <PinButton panelId={pinPanelId} inline />}
    </div>
  );

  // The title stays while it loads, or if it fails.
  const inset = edgeToEdge ? "px-4 sm:px-0" : "";
  if (isLoading) {
    return (
      <div className="space-y-4">
        {header}
        <p className={cn("smalltext text-muted-foreground", inset)}>Loading metrics…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-4">
        {header}
        <p className={cn("smalltext text-destructive", inset)}>Failed to load metrics</p>
      </div>
    );
  }

  const projectNames: string[] = Array.from(
    new Set(
      (data?.cycle_metrics ?? [])
        .map((m: { project_name?: string }) => m.project_name)
        .filter((name: string | undefined): name is string => Boolean(name)),
    ),
  );
  const projects: Project[] = projectNames.map((name) => ({ name }));

  // The Select needs a non-empty sentinel to represent "All Projects" (Radix
  // Select reserves value="" for its own placeholder state) — the actual
  // filtering below already treats an empty activeProjectName as "no
  // filter", so the sentinel just gets mapped back to "" before it's used.
  const selectedProjectValue = selectedProjectName || projects[0]?.name || "";
  const activeProjectName =
    selectedProjectValue === ALL_PROJECTS_VALUE ? "" : selectedProjectValue;

  // issue_metrics rows only carry project_id (no project_name), so derive
  // which project_ids belong to the selected project's name via cycle_metrics.
  const projectIdsForActiveName = new Set(
    (data?.cycle_metrics ?? [])
      .filter((m: { project_name?: string }) => m.project_name === activeProjectName)
      .map((m: { project_id: string }) => m.project_id),
  );

  const issueMetrics = (data?.issue_metrics ?? []).filter(
    (m: { project_id: string }) =>
      !activeProjectName || projectIdsForActiveName.has(m.project_id),
  );

  const allCycleMetrics = (data?.cycle_metrics ?? []).filter(
    (m: { project_id: string }) =>
      !activeProjectName || projectIdsForActiveName.has(m.project_id),
  );

  const cycles = [...allCycleMetrics].sort(
    (a: { number: number }, b: { number: number }) => a.number - b.number,
  );

  // De-duplicated for the dropdown — "All Projects" mode has one cycle_metrics
  // row per project per number, but should only offer "Cycle 13" once.
  const cycleNumbers = Array.from(new Set(cycles.map((c: any) => c.number))).sort(
    (a, b) => (a as number) - (b as number),
  ) as number[];

  // A previously-picked cycle number can stop existing after switching
  // projects (or "All Projects") — fall back to the latest cycle in the new
  // scope instead of pinning to a number that no longer has any data.
  const selectedCycleStillExists =
    selectedCycleNumber !== "" && cycleNumbers.includes(Number(selectedCycleNumber));
  const activeCycleNumber = selectedCycleStillExists
    ? selectedCycleNumber
    : String(cycles.at(-1)?.number ?? "");

  const filteredCycleMetrics = allCycleMetrics.filter((c: CycleRow) => overlapsRange(c, dateFrom, dateTo));

  // The user's last direct edit was the date range, not the cycle picker —
  // treat that as "show me everything in this range", spanning every cycle
  // it covers, rather than staying pinned to a single selected cycle.
  const spanAllCycles =
    lastFilterTouched === "date" && !!(dateFrom || dateTo);

  // Shared by the "Cycle" dropdown and clicking a bar directly on "Cycle
  // Scope vs Completed" — both apply the same cycle number as the filter,
  // which "Issues by Status" reads via activeCycleNumber. When multiple
  // projects are in scope (All Projects), the date range spans every
  // project's cycle with this number, and the merge in IssueMetricsView
  // combines their issue data together.
  function selectCycle(numberStr: string) {
    setLastFilterTouched("cycle");
    setSelectedCycleNumber(numberStr);
    const { from, to } = cycleDateSpan(cycles.filter((c: CycleRow) => String(c.number) === numberStr));
    if (from) setDateFrom(from);
    if (to) setDateTo(to);
  }

  // Spans the date range across every cycle the selected project has, rather
  // than one at a time — sets From/To to the earliest cycle's start and the
  // latest cycle's end, and clears any single-cycle selection so nothing
  // stays pinned.
  function showAllCycles() {
    const { from, to } = cycleDateSpan(cycles);
    if (!from || !to) return;

    setSelectedCycleNumber("");
    setDateFrom(from);
    setDateTo(to);
    setLastFilterTouched("date");
  }

  // Used by the "Cycle" dropdown's "All Cycles" entry.
  function handleCycleSelect(value: string) {
    if (value === ALL_CYCLES_VALUE) {
      showAllCycles();
    } else {
      selectCycle(value);
    }
  }

  return (
    <div className="space-y-4 mb-20">
      {header}
      {/* The filters of both charts below, in their own panel. Editing a
          date directly spans every cycle it covers (lastFilterTouched). */}
      <MetricsFilters
        edgeToEdge={edgeToEdge}
        projects={projects}
        projectValue={selectedProjectValue}
        onProjectChange={setSelectedProjectName}
        cycleNumbers={cycleNumbers}
        cycleValue={spanAllCycles ? ALL_CYCLES_VALUE : activeCycleNumber}
        onCycleChange={handleCycleSelect}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onDateFromChange={(value) => {
          setLastFilterTouched("date");
          setDateFrom(value);
        }}
        onDateToChange={(value) => {
          setLastFilterTouched("date");
          setDateTo(value);
        }}
        onClearDates={() => {
          setDateFrom("");
          setDateTo("");
          setLastFilterTouched(null);
        }}
      />

      {/* Side by side from lg up; each chart can be widened to the full
          width there (expand button, not pinnable on its own). */}
      <div className={cn("grid grid-cols-1 lg:grid-cols-2 gap-4", !edgeToEdge && "-mx-4 sm:mx-0")}>
        {/* Each chart's expand button sits inside its card's corner (lg up,
            where it does something), so there's no strip above the charts. */}
        <PagePanel
          page={layoutPage}
          panelId="metrics_cycle_chart"
          pinnable={false}
          expandFrom="lg"
          toolbar="inside"
          cornerClassName="top-6 right-6"
        >
          <CycleBarChart
            headerClassName="lg:pr-16"
            data={filteredCycleMetrics}
            activeCycleNumber={spanAllCycles ? undefined : activeCycleNumber}
            onCycleClick={selectCycle}
          />
        </PagePanel>
        <PagePanel
          page={layoutPage}
          panelId="metrics_issues_chart"
          pinnable={false}
          expandFrom="lg"
          toolbar="inside"
          cornerClassName="top-6 right-6"
        >
          <IssueMetricsView
            headerClassName="lg:pr-16"
            data={issueMetrics}
            cycleMetrics={filteredCycleMetrics}
            activeCycleNumber={activeCycleNumber}
            dateFrom={dateFrom}
            dateTo={dateTo}
            spanAllCycles={spanAllCycles}
          />
        </PagePanel>
      </div>

    </div>
  );
}
