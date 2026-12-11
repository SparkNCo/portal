"use client";

// Pieces shared by the admin dashboards (Admin → Hours, Admin → Billing):
// card styles, the KPI tile, the empty state and the date range filter.

import { useState } from "react";
import { Calendar, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/components/ui/button";
import { cn } from "@/lib/utils";

// The theme's card colors are light (cream --card, near-black
// --card-foreground); these cards are dark, so the text is set to
// --foreground or every child that inherits it (tables, select triggers,
// inputs) comes out near-black on the dark surface.
export const CARD =
  "bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl";

// A secondary button on a dark surface (the Button "secondary" variant is
// cream, meant for light cards).
export const DARK_BUTTON = "bg-surface-raised text-foreground hover:bg-surface-hover";

// Hover and selected states on the dark cards: a translucent dark overlay,
// never a solid or light fill.
export const ROW_HOVER = "hover:bg-surface-hover/40";
const ROW_SELECTED = "bg-surface-hover/60";
export const CARD_TITLE = "body font-semibold flex items-center gap-2 text-foreground";

// Recharts styling of the Monitor charts (components/metrics/cycle-metrics.tsx).
export const AXIS_TICK = { fontSize: 11, fill: "var(--chart-axis)" };
export const TOOLTIP_PROPS = {
  // The band behind the hovered bar: dark and translucent.
  cursor: { fill: "hsl(var(--surface-raised) / 0.5)" },
  contentStyle: {
    backgroundColor: "var(--chart-tooltip-bg)",
    border: "1px solid var(--chart-tooltip-border)",
    borderRadius: "6px",
    fontSize: "12px",
  },
  labelStyle: { color: "var(--chart-tooltip-label)" },
};
export const GRID_STROKE = "var(--chart-grid)";
export const OTHER_COLOR = "oklch(0.5 0 0)";

export const MAX_RANGE_DAYS = 366;

const DATE_INPUT =
  "smalltext bg-surface-raised text-foreground border-0 pr-8 [&::-webkit-calendar-picker-indicator]:opacity-0";

const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDay(d);
};
const monthsBack = (n: number) => {
  const now = new Date();
  return isoDay(new Date(now.getFullYear(), now.getMonth() - n, 1));
};

export type RangePreset = { id: string; label: string; range: () => { from: string; to: string } };

const today = () => isoDay(new Date());

export const PRESETS = {
  "7d": { id: "7d", label: "7 days", range: () => ({ from: daysAgo(6), to: today() }) },
  "30d": { id: "30d", label: "30 days", range: () => ({ from: daysAgo(29), to: today() }) },
  "90d": { id: "90d", label: "90 days", range: () => ({ from: daysAgo(89), to: today() }) },
  month: { id: "month", label: "This month", range: () => ({ from: monthsBack(0), to: today() }) },
  "last-month": {
    id: "last-month",
    label: "Last month",
    range: () => {
      const now = new Date();
      return { from: monthsBack(1), to: isoDay(new Date(now.getFullYear(), now.getMonth(), 0)) };
    },
  },
  "6m": { id: "6m", label: "6 months", range: () => ({ from: monthsBack(5), to: today() }) },
  "12m": { id: "12m", label: "12 months", range: () => ({ from: monthsBack(11), to: today() }) },
  ytd: {
    id: "ytd",
    label: "This year",
    range: () => ({ from: isoDay(new Date(new Date().getFullYear(), 0, 1)), to: today() }),
  },
} satisfies Record<string, RangePreset>;

export function useDateRange(presets: RangePreset[], initialId: string) {
  const initial = presets.find((p) => p.id === initialId) ?? presets[0]!;
  const [preset, setPreset] = useState<string | null>(initial.id);
  const [range, setRange] = useState(initial.range);
  const { from, to } = range;
  const valid =
    !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 <= MAX_RANGE_DAYS;
  return {
    from,
    to,
    valid,
    preset,
    presets,
    applyPreset: (p: RangePreset) => {
      setPreset(p.id);
      setRange(p.range());
    },
    setFrom: (v: string) => {
      setPreset(null);
      setRange((r) => ({ ...r, from: v }));
    },
    setTo: (v: string) => {
      setPreset(null);
      setRange((r) => ({ ...r, to: v }));
    },
  };
}

export function DateRangeFilter({ range }: Readonly<{ range: ReturnType<typeof useDateRange> }>) {
  return (
    <>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date range presets">
        {range.presets.map((p) => (
          <Button
            key={p.id}
            type="button"
            size="sm"
            variant={range.preset === p.id ? "default" : "ghost"}
            className={cn("smalltext h-8", range.preset !== p.id && [DARK_BUTTON, "text-muted-foreground hover:text-foreground"])}
            onClick={() => range.applyPreset(p)}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <DateInput label="Start date" value={range.from} max={range.to} onChange={range.setFrom} />
        <span className="smalltext text-muted-foreground">to</span>
        <DateInput label="End date" value={range.to} min={range.from} onChange={range.setTo} />
      </div>
    </>
  );
}

export function DateInput({
  label,
  value,
  min,
  max,
  onChange,
}: Readonly<{ label: string; value: string; min?: string; max?: string; onChange: (v: string) => void }>) {
  return (
    <div className="relative w-40">
      <Input
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className={DATE_INPUT}
        aria-label={label}
      />
      <Calendar className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-primary" />
    </div>
  );
}

export function InvalidRangeMessage() {
  return (
    <p className="smalltext text-destructive px-4 sm:px-0">
      Pick a start date on or before the end date, at most {MAX_RANGE_DAYS} days apart.
    </p>
  );
}

export function Kpi({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: Readonly<{ icon: LucideIcon; label: string; value: string; hint?: string; tone?: string }>) {
  return (
    <Card className={CARD}>
      <CardContent className="pt-6">
        <p className="smalltext text-muted-foreground flex items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 text-primary" />
          {label}
        </p>
        <p className={cn("mt-1 text-2xl font-semibold text-foreground tabular-nums", tone)}>{value}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function Empty({ children = "Nothing in this range" }: Readonly<{ children?: React.ReactNode }>) {
  return <p className="smalltext text-muted-foreground py-6 text-center">{children}</p>;
}

// A list row's share of the total: name, value, %, a bar in its color.
export function ShareRow({
  color,
  name,
  value,
  share,
  detail,
  active,
  onClick,
}: Readonly<{
  color: string;
  name: React.ReactNode;
  value: string;
  share: number;
  detail?: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}>) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cn(
        "w-full text-left rounded-md px-2 py-1.5 -mx-2 transition-colors enabled:hover:bg-surface-hover/40 disabled:cursor-default",
        active && ROW_SELECTED,
      )}
      aria-pressed={onClick ? !!active : undefined}
    >
      <div className="flex items-baseline justify-between gap-2 smalltext">
        <span className="flex items-center gap-1.5 text-foreground truncate">
          <span className="inline-block h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: color }} />
          <span className="truncate">{name}</span>
        </span>
        <span className="text-muted-foreground shrink-0 tabular-nums">
          {value} · {Math.round(share * 100)}%
        </span>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-surface-raised overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${Math.max(share * 100, 1)}%`, backgroundColor: color }} />
      </div>
      {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
    </button>
  );
}

export function ChartLegend({ items }: Readonly<{ items: { key: string; name: string; color: string }[] }>) {
  return (
    <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 mt-2 smalltext text-muted-foreground">
      {items.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}
