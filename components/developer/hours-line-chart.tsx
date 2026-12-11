"use client";

// The logged hours line chart and a day's details, shared by "My Logged
// Hours" (my-hours-modal.tsx: a developer's own hours, or one developer's
// from Admin → Users) and Admin → Insights → Hours (a week opened from the
// weekly bars, every developer's hours).

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import { CalendarRange, Pencil, Ticket, X } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { entryTickets, type HoursLogEntry, type LoggedTicket } from "@/lib/hours-api";

export const LINE_COLOR = "oklch(0.75 0.16 55)";

// One line per project when "All Projects" is selected — cycled by index so
// any number of projects still gets a (repeating, eventually) distinct color
// rather than erroring out past a fixed palette size.
const PROJECT_LINE_COLORS = [
  "oklch(0.75 0.16 55)", // orange (same as the single-project line)
  "oklch(0.7 0.18 250)", // blue
  "oklch(0.75 0.15 145)", // green
  "oklch(0.72 0.2 330)", // pink
  "oklch(0.8 0.17 95)", // yellow
  "oklch(0.7 0.15 200)", // teal
  "oklch(0.68 0.22 25)", // red
  "oklch(0.72 0.16 300)", // purple
];

// Also Admin → Insights' project colors.
export function projectColor(index: number): string {
  return PROJECT_LINE_COLORS[index % PROJECT_LINE_COLORS.length]!;
}

// "Wed, Nov 19" — the heading of a day's details (the year is in the chart).
export function formatDayHeading(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function dayLabel(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// Monday of the week `iso` falls in, as a YYYY-MM-DD string — used to mark
// where each week starts on the (daily) chart.
function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const daysSinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - daysSinceMonday);
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Inclusive day count between two ISO dates — e.g. the same day both ways
// counts as 1 day, not 0.
export function daysBetweenInclusive(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00`).getTime();
  const to = new Date(`${toIso}T00:00:00`).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000)) + 1;
}

export type DayPoint = {
  date: string;
  label: string;
  weekStart: string;
  monthKey: string;
  monthLabel: string;
  hours: number;
  entries: HoursLogEntry[];
  ticketCodes: string[];
  // Per-project breakdown for that day — only used when one line per project
  // is drawn. Read via a dataKey *function* (see the per-project <Line>
  // below) rather than spread onto the object as flat keys, so this type
  // doesn't need an index signature for arbitrary project names.
  projectHours: Record<string, number>;
};

// One definition for every view, so they all build a DayPoint the exact
// same way, per-project breakdown included.
export function buildDayPoint(
  date: string,
  list: HoursLogEntry[],
  ticketLabel: (ticket: LoggedTicket) => string,
): DayPoint {
  // Each ticket once, even if several of the day's entries name it.
  const tickets = new Map<string, LoggedTicket>();
  for (const e of list) {
    for (const t of entryTickets(e)) if (!tickets.has(t.id)) tickets.set(t.id, t);
  }
  const d = new Date(`${date}T00:00:00`);
  const projectHours: Record<string, number> = {};
  for (const e of list) {
    projectHours[e.project_name] = (projectHours[e.project_name] ?? 0) + e.hours;
  }
  return {
    date,
    label: dayLabel(date),
    weekStart: mondayOf(date),
    monthKey: `${d.getFullYear()}-${d.getMonth()}`,
    monthLabel: d.toLocaleDateString(undefined, { month: "short" }),
    hours: list.reduce((sum, e) => sum + e.hours, 0),
    entries: list,
    ticketCodes: Array.from(tickets.values(), ticketLabel),
    projectHours,
  };
}

// Every day from `from` to `to` (inclusive), days with nothing logged as
// zero, so the line dips to the floor between real entries.
export function buildRangeDays(
  entries: HoursLogEntry[],
  from: string,
  to: string,
  ticketLabel: (ticket: LoggedTicket) => string,
): DayPoint[] {
  const byDate = new Map<string, HoursLogEntry[]>();
  for (const e of entries) {
    if (e.worked_on < from || e.worked_on > to) continue;
    const list = byDate.get(e.worked_on) ?? [];
    list.push(e);
    byDate.set(e.worked_on, list);
  }
  return Array.from({ length: daysBetweenInclusive(from, to) }, (_, i) => {
    const date = addDays(from, i);
    return buildDayPoint(date, byDate.get(date) ?? [], ticketLabel);
  });
}

// A day's dot on the chart, and what opens its details. Skips rendering
// entirely on a zero-hours day — the zero-filled days (see buildRangeDays)
// exist so the line still dips to the floor between real entries, but a dot
// on every single day made it look like something was logged even on days
// with nothing at all.
//
// Each dot opens its own day (`payload.date`) as soon as it's pressed
// (pointer down), not on click. The chart's own onClick isn't used: recharts 3
// reports the pointer's previous state there (its click resets the active
// index — see its mouseEventsMiddleware), so the first click opened the wrong,
// often empty, day. That same reset redraws the hovered ("active") dot between
// press and release, so a click on it was often lost: pressing doesn't wait
// for the release.
//
// The handler is `onDaySelect`, not `onSelect`: recharts rewraps any prop
// named like a DOM event (onSelect, onClick…) on a custom dot to call it with
// the dot's props instead of our date, so the picked "day" was an object that
// matched no day and the details never showed.
//
// An invisible 18px-radius circle
// around the dot makes it easy to hit, on phones too. `r` is the visible size
// (the hovered "active" dot is bigger).
const DOT_HIT_RADIUS = 18;

function ChartDot(props: any) {
  const { cx, cy, fill, value, payload, onDaySelect, r = 4 } = props;
  if (cx == null || cy == null) return null;
  if (!value) return null;
  const color = fill ?? LINE_COLOR;
  return (
    <g
      onPointerDown={(e) => {
        // Only the main button (or a touch); a right-click doesn't open it.
        if (e.button === 0 && payload?.date) {
          onDaySelect?.(payload.date);
        }
      }}
      style={{ cursor: onDaySelect ? "pointer" : undefined }}
    >
      <circle cx={cx} cy={cy} r={DOT_HIT_RADIUS} fill="transparent" />
      <circle cx={cx} cy={cy} r={r} fill={color} stroke="var(--chart-tooltip-bg)" strokeWidth={1} />
    </g>
  );
}

// The chart's tooltip, kept small: the day, how many tickets were worked on
// and the total hours. The full list (entries, tickets, summaries) opens below
// the chart when the dot is clicked; listing every ticket here outgrew the
// chart and made the modal scroll.
function DaySummaryTooltip({ active, payload }: { active?: boolean; payload?: any[] }) {
  const point = active ? (payload?.[0]?.payload as DayPoint | undefined) : undefined;
  if (!point) {
    return null;
  }
  const tickets = point.ticketCodes.length;
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 smalltext text-foreground shadow-md">
      <p className="font-medium">{formatDate(point.date)}</p>
      <p className="text-muted-foreground">
        {tickets} {tickets === 1 ? "ticket" : "tickets"} · <span className="text-foreground tabular-nums">{point.hours}h</span> total
      </p>
      <p className="text-muted-foreground">Click for details</p>
    </div>
  );
}

// The chart's tooltip on phones: nothing (it covered the chart); tapping a dot
// opens its details below.
const NoTooltip = () => null;

// Below Tailwind's `sm` breakpoint, the chart is too narrow for every day's
// label to fit without overlapping — capped to just the first/last tick
// there, same as the "preserveStartEnd" fallback already used for long
// ranges on wider screens.
function useIsSmallScreen(): boolean {
  const [isSmall, setIsSmall] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 639px)");
    setIsSmall(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsSmall(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isSmall;
}

export function HoursLineChart({
  data,
  lines,
  showEveryDay,
  onDaySelect,
}: Readonly<{
  data: DayPoint[];
  // One line per project (its name, as in projectHours, and color); null for
  // a single line of each day's total.
  lines: { name: string; color: string }[] | null;
  // A label under every day (short ranges); otherwise first/last and what fits.
  showEveryDay: boolean;
  onDaySelect: (date: string) => void;
}>) {
  const isSmallScreen = useIsSmallScreen();

  // First day of each month present — marked with a labeled divider.
  const monthBoundaries = useMemo(() => {
    const seen = new Set<string>();
    return data.filter((d) => {
      if (seen.has(d.monthKey)) return false;
      seen.add(d.monthKey);
      return true;
    });
  }, [data]);

  // First day of each week present — a lighter, unlabeled divider so the
  // daily points still read as grouped into weeks.
  const weekBoundaries = useMemo(() => {
    const seen = new Set<string>();
    return data.filter((d) => {
      if (seen.has(d.weekStart)) return false;
      seen.add(d.weekStart);
      return true;
    });
  }, [data]);

  const interval = !isSmallScreen && showEveryDay ? 0 : "preserveStartEnd";

  return (
    // Clicking or tapping a dot opens that day's details (see ChartDot).
    <div className="h-56 [&_*:focus]:outline-none [&_*:focus-visible]:outline-none">
      <ResponsiveContainer width="100%" height={224}>
        <LineChart data={data} margin={{ top: 24, right: 28, left: 12, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 16, fill: "var(--chart-axis)" }}
            axisLine={false}
            tickLine={false}
            interval={interval}
            ticks={isSmallScreen && data.length > 1 ? [data[0]!.label, data[data.length - 1]!.label] : undefined}
          />
          <YAxis
            tick={{ fontSize: 16, fill: "var(--chart-axis)" }}
            axisLine={false}
            tickLine={false}
            width={40}
            allowDecimals={false}
          />
          {/* A small summary on hover (none on phones); clicking a dot shows
              its day's details. */}
          <Tooltip content={isSmallScreen ? NoTooltip : <DaySummaryTooltip />} />
          {lines && (
            <Legend
              wrapperStyle={{ fontSize: 16 }}
              formatter={(value) => <span style={{ color: "var(--chart-legend)" }}>{value}</span>}
            />
          )}
          {weekBoundaries.map((d) => (
            <ReferenceLine key={`week-${d.weekStart}`} x={d.label} stroke="var(--chart-week-line)" />
          ))}
          {monthBoundaries.map((d) => (
            <ReferenceLine key={`month-${d.monthKey}`} x={d.label} stroke="var(--chart-month-line)" strokeDasharray="2 2" />
          ))}
          {lines ? (
            lines.map(({ name, color }) => (
              <Line
                key={name}
                type="monotone"
                name={name}
                dataKey={(d: DayPoint) => d.projectHours[name] ?? 0}
                stroke={color}
                strokeWidth={2}
                dot={<ChartDot fill={color} onDaySelect={onDaySelect} />}
                activeDot={<ChartDot fill={color} r={6} onDaySelect={onDaySelect} />}
              />
            ))
          ) : (
            <Line
              type="monotone"
              dataKey="hours"
              stroke={LINE_COLOR}
              strokeWidth={2}
              dot={<ChartDot onDaySelect={onDaySelect} />}
              activeDot={<ChartDot r={6} onDaySelect={onDaySelect} />}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// The picked day: its date and total up top, then one row per entry (hours,
// project with its chart line's color, tickets, summary), separated by thin
// rules.
export function DayDetails({
  day,
  projectDotColor,
  ticketLabel,
  onClose,
  entryCaption,
  onEditEntry,
}: Readonly<{
  day: DayPoint;
  projectDotColor: (projectName: string) => string;
  ticketLabel: (ticket: LoggedTicket) => string;
  onClose: () => void;
  // Shown after the project (e.g. who logged it, in Admin → Insights).
  entryCaption?: (entry: HoursLogEntry) => ReactNode;
  // With it, an Edit button at the end of each row (the developer's own
  // hours); without it, the rows are read-only.
  onEditEntry?: (entry: HoursLogEntry) => void;
}>) {
  return (
    <section
      aria-label={`Logged hours on ${formatDate(day.date)}`}
      className="overflow-hidden rounded-lg border border-border bg-muted/20"
    >
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <CalendarRange className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <h3 className="smalltext font-semibold text-foreground">{formatDayHeading(day.date)}</h3>
        <span className="ml-auto smalltext text-muted-foreground">
          {day.entries.length} {day.entries.length === 1 ? "entry" : "entries"}
        </span>
        <span className="rounded-full bg-primary/15 px-2.5 py-0.5 smalltext font-semibold tabular-nums text-primary">
          {day.hours}h
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {day.entries.length === 0 ? (
        <p className="px-4 py-5 smalltext text-muted-foreground text-center">Nothing logged this day.</p>
      ) : (
        <ul className="divide-y divide-border">
          {day.entries.map((entry) => (
            <li key={entry.id} className="flex gap-3 px-4 py-3">
              <span className="w-12 shrink-0 pt-0.5 body font-semibold tabular-nums text-foreground">{entry.hours}h</span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="flex items-center gap-2 smalltext font-medium text-foreground">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: projectDotColor(entry.project_name) }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{entry.project_name}</span>
                  {entryCaption && (
                    <span className="truncate font-normal text-muted-foreground">· {entryCaption(entry)}</span>
                  )}
                </p>
                {entryTickets(entry).length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Tickets">
                    {entryTickets(entry).map((ticket) => (
                      <li
                        key={ticket.id}
                        className="flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 smalltext text-foreground"
                      >
                        <Ticket className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 break-words">{ticketLabel(ticket)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {entry.summary && (
                  <div className="smalltext text-muted-foreground prose prose-sm prose-invert max-w-none [&_p]:my-1 [&_*]:text-muted-foreground">
                    <ReactMarkdown remarkPlugins={[remarkBreaks]}>{entry.summary}</ReactMarkdown>
                  </div>
                )}
              </div>
              {onEditEntry && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 text-muted-foreground hover:bg-muted hover:text-primary"
                  onClick={() => onEditEntry(entry)}
                  aria-label={`Edit the ${entry.hours}h entry for ${entry.project_name}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
