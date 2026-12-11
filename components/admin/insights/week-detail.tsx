"use client";

// Admin → Insights → Hours: a week opened from the "Hours per week" bars —
// the day-by-day line chart of "My Logged Hours" (hours-line-chart.tsx), one
// line per project, for every developer's hours. Starts on the clicked week
// (Monday–Sunday); its dates can be changed to see a longer span. Clicking a
// day's dot lists that day's entries, with who logged each.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DayDetails,
  HoursLineChart,
  addDays,
  buildRangeDays,
  formatDate,
  projectColor,
} from "@/components/developer/hours-line-chart";
import { CARD, CARD_TITLE, DateInput, Empty, MAX_RANGE_DAYS } from "@/components/admin/dashboard-parts";
import { supabase } from "@/lib/supabase-client";
import { daysInRange, fetchAdminHours, filterEntries, formatHours, toHoursLogEntry } from "@/lib/admin-hours";
import { savedTicketLabel, type LoggedTicket } from "@/lib/hours-api";

// Entries carry each ticket's code and title since they were saved with it;
// older ones only have ids, which aren't looked up here.
const ticketLabel = (t: LoggedTicket) => savedTicketLabel(t) ?? t.code ?? "Ticket";

export function WeekDetail({
  weekStart,
  customer,
  developerId,
  colorOfSlug,
  developerName,
  onClose,
}: Readonly<{
  weekStart: string; // a Monday
  customer: string;
  developerId: string;
  // The page's project colors, so a project's line matches its bars.
  colorOfSlug: (slug: string) => string | undefined;
  developerName: (id: string, email: string) => string;
  onClose: () => void;
}>) {
  const [from, setFrom] = useState(weekStart);
  const [to, setTo] = useState(addDays(weekStart, 6));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const valid = !!from && !!to && from <= to && daysInRange(from, to) <= MAX_RANGE_DAYS;

  // Same query (and cache) as the page's when the range is the same.
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-hours", from, to],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getSession();
      return fetchAdminHours(from, to, auth.session?.access_token ?? "");
    },
    enabled: valid,
  });

  const entries = useMemo(
    () =>
      filterEntries(data?.entries ?? [], { projectSlug: customer, developerId }).map(toHoursLogEntry),
    [data, customer, developerId],
  );
  const days = useMemo(() => (valid ? buildRangeDays(entries, from, to, ticketLabel) : []), [entries, from, to, valid]);

  // One line per project, in the page's colors; a single customer: one line.
  const lines = useMemo(() => {
    if (customer) return null;
    const bySlug = new Map<string, string>();
    for (const e of entries) bySlug.set(e.project_slug, e.project_name);
    // A project only in this span (not in the page's range) gets a palette
    // color by its position.
    let extra = 0;
    return [...bySlug.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([slug, name]) => ({ name, color: colorOfSlug(slug) ?? projectColor(extra++) }));
  }, [entries, customer, colorOfSlug]);
  const colorByName = new Map((lines ?? []).map((l) => [l.name, l.color]));

  const total = entries.reduce((sum, e) => sum + e.hours, 0);
  const selected = days.find((d) => d.date === selectedDay) ?? null;
  const isOneWeek = from === weekStart && to === addDays(weekStart, 6);

  let body: React.ReactNode;
  if (!valid) {
    body = (
      <p className="smalltext text-destructive">
        Pick a start date on or before the end date, at most {MAX_RANGE_DAYS} days apart.
      </p>
    );
  } else if (isLoading) body = <ChartSkeleton />;
  else if (error) body = <p className="smalltext text-destructive">{(error as Error).message}</p>;
  else if (entries.length === 0) body = <Empty>No hours logged in these days</Empty>;
  else
    body = (
      <>
        <HoursLineChart data={days} lines={lines} showEveryDay={days.length <= 14} onDaySelect={setSelectedDay} />
        {selected ? (
          <DayDetails
            day={selected}
            projectDotColor={(name) => colorByName.get(name) ?? projectColor(0)}
            ticketLabel={ticketLabel}
            onClose={() => setSelectedDay(null)}
            entryCaption={(e) => developerName(e.developer_id, e.developer_email)}
          />
        ) : (
          <p className="smalltext text-muted-foreground text-center">Click a point to see that day&apos;s entries.</p>
        )}
      </>
    );

  return (
    <Card className={CARD}>
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className={CARD_TITLE}>
          <CalendarRange className="h-4 w-4 text-primary" />
          {isOneWeek ? `Week of ${formatDate(weekStart)}` : `${formatDate(from)} – ${formatDate(to)}`}
          {valid && !isLoading && (
            <span className="smalltext font-normal text-muted-foreground">· {formatHours(total)} h</span>
          )}
        </CardTitle>
        <div className="flex items-center gap-1.5">
          <DateInput
            label="Start date"
            value={from}
            max={to}
            onChange={(v) => {
              setFrom(v);
              setSelectedDay(null);
            }}
          />
          <span className="smalltext text-muted-foreground">to</span>
          <DateInput
            label="End date"
            value={to}
            min={from}
            onChange={(v) => {
              setTo(v);
              setSelectedDay(null);
            }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the week's chart"
            className="ml-1 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">{body}</CardContent>
    </Card>
  );
}

// While the days load: the chart's shape at its size (h-56, as
// HoursLineChart), so nothing jumps when it arrives.
function ChartSkeleton() {
  const bar = "rounded-md bg-surface-raised";
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <span className="sr-only">Loading the week's hours…</span>
      <div className="flex h-56 gap-3 animate-pulse motion-reduce:animate-none" aria-hidden="true">
        {/* Y axis */}
        <div className="flex w-8 flex-col justify-between py-6">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`${bar} h-3 w-6`} />
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-3">
          {/* Plot area */}
          <div className={`${bar} flex-1 opacity-60`} />
          {/* X axis: one label per day */}
          <div className="flex justify-between px-2">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className={`${bar} h-3 w-10`} />
            ))}
          </div>
        </div>
      </div>
      <div className={`${bar} mx-auto h-3 w-56 animate-pulse motion-reduce:animate-none`} aria-hidden="true" />
    </div>
  );
}
