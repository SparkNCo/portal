"use client";

import { useId, useState } from "react";
import { AlertCircle, AlertTriangle, ExternalLink, Rocket } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { useReleases } from "@/hooks/use-releases";
import { useUser } from "context/UserContext";
import type { Release, ReleaseStatus, UnnumberedMilestone } from "@/lib/releases";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// Only the status text carries its color; the cards all look the same.
const STATUS: Record<ReleaseStatus, { label: string; text: string }> = {
  "past-due": { label: "Past due", text: "text-red-400" },
  ready: { label: "Ready to deploy", text: "text-green-400" },
  "in-progress": { label: "In progress", text: "text-yellow-300" },
  planned: { label: "Planned", text: "text-muted-foreground" },
  released: { label: "Released", text: "text-muted-foreground" },
};

// Dates come as YYYY-MM-DD: read as that day here, not as UTC midnight.
function formatDay(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year!, month! - 1, day!).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function ReleaseCard({ release, selected, onClick }: Readonly<{ release: Release; selected: boolean; onClick: () => void }>) {
  const status = STATUS[release.status];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-pressed={selected}
          className={cn(
            // relative: keeps its sr-only text inside the scrolling row.
            "relative flex w-48 shrink-0 flex-col gap-1 rounded-lg border border-surface-line bg-surface-raised p-3 text-left",
            // Hover: a bit brighter and lifted.
            "transition duration-200 hover:bg-[hsl(0_0%_18%)] hover:shadow-lg hover:shadow-black/40 motion-safe:hover:-translate-y-1",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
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
          <span className="flex items-center gap-1.5 smalltext text-muted-foreground">
            {release.targetDate ? formatDay(release.targetDate) : "No date"}
            {release.datesDiffer && (
              // The card's tooltip explains it.
              <span className="inline-flex">
                <AlertCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="sr-only">Dates differ, latest shown</span>
              </span>
            )}
          </span>
          <span className="smalltext text-muted-foreground tabular-nums">
            {release.total === 0 ? "No tickets" : `${release.closed} of ${release.total} done`}
          </span>
          {release.projectNames.length > 0 && (
            <span className="smalltext truncate text-muted-foreground">
              {release.projectNames.join(", ")}
            </span>
          )}
        </button>
      </TooltipTrigger>
      {/* Its milestones, and why the dates may not match: the project's own
          colors, and 16px so it can be read. */}
      <TooltipContent
        side="bottom"
        align="start"
        className="max-w-sm rounded-lg border border-surface-line bg-surface-raised px-3 py-2 smalltext text-foreground shadow-lg shadow-black/40"
      >
        {release.datesDiffer && (
          <p className="mb-1.5 flex items-center gap-1.5 font-medium text-primary">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Dates differ, latest shown
          </p>
        )}
        <ul className="space-y-1">
          {release.milestones.map((m) => (
            <li key={m.id}>
              <span className="font-medium">{m.name}</span>
              <span className="text-muted-foreground">
                {[m.projectName, m.targetDate ? formatDay(m.targetDate) : "No date"]
                  .filter(Boolean)
                  .map((part) => ` · ${part}`)
                  .join("")}
              </span>
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

function systemName(url: string): string {
  return url.includes("linear.app") ? "Linear" : "Jira";
}

// For admins: the milestones that aren't in any card because their title
// doesn't start with a release number. They're renamed in the ticket system.
function UnnumberedWarning({ milestones }: Readonly<{ milestones: UnnumberedMilestone[] }>) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const several = milestones.length > 1;
  return (
    <div className="mb-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 smalltext">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-[5px] h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0">
          {several
            ? `${milestones.length} releases have no number, so they don't show here.`
            : "1 release has no number, so it doesn't show here."}{" "}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={listId}
            className="font-medium text-primary hover:underline"
          >
            {open ? "Hide" : "View"}
          </button>
        </p>
      </div>
      <ul id={listId} hidden={!open} className="mt-2 max-h-60 space-y-1 overflow-y-auto custom-scrollbar">
        {milestones.map((m) => (
          <li key={m.id} className="flex flex-wrap items-baseline gap-x-2 break-words">
            <span className="min-w-0 font-medium text-foreground">{m.name}</span>
            {m.projectName && <span className="text-muted-foreground">{m.projectName}</span>}
            {m.url && (
              <a
                href={m.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${m.name} in ${systemName(m.url)}`}
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                Open in {systemName(m.url)}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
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
  const { profile } = useUser();
  const { releases, unnumbered, query } = useReleases(slug);
  // Only Spark & Co can rename them: admins and our own developers, not the
  // ones a customer added ("internal", External to admins) nor clients.
  const canRename =
    profile?.role === "admin" || (profile?.role === "developer" && profile.developerType !== "internal");
  const toNumber = canRename ? unnumbered : [];
  const [showPast, setShowPast] = useState(false);

  // Nothing to show once we know there are none.
  if (!query.isLoading && !query.isError && releases.length === 0 && toNumber.length === 0) return null;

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
        {!query.isLoading && !query.isError && toNumber.length > 0 && <UnnumberedWarning milestones={toNumber} />}
        {!query.isLoading && !query.isError && shown.length === 0 && (
          <p className="smalltext text-muted-foreground">No upcoming releases.</p>
        )}
        {shown.length > 0 && (
          // Room around them for the focus and selection rings, and the hover lift.
          <TooltipProvider delayDuration={200}>
            <div className="-m-1 -mt-2 flex gap-3 overflow-x-auto p-1 pb-3 pt-2 custom-scrollbar">
              {shown.map((release) => (
                <ReleaseCard
                  key={release.number}
                  release={release}
                  selected={release.number === selectedNumber}
                  onClick={() => onSelect(release.number === selectedNumber ? null : release)}
                />
              ))}
            </div>
          </TooltipProvider>
        )}
      </CardContent>
    </Card>
  );
}
