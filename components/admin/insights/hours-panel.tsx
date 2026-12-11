"use client";

// Admin → Insights → Hours: every developer's logged hours combined, to see
// how much work goes to which project. The range and customer come from the
// Insights page (shared with Billing); the developer filter is this tab's. Totals,
// hours per week stacked by project (the Monitor charts' style), each
// project's share, logged vs allocated per developer and the entries.

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Clock, FolderKanban, ListChecks, Scale, Users, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadingDataPanel } from "@/components/loader";
import { projectColor } from "@/components/developer/hours-line-chart";
import { WeekDetail } from "@/components/admin/insights/week-detail";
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
  OTHER_SERIES,
  fetchAdminHours,
  filterEntries,
  formatHours,
  hoursKpis,
  hoursOf,
  loggedVsAllocated,
  totalsByProject,
  weeklyByProject,
  type AllocationRow,
} from "@/lib/admin-hours";

const ALL = "__all__";
const ENTRIES_PAGE = 25;
const NO_HOURS = "No hours logged in this range";

// "Dec 1" — the week's Monday on the chart's axis.
const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const longDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

export function HoursPanel({
  from,
  to,
  valid,
  customer: projectSlug,
  onCustomerChange,
  developerId,
  onDeveloperChange: setDeveloperId,
}: Readonly<{
  from: string;
  to: string;
  valid: boolean;
  // The customer's slug (linear_slug, else clientName): what Log Hours saves
  // as project_slug.
  customer: string;
  onCustomerChange: (slug: string) => void;
  developerId: string;
  onDeveloperChange: (id: string) => void;
}>) {
  const [entriesShown, setEntriesShown] = useState(ENTRIES_PAGE);

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-hours", from, to],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getSession();
      return fetchAdminHours(from, to, auth.session?.access_token ?? "");
    },
    enabled: valid,
  });

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const filtered = useMemo(
    () => filterEntries(entries, { projectSlug, developerId }),
    [entries, projectSlug, developerId],
  );

  // Colors follow each project's rank over the whole range, so a project
  // keeps its color while the filters change.
  const colorBySlug = useMemo(() => {
    const map = new Map<string, string>();
    totalsByProject(entries).forEach((p, i) => map.set(p.slug, projectColor(i)));
    return map;
  }, [entries]);
  const colorOf = (slug: string) => (slug === OTHER_SERIES ? OTHER_COLOR : colorBySlug.get(slug) ?? OTHER_COLOR);

  const developerOptions = useMemo(
    () => [...(data?.developers ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  );
  const developerName = useMemo(() => new Map(developerOptions.map((d) => [d.id, d.name])), [developerOptions]);

  const kpis = useMemo(() => hoursKpis(filtered, from, to), [filtered, from, to]);
  const projects = useMemo(() => totalsByProject(filtered), [filtered]);
  const weekly = useMemo(() => weeklyByProject(filtered, from, to), [filtered, from, to]);
  const allocationRows = useMemo(() => {
    const rows = loggedVsAllocated(entries, data?.allocations ?? [], data?.developers ?? [], from, to);
    return rows.filter(
      (r) => (!projectSlug || r.projectSlug === projectSlug) && (!developerId || r.developerId === developerId),
    );
  }, [entries, data, from, to, projectSlug, developerId]);

  // The week opened from the weekly bars (its Monday), shown below them.
  const [openWeek, setOpenWeek] = useState<string | null>(null);
  const weekDetailRef = useRef<HTMLDivElement>(null);
  const showWeek = (week: unknown) => {
    if (typeof week !== "string") return;
    setOpenWeek(week);
    // After it renders: bring it into view.
    requestAnimationFrame(() => weekDetailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  const toggleProject = (slug: string) => {
    if (slug === OTHER_SERIES) return;
    onCustomerChange(projectSlug === slug ? "" : slug);
    setEntriesShown(ENTRIES_PAGE);
  };
  let body: React.ReactNode;
  if (!valid) body = <InvalidRangeMessage />;
  else if (isLoading) body = <LoadingDataPanel />;
  else if (error) body = <p className="smalltext text-destructive px-4 sm:px-0">{(error as Error).message}</p>;
  else
    body = (
      <>
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi icon={Clock} label="Hours logged" value={formatHours(kpis.total)} />
          <Kpi icon={BarChart3} label="Per week" value={formatHours(kpis.perWeek)} />
          <Kpi icon={FolderKanban} label="Projects" value={String(kpis.projects)} />
          <Kpi icon={Users} label="Developers" value={String(kpis.developers)} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Hours per week, stacked by project */}
          <Card className={cn(CARD, "lg:col-span-2")}>
            <CardHeader>
              <CardTitle className={CARD_TITLE}>
                <BarChart3 className="h-4 w-4 text-primary" />
                Hours per week
              </CardTitle>
            </CardHeader>
            <CardContent>
              {filtered.length === 0 ? (
                <Empty>{NO_HOURS}</Empty>
              ) : (
                <>
                  <div className="h-80 [&_*:focus]:outline-none [&_*:focus-visible]:outline-none">
                    <ResponsiveContainer width="100%" height={320}>
                      <BarChart data={weekly.rows}>
                        <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                        <XAxis dataKey="week" tickFormatter={shortDay} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                        <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
                        <Tooltip
                          {...TOOLTIP_PROPS}
                          labelFormatter={(w) => `Week of ${shortDay(String(w))}`}
                          formatter={(value, name) => [`${formatHours(Number(value))} h`, name]}
                          // Most hours first.
                          itemSorter={(item) => -Number(item.value)}
                        />
                        {weekly.series.map((s, i) => (
                          <Bar
                            key={s.key}
                            dataKey={s.key}
                            name={s.name}
                            stackId="hours"
                            fill={colorOf(s.key)}
                            radius={i === weekly.series.length - 1 ? [3, 3, 0, 0] : undefined}
                            cursor="pointer"
                            // Opens that week's days below. Recharts hands
                            // back the clicked segment, its row in payload.
                            onClick={(item: any) => showWeek(item?.payload?.week ?? item?.week)}
                          />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <ChartLegend items={weekly.series.map((s) => ({ ...s, color: colorOf(s.key) }))} />
                </>
              )}
            </CardContent>
          </Card>

          {/* Share per project */}
          <Card className={CARD}>
            <CardHeader>
              <CardTitle className={CARD_TITLE}>
                <FolderKanban className="h-4 w-4 text-primary" />
                By project
              </CardTitle>
            </CardHeader>
            <CardContent>
              {projects.length === 0 ? (
                <Empty>{NO_HOURS}</Empty>
              ) : (
                <ul className="space-y-3">
                  {projects.map((p) => (
                    <li key={p.slug}>
                      <ShareRow
                        color={colorOf(p.slug)}
                        name={p.name}
                        value={`${formatHours(p.hours)} h`}
                        share={p.share}
                        detail={`${p.developers} developer${p.developers === 1 ? "" : "s"}`}
                        active={projectSlug === p.slug}
                        onClick={() => toggleProject(p.slug)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {openWeek && (
          <div ref={weekDetailRef} className="scroll-mt-4">
            <WeekDetail
              // A new week starts over from its own dates.
              key={openWeek}
              weekStart={openWeek}
              customer={projectSlug}
              developerId={developerId}
              colorOfSlug={(slug) => colorBySlug.get(slug)}
              developerName={(id, email) => developerName.get(id) ?? email}
              onClose={() => setOpenWeek(null)}
            />
          </div>
        )}

        {/* Logged vs allocated */}
        <Card className={CARD}>
          <CardHeader>
            <CardTitle className={CARD_TITLE}>
              <Scale className="h-4 w-4 text-primary" />
              Logged vs allocated
            </CardTitle>
            <p className="smalltext text-muted-foreground">
              Allocated is each developer&apos;s weekly allocation on the project times the weeks in the range.
            </p>
          </CardHeader>
          <CardContent>
            {allocationRows.length === 0 ? (
              <Empty>{NO_HOURS}</Empty>
            ) : (
              <AllocationTable rows={allocationRows} colorOf={colorOf} />
            )}
          </CardContent>
        </Card>

        {/* Entries */}
        <Card className={CARD}>
          <CardHeader>
            <CardTitle className={CARD_TITLE}>
              <ListChecks className="h-4 w-4 text-primary" />
              Entries
              <span className="smalltext font-normal text-muted-foreground">({filtered.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {filtered.length === 0 ? (
              <Empty>{NO_HOURS}</Empty>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Day</TableHead>
                        <TableHead>Developer</TableHead>
                        <TableHead>Project</TableHead>
                        <TableHead className="text-right">Hours</TableHead>
                        <TableHead>Tickets</TableHead>
                        <TableHead>Summary</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.slice(0, entriesShown).map((e) => (
                        <TableRow key={e.id} className={cn("smalltext", ROW_HOVER)}>
                          <TableCell className="whitespace-nowrap">{longDay(e.worked_on)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {developerName.get(e.developer_id) ?? e.developer_email}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <ColorLabel color={colorOf(e.project_slug)}>{e.project_name}</ColorLabel>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{formatHours(hoursOf(e))}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {(e.tickets ?? []).map((t) => t.code).filter(Boolean).join(", ") || "—"}
                          </TableCell>
                          <TableCell className="text-muted-foreground max-w-md truncate" title={e.summary ?? ""}>
                            {e.summary || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {filtered.length > entriesShown && (
                  <div className="flex justify-center mt-3">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={cn("smalltext", DARK_BUTTON)}
                      onClick={() => setEntriesShown((n) => n + ENTRIES_PAGE)}
                    >
                      Show more
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </>
    );

  return (
    <>
      <Card className={CARD}>
        <CardContent className="pt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
          <Select value={developerId || ALL} onValueChange={(v) => setDeveloperId(v === ALL ? "" : v)}>
            <SelectTrigger className="w-full lg:w-56 smalltext" aria-label="Filter by developer">
              <SelectValue placeholder="All developers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All developers</SelectItem>
              {developerOptions.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {developerId && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="smalltext h-8 text-muted-foreground hover:text-foreground"
              onClick={() => setDeveloperId("")}
            >
              <X className="h-3.5 w-3.5 mr-1" /> Clear developer
            </Button>
          )}
        </CardContent>
      </Card>
      {body}
    </>
  );
}

function ColorLabel({ color, children }: Readonly<{ color: string; children: React.ReactNode }>) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: color }} />
      {children}
    </span>
  );
}

// Under 80% of the allocation: muted; up to 110%: on plan; above: over.
function usageTone(usage: number) {
  if (usage > 1.1) return { bar: "oklch(0.8 0.17 95)", text: "text-amber-400" };
  if (usage >= 0.8) return { bar: "oklch(0.75 0.15 145)", text: "text-emerald-400" };
  return { bar: "var(--chart-axis)", text: "text-muted-foreground" };
}

function AllocationTable({
  rows,
  colorOf,
}: Readonly<{ rows: AllocationRow[]; colorOf: (slug: string) => string }>) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead>Developer</TableHead>
            <TableHead className="text-right">Logged</TableHead>
            <TableHead className="text-right">Allocated</TableHead>
            <TableHead className="w-48">Usage</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const tone = r.usage == null ? null : usageTone(r.usage);
            return (
              <TableRow key={`${r.projectSlug}-${r.developerId}`} className={cn("smalltext", ROW_HOVER)}>
                <TableCell className="whitespace-nowrap">
                  <ColorLabel color={colorOf(r.projectSlug)}>{r.projectName}</ColorLabel>
                </TableCell>
                <TableCell className="whitespace-nowrap">{r.developerName}</TableCell>
                <TableCell className="text-right tabular-nums">{formatHours(r.logged)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {r.allocated == null ? "Not assigned" : formatHours(r.allocated)}
                </TableCell>
                <TableCell>
                  {r.usage == null || !tone ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 flex-1 rounded-full bg-surface-raised overflow-hidden"
                        role="meter"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(r.usage * 100)}
                        aria-label={`${r.developerName} on ${r.projectName}`}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.min(r.usage, 1) * 100}%`, backgroundColor: tone.bar }}
                        />
                      </div>
                      <span className={cn("tabular-nums w-10 text-right", tone.text)}>{Math.round(r.usage * 100)}%</span>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
