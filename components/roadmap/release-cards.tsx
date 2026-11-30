"use client";

import { useState } from "react";
import { Rocket } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { useReleases } from "@/hooks/use-releases";
import type { Release, ReleaseStatus } from "@/lib/releases";
import { cn } from "@/lib/utils";

const STATUS: Record<ReleaseStatus, { label: string; card: string; text: string }> = {
  "past-due": { label: "Past due", card: "border-red-500/60 bg-red-500/15", text: "text-red-400" },
  ready: { label: "Ready to deploy", card: "border-green-500/60 bg-green-500/15", text: "text-green-400" },
  "in-progress": { label: "In progress", card: "border-yellow-400/60 bg-yellow-400/15", text: "text-yellow-300" },
  planned: { label: "Planned", card: "border-border bg-transparent", text: "text-muted-foreground" },
  released: { label: "Released", card: "border-border bg-muted/60", text: "text-muted-foreground" },
};

// Dates come as YYYY-MM-DD: read as that day here, not as UTC midnight.
function formatDay(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year!, month! - 1, day!).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function ReleaseCard({ release, selected, onClick }: Readonly<{ release: Release; selected: boolean; onClick: () => void }>) {
  const status = STATUS[release.status];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={release.milestoneNames.join("\n")}
      className={cn(
        // relative: keeps its sr-only text inside the scrolling row.
        "relative flex w-48 shrink-0 flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:border-primary/60",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        status.card,
        selected && "ring-2 ring-primary",
      )}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="text-lg font-semibold text-foreground">
          <span className="sr-only">Release </span>
          {release.number}
        </span>
        <span className={cn("smalltext font-semibold whitespace-nowrap", status.text)}>{status.label}</span>
      </span>
      <span className="smalltext text-muted-foreground">
        {release.targetDate ? formatDay(release.targetDate) : "No date"}
      </span>
      <span className="smalltext text-muted-foreground tabular-nums">
        {release.total === 0 ? "No tickets" : `${release.closed} of ${release.total} done`}
      </span>
      {release.projectNames.length > 0 && (
        <span className="smalltext truncate text-muted-foreground/80" title={release.projectNames.join(", ")}>
          {release.projectNames.join(", ")}
        </span>
      )}
    </button>
  );
}

// At the top of Monitor: one card per release number, left to right by date.
// Picking one lists its tickets, whatever the project (again: closes them).
export function ReleaseCards({
  slug,
  selectedNumber,
  onSelect,
}: Readonly<{
  slug: string;
  selectedNumber: string | null;
  onSelect: (release: Release | null) => void;
}>) {
  const { releases, query } = useReleases(slug);
  const [showPast, setShowPast] = useState(false);

  // Nothing to show once we know there are none.
  if (!query.isLoading && !query.isError && releases.length === 0) return null;

  const pastCount = releases.filter((r) => r.status === "released").length;
  // The picked one stays, so its tickets aren't left without a card.
  const shown = releases.filter((r) => showPast || r.status !== "released" || r.number === selectedNumber);

  return (
    <Card
      role="region"
      aria-labelledby="releases-heading"
      className="min-w-0 bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl"
    >
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
        <CardTitle id="releases-heading" level={2} className="body font-semibold flex min-h-9 items-center gap-2">
          <Rocket className="h-4 w-4 text-primary" aria-hidden="true" />
          Releases
        </CardTitle>
        {pastCount > 0 && (
          <Button type="button" variant="ghost" size="sm" aria-pressed={showPast} onClick={() => setShowPast((v) => !v)}>
            {showPast ? "Hide past releases" : `Show past releases (${pastCount})`}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {query.isLoading && (
          <div role="status" className="flex gap-3 overflow-hidden">
            <span className="sr-only">Loading releases…</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} aria-hidden="true" className="h-32 w-48 shrink-0 animate-pulse rounded-lg bg-muted-foreground/10" />
            ))}
          </div>
        )}
        {query.isError && (
          <p role="alert" className="flex flex-wrap items-center gap-x-2 smalltext text-red-400">
            Couldn&apos;t load the releases.
            <button type="button" onClick={() => void query.refetch()} className="font-medium text-primary hover:underline">
              Try again
            </button>
          </p>
        )}
        {!query.isLoading && !query.isError && shown.length === 0 && (
          <p className="smalltext text-muted-foreground">No upcoming releases.</p>
        )}
        {shown.length > 0 && (
          // Room around them for the focus and selection rings.
          <div className="-m-1 flex gap-3 overflow-x-auto p-1 pb-3 custom-scrollbar">
            {shown.map((release) => (
              <ReleaseCard
                key={release.number}
                release={release}
                selected={release.number === selectedNumber}
                onClick={() => onSelect(release.number === selectedNumber ? null : release)}
              />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
