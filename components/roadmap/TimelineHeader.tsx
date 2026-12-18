import { ChevronLeft, ChevronRight, Map } from "lucide-react";
import { CardHeader, CardTitle } from "../ui/card";
import { Button } from "@/components/components/ui/button";
import { cn } from "@/lib/utils";

/* =========================
   Types
========================= */

// A single cycle column on the timeline's x-axis.
export type TimeBucket = {
  key: string;
  label: string;
  start: Date;
  end: Date;
  isActive: boolean;
};

interface TimelineBucketsHeaderProps {
  buckets: TimeBucket[];
  // The cycle the tickets are filtered by.
  selectedKey?: string | null;
  // Clicking a cycle's header adds it to the filter; again, takes it out.
  onSelect?: (key: string) => void;
}

/* =========================
   Helpers
========================= */

export function formatDate(d: Date): string {
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// Without the year: the columns are narrow, and it's the cycles around now.
function formatDay(d: Date): string {
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// "#25" → "Cycle 25"; Jira's sprints keep their own name.
export function cycleName(label: string): string {
  return /^#\d+$/.test(label) ? `Cycle ${label.slice(1)}` : label;
}

/* =========================
   Components
========================= */

interface TimelineHeaderProps {
  onPrev: () => void;
  onNext: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  // Extra classes for the card header (e.g. right padding, so buttons a
  // page puts in the card's top-right corner don't cover anything).
  className?: string;
  // After the arrows, in the same group (e.g. Monitor's pin).
  headerButtons?: React.ReactNode;
}

export function TimelineHeader({ onPrev, onNext, canGoBack, canGoForward, className, headerButtons }: TimelineHeaderProps) {
  return (
    <CardHeader className={cn("flex flex-row items-start justify-between gap-2", className)}>
      <div className="min-w-0">
        <CardTitle className="body font-semibold flex items-center gap-2 text-foreground">
          <Map className="h-4 w-4 text-primary" />
          Projects Timeline
        </CardTitle>
        <p className="mt-1 smalltext text-muted-foreground">Project releases and work across cycles</p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="icon"
          variant="ghost"
          onClick={onPrev}
          disabled={!canGoBack}
          aria-label="Show earlier cycles"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={onNext}
          disabled={!canGoForward}
          aria-label="Show later cycles"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        {headerButtons}
      </div>
    </CardHeader>
  );
}

export function TimelineBucketsHeader({ buckets, selectedKey, onSelect }: Readonly<TimelineBucketsHeaderProps>) {
  return (
    <div className="flex border-b pb-2 mb-4">
      <div className="hidden w-[25ch] shrink-0 sm:block" />
      <div
        className="grid flex-1 gap-px sm:gap-0.5"
        style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}
      >
        {buckets.map((bucket) => {
          const selected = bucket.key === selectedKey;
          return (
            <button
              key={bucket.key}
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(bucket.key)}
              aria-pressed={onSelect ? selected : undefined}
              title={onSelect ? selected ? `Remove ${cycleName(bucket.label)} from the filter` : `Filter by ${cycleName(bucket.label)}` : undefined}
              className={cn(
                "flex min-w-0 flex-col items-center gap-1 rounded-md px-0.5 py-1 text-center transition-colors",
                onSelect && "cursor-pointer hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                selected && "bg-muted",
              )}
            >
              <span
                className={cn(
                  "smalltext font-semibold break-words max-w-full",
                  bucket.isActive ? "text-[#fb923c]" : "text-foreground",
                )}
              >
                {cycleName(bucket.label)}
              </span>
              <span className="smalltext !leading-snug text-muted-foreground">
                {/* Breaks between the two dates, never inside one. */}
                <span className="whitespace-nowrap">{formatDay(bucket.start)} –</span>{" "}
                <span className="whitespace-nowrap">{formatDay(bucket.end)}</span>
              </span>
              {bucket.isActive && (
                <span className="rounded bg-[#fb923c]/20 px-1.5 py-0.5 smalltext !leading-snug text-[#fb923c]">
                  In progress
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
