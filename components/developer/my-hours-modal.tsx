"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, CalendarRange, History, Pencil, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ExpandableDialogChrome } from "@/components/shared/expandable-dialog-chrome";
import {
  entryTickets,
  fetchHours,
  savedTicketLabel,
  type HoursLogEntry,
  type LoggedTicket,
} from "@/lib/hours-api";
import { fetchIssueById } from "@/lib/issues-api";
import { cn, getIssueCode } from "@/lib/utils";
import { LogHoursModal } from "@/components/developer/log-hours-modal";
import {
  DayDetails,
  HoursLineChart,
  LINE_COLOR,
  buildDayPoint,
  buildRangeDays,
  daysBetweenInclusive,
  formatDate,
  projectColor,
  type DayPoint,
} from "@/components/developer/hours-line-chart";

type Project = { clientName: string; slug: string; allocation?: number | null };

const ALL_PROJECTS = "__all__";
const DAYS_SHOWN = 30;
// Upper bound on a custom date range (below) — without this, picking two
// dates years apart would zero-fill a day-point for every single day in
// between, which is both a needless amount of work and an unreadable chart.
const MAX_RANGE_DAYS = 366;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Default range shown on open — last 7 days through today, rather than
// starting with no range picked (which used to fall back to a plain
// unfiltered 30-day view with no explicit dates shown anywhere).
function sevenDaysAgoIso(): string {
  const d = new Date();
  d.setDate(d.getDate() - 6);
  return d.toISOString().slice(0, 10);
}

// "A single ratio against a limit" — a meter, not a line/bar chart: the fill
// carries how much of the week's allocation has been used, the track is a
// lighter step of the same hue so the whole bar still reads at a glance.
function AllocationMeter({
  hours,
  allocation,
  days,
  projectLabel,
}: {
  readonly hours: number;
  readonly allocation: number;
  readonly days: number;
  // Either "N projects" (All Projects filter) or the single selected
  // project's name — so the prorated number is traceable to what it's
  // actually summing.
  readonly projectLabel: string;
}) {
  if (allocation <= 0) return null;
  const pct = Math.min(100, Math.round((hours / allocation) * 100));
  const over = hours > allocation;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between smalltext">
        <span className="font-medium text-foreground">{hours}h logged</span>
        <span className="text-muted-foreground">
          of {Math.round(allocation * 100) / 100}h allocated ({pct}%)
        </span>
      </div>
      {/* Allocation is a weekly figure prorated to the picked range (days/7),
          which rarely lands on a whole number — spelled out here so it
          doesn't read as a bug when the range isn't a multiple of 7 days. */}
      <p className="smalltext text-muted-foreground/70">
        Weekly allocation for {projectLabel}, prorated for {days} day{days === 1 ? "" : "s"}
      </p>
      <div className="h-2.5 w-full rounded-full bg-primary/15 overflow-hidden">
        <div
          className={cn("h-full rounded-full transition-all", over ? "bg-success" : "bg-primary")}
          style={{ width: `${pct}%` }}
        />
      </div>
      {over && (
        <p className="smalltext text-success">
          {Math.round((hours - allocation) * 10) / 10}h over allocation
        </p>
      )}
    </div>
  );
}

// While the hours (and, for an admin, the developer's projects) load: the
// shape of what's coming — the project and date filters, then the chart's
// card with a spinner — at the same size, so nothing jumps when it arrives.
// (The app's LoadingDataPanel is a full-page loader, too tall for a modal.)
function HoursLoading() {
  const bar = "rounded-md bg-muted/40";
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="space-y-2 animate-pulse" aria-hidden="true">
        <div className={`${bar} h-9 w-full`} />
        <div className="flex gap-1.5">
          <div className={`${bar} h-9 flex-1`} />
          <div className={`${bar} h-9 flex-1`} />
        </div>
      </div>
      <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted/20">
        <div
          className="h-8 w-8 rounded-full border-2 border-muted border-t-primary animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="smalltext text-muted-foreground">Loading logged hours…</p>
      </div>
    </div>
  );
}

export function MyHoursModal({
  projects,
  issues,
  developerId,
  developerEmail,
  onClose,
  readOnly = false,
  title = "My Logged Hours",
  loading = false,
}: {
  readonly projects: Project[];
  readonly issues: any[];
  readonly developerId: string;
  readonly developerEmail: string;
  readonly onClose: () => void;
  // Someone else looking at this developer's hours (an admin, from Users):
  // everything shows, but entries can't be edited or deleted.
  readonly readOnly?: boolean;
  readonly title?: string;
  // The caller is still loading what the view needs besides the hours (an
  // admin's view: the developer's projects and allocations).
  readonly loading?: boolean;
}) {
  const queryClient = useQueryClient();
  const [isExpanded, setIsExpanded] = useState(false);
  const [editingEntry, setEditingEntry] = useState<HoursLogEntry | null>(null);
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [dateFrom, setDateFrom] = useState(sevenDaysAgoIso);
  const [dateTo, setDateTo] = useState(todayIso);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const { data: entries, isLoading } = useQuery({
    queryKey: ["hours-logged", developerId],
    queryFn: () => fetchHours(developerId),
    enabled: !!developerId,
  });

  // The tickets the caller already has (its projects' lists)…
  const listedIssueById = useMemo(
    () => new Map<string, any>(issues.map((i: any) => [i.id, i])),
    [issues],
  );

  // …and, one by one, the logged tickets those lists don't include: a
  // project's list returns at most 100 tickets, so older (often Done) ones
  // with hours on them are missing, and showed as raw ids. Only for entries
  // saved before code and title were kept with them: newer ones have both
  // saved and need no lookup at all.
  const missingIssueIds = useMemo(
    () =>
      [
        ...new Set(
          (entries ?? []).flatMap((e) =>
            entryTickets(e)
              .filter((t) => !savedTicketLabel(t))
              .map((t) => t.id),
          ),
        ),
      ].filter((id) => !listedIssueById.has(id)),
    [entries, listedIssueById],
  );
  const lookups = useQueries({
    queries: missingIssueIds.map((id) => ({
      queryKey: ["issue-by-id", id],
      queryFn: () => fetchIssueById(id),
      staleTime: Infinity,
      retry: false,
    })),
  });
  // Changes only when a lookup finishes, so the chart's points aren't rebuilt
  // on every render.
  const lookupsKey = lookups.map((q) => `${q.status}:${q.dataUpdatedAt}`).join("|");

  const issueById = useMemo(() => {
    const byId = new Map(listedIssueById);
    missingIssueIds.forEach((id, i) => {
      const found = lookups[i]?.data;
      if (found) byId.set(id, found);
    });
    return byId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedIssueById, missingIssueIds, lookupsKey]);

  const failedIssueIds = useMemo(
    () => new Set(missingIssueIds.filter((_, i) => lookups[i]?.status === "error")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [missingIssueIds, lookupsKey],
  );

  // "SPA-123 — Export to PDF" (code and name), in the tooltip and the day's
  // details. While a ticket is still being looked up, or once it can't be
  // found (deleted for good), says so rather than showing its id.
  function resolveTicketCode(id: string): string {
    const issue = issueById.get(id);
    if (!issue) return failedIssueIds.has(id) ? "Ticket no longer available" : "Loading ticket…";
    const code = issue.identifier ?? (issue.branchName ? getIssueCode(issue.branchName) : null);
    return code ? `${code} — ${issue.title}` : issue.title;
  }

  // A logged ticket's label: what was saved with the entry (code and title,
  // as when it was logged), else — older entries, ids only — looked up.
  function ticketLabel(ticket: LoggedTicket): string {
    return savedTicketLabel(ticket) ?? resolveTicketCode(ticket.id);
  }

  const filteredEntries = useMemo(() => {
    if (!entries) return [];
    return projectFilter === ALL_PROJECTS
      ? entries
      : entries.filter((e) => e.project_name === projectFilter);
  }, [entries, projectFilter]);

  const dailyData = useMemo<DayPoint[]>(() => {
    const buckets = new Map<string, HoursLogEntry[]>();
    for (const e of filteredEntries) {
      const list = buckets.get(e.worked_on) ?? [];
      list.push(e);
      buckets.set(e.worked_on, list);
    }
    return Array.from(buckets, ([date, list]) => buildDayPoint(date, list, ticketLabel))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-DAYS_SHOWN);
  }, [filteredEntries, issueById, failedIssueIds]);

  // Which projects to draw a separate line for — only when "All Projects" is
  // selected (a single-project filter already shows just that one project's
  // combined line, no breakdown needed), and only projects that actually
  // have at least one hour logged rather than every project the developer is
  // assigned to.
  const activeProjectNames = useMemo(() => {
    if (projectFilter !== ALL_PROJECTS) return [];
    return Array.from(new Set(filteredEntries.map((e) => e.project_name))).sort();
  }, [filteredEntries, projectFilter]);
  const isMultiProject = activeProjectNames.length > 0;

  // A project's dot in the day's details: the color of its line in the chart
  // (one line per project with "All Projects"; otherwise the single line's).
  function projectDotColor(projectName: string): string {
    const index = activeProjectNames.indexOf(projectName);
    return index >= 0 ? projectColor(index) : LINE_COLOR;
  }

  const weeklyAllocation = useMemo(() => {
    if (projectFilter === ALL_PROJECTS) {
      return projects.reduce((sum, p) => sum + (p.allocation ?? 0), 0);
    }
    return projects.find((p) => p.clientName === projectFilter)?.allocation ?? 0;
  }, [projects, projectFilter]);

  // What the allocation total above is actually summing — the single
  // project's name when filtered down to one, otherwise how many projects
  // (with a real allocation) fed into that sum.
  const allocationProjectLabel =
    projectFilter === ALL_PROJECTS
      ? (() => {
          const count = projects.filter((p) => (p.allocation ?? 0) > 0).length;
          return `${count} project${count === 1 ? "" : "s"}`;
        })()
      : projectFilter;

  const isRangeSelected = !!dateFrom && !!dateTo;
  const isRangeInvalid = isRangeSelected && dateFrom > dateTo;
  const isRangeTooLong =
    isRangeSelected && !isRangeInvalid && daysBetweenInclusive(dateFrom, dateTo) > MAX_RANGE_DAYS;
  const isRangeFocused = isRangeSelected && !isRangeInvalid && !isRangeTooLong;

  // A zero-filled day-by-day span between the two picked dates (inclusive)
  // — same idea the old single-week view used, just for an arbitrary range.
  // Built straight from `filteredEntries` (not `dailyData`, which is capped
  // to the last 30 days) so a range reaching further back still shows its
  // real entries instead of nothing.
  const rangeDays = useMemo<DayPoint[]>(
    () => (isRangeFocused ? buildRangeDays(filteredEntries, dateFrom, dateTo, ticketLabel) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isRangeFocused, dateFrom, dateTo, filteredEntries, issueById, failedIssueIds],
  );

  const rangeTotal = rangeDays.reduce((sum, d) => sum + d.hours, 0);
  // Prorates the weekly allocation to the size of the picked range (e.g. a
  // 14-day range against a 20h/week allocation reads as "40h allocated"),
  // rather than always comparing against one week's worth regardless of
  // how many days are actually selected.
  const rangeAllocation = (weeklyAllocation * rangeDays.length) / 7;

  const chartData = isRangeFocused ? rangeDays : dailyData;

  const selectedDayData = chartData.find((d) => d.date === selectedDay) ?? null;

  function refetch() {
    queryClient.invalidateQueries({ queryKey: ["hours-logged", developerId] });
  }

  return (
    <>
      <Dialog open={!editingEntry} onOpenChange={(v) => !v && onClose()}>
        <DialogContent
          className={`w-[95vw] sm:w-full max-h-[85vh] overflow-y-auto overflow-x-hidden transition-all duration-200 ${
            isExpanded
              ? "sm:max-w-2xl md:max-w-4xl lg:max-w-5xl"
              : "sm:max-w-xl md:max-w-2xl lg:max-w-3xl"
          }`}
          aria-describedby={undefined}
        >
          <ExpandableDialogChrome
            isExpanded={isExpanded}
            onToggleExpanded={() => setIsExpanded((e) => !e)}
          />

          <DialogHeader className="pt-4">
            <DialogTitle className="body flex items-center gap-2 text-primary">
              <History className="h-4 w-4" />
              {title}
            </DialogTitle>
          </DialogHeader>

          <div className="pt-2 space-y-4">
            {isLoading || loading ? (
              <HoursLoading />
            ) : !entries || entries.length === 0 ? (
              <p className="smalltext text-muted-foreground py-6 text-center">
                No hours logged yet.
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  <Select
                    value={projectFilter}
                    onValueChange={(v) => {
                      setProjectFilter(v);
                      setSelectedDay(null);
                    }}
                  >
                    <SelectTrigger className="smalltext bg-secondary border-0 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_PROJECTS} className="smalltext">
                        All Projects
                      </SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.clientName} value={p.clientName} className="smalltext">
                          {p.clientName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Input
                        type="date"
                        value={dateFrom}
                        onChange={(e) => {
                          setDateFrom(e.target.value);
                          setSelectedDay(null);
                        }}
                        className="smalltext bg-secondary border-0 pr-8 [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-0"
                        aria-label="Start date"
                      />
                      <Calendar className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-primary" />
                    </div>
                    <span className="smalltext text-muted-foreground shrink-0">to</span>
                    <div className="relative flex-1 min-w-0">
                      <Input
                        type="date"
                        value={dateTo}
                        onChange={(e) => {
                          setDateTo(e.target.value);
                          setSelectedDay(null);
                        }}
                        className="smalltext bg-secondary border-0 pr-8 [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-0"
                        aria-label="End date"
                      />
                      <Calendar className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-primary" />
                    </div>
                    {(dateFrom || dateTo) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          setDateFrom("");
                          setDateTo("");
                          setSelectedDay(null);
                        }}
                        aria-label="Clear date range"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {isRangeInvalid && (
                  <p className="smalltext text-destructive">
                    End date must be on or after the start date.
                  </p>
                )}
                {isRangeTooLong && (
                  <p className="smalltext text-destructive">
                    Pick a range of {MAX_RANGE_DAYS} days or fewer.
                  </p>
                )}

                {chartData.length === 0 ? (
                  // Same Card, same min-height as the chart below — otherwise
                  // the modal visibly shrinks/jumps every time a project or
                  // date range with no data is picked.
                  <Card className="bg-background border-transparent rounded-none -mx-6">
                    <CardContent className="flex min-h-[300px] items-center justify-center py-6">
                      <p className="smalltext text-muted-foreground text-center">
                        No hours logged for this project.
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="bg-background border-transparent rounded-none -mx-6">
                    <CardHeader>
                      <CardTitle className="smalltext font-semibold flex items-center gap-2">
                        <CalendarRange className="h-4 w-4 text-primary" />
                        {isRangeFocused ? `${formatDate(dateFrom)} – ${formatDate(dateTo)}` : "Hours Over Time"}
                        {!isRangeFocused && weeklyAllocation > 0 && (
                          <span className="ml-auto smalltext font-normal text-muted-foreground">
                            Allocation: {weeklyAllocation}h/wk
                          </span>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      {isRangeFocused && (
                        <AllocationMeter
                          hours={rangeTotal}
                          allocation={rangeAllocation}
                          days={rangeDays.length}
                          projectLabel={allocationProjectLabel}
                        />
                      )}
                      <HoursLineChart
                        data={chartData}
                        lines={
                          isMultiProject
                            ? activeProjectNames.map((name, i) => ({ name, color: projectColor(i) }))
                            : null
                        }
                        showEveryDay={isRangeFocused && chartData.length <= 14}
                        onDaySelect={setSelectedDay}
                      />
                      {!selectedDayData && (
                        <p className="smalltext text-muted-foreground text-center">
                          Click a point to see that day&apos;s details.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                )}

                {selectedDayData && (
                  <DayDetails
                    day={selectedDayData}
                    projectDotColor={projectDotColor}
                    ticketLabel={ticketLabel}
                    onClose={() => setSelectedDay(null)}
                    entryAction={
                      readOnly
                        ? undefined
                        : (entry) => (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0 text-muted-foreground hover:bg-muted hover:text-primary"
                              onClick={() => setEditingEntry(entry)}
                              aria-label={`Edit the ${entry.hours}h entry for ${entry.project_name}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )
                    }
                  />
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {editingEntry && !readOnly && (
        <LogHoursModal
          projects={projects}
          issues={issues}
          developerId={developerId}
          developerEmail={developerEmail}
          entry={editingEntry}
          onClose={() => setEditingEntry(null)}
          onChanged={refetch}
        />
      )}
    </>
  );
}
