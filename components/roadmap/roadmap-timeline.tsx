"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { TimelineHeader, TimelineBucketsHeader, cycleName } from "./TimelineHeader";
import type { TimeBucket } from "./TimelineHeader";
import { ProjectRow } from "./ProjectRow";
import type { CycleSelection } from "./ProjectRow";
import { RoadmapFilterChips, cycleOnly, releaseFilterLabel, withCycle, withRelease } from "./roadmap-filters";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { useProjectCycles } from "@/hooks/use-project-cycles";
import { useRoadmapIssues } from "@/hooks/use-roadmap-issues";
import { byMilestoneTargetDate } from "@/lib/releases";
import { useStoredChoice } from "@/hooks/use-stored-choice";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import type { FilterState, IssueViewMode } from "@/components/client/issues.types";
import { smoothScrollTo } from "@/lib/smooth-scroll";
import type { Release } from "@/lib/releases";
import type { ProjectGroupPaging } from "@/hooks/use-roadmap-data";
import { CalendarRange, ChevronDown, ChevronRight, X } from "lucide-react";

export type MilestoneStatus =
  | "completed"
  | "done"
  | "in-progress"
  | "planned"
  | "overdue"
  | "unstarted"
  | "next";

export type Milestone = {
  id: string;
  createdAt: string;
  currentProgress: {
    scopeCount: number;
    scopeEstimate: number;
    unstartedEstimate: number;
    unstartedIssueCount: number;
  };
  description: string | null;
  issues: {
    nodes: any[];
    pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  };
  name: string;
  progress: number;
  progressHistory: any[];
  projectName: string;
  status: MilestoneStatus;
  targetDate: string;
};

export type RawCycle = {
  id: string;
  number: number | null;
  name: string | null;
  startsAt: string;
  endsAt: string;
  isActive?: boolean;
};

type RoadmapTimelineProps = {
  projectMilestones?: Milestone[];
  allProjectNames?: string[];
  // Maps project name -> Linear project id, so clicking a cycle can filter
  // the issues panel down to just that project (and milestone, when the
  // click came from a milestone row) instead of every issue in the cycle.
  projectIdsByName?: Record<string, string>;
  // Maps project name -> the hex color of that project's current Linear
  // status (Project.status.color) — colors the little circle on each
  // project row instead of a generic icon.
  projectColorByName?: Record<string, string>;
  // Maps project name -> that project's current Linear status *name* (e.g.
  // "In Production", "Backlog") — used to tuck finished/not-started
  // projects behind a collapsed "Completed"/"Upcoming" divider instead of
  // cluttering the default view alongside active work.
  projectStatusByName?: Record<string, string>;
  // Maps project name -> the project's own Linear targetDate (ISO string, or
  // null if unset) — sorts the project list, replacing the old "most
  // milestones first" order.
  projectTargetDateByName?: Record<string, string | null>;
  cycles?: RawCycle[];
  slug?: string;
  hasMoreProjects?: boolean;
  loadingMoreProjects?: boolean;
  onLoadMoreProjects?: () => void;
  // Completed/Upcoming are fetched as their own paginated calls (see
  // useRoadmapData), so each divider has its own "Load more".
  completedPaging?: ProjectGroupPaging;
  upcomingPaging?: ProjectGroupPaging;
  // Extra classes for the card header (e.g. right padding, so buttons a
  // page puts in the card's top-right corner don't cover anything).
  headerClassName?: string;
  // Next to the cycle arrows, in the same group (Monitor's pin).
  headerButtons?: React.ReactNode;
  // What's selected, when the page keeps it: the timeline then only selects
  // (e.g. the Developer page, which filters its own tickets by it) and shows
  // no ticket panel of its own. `keepRelease`: the pick adds to the page's
  // release card instead of replacing it.
  selection?: CycleSelection | null;
  onSelectionChange?: (selection: CycleSelection | null, keepRelease: boolean) => void;
  // A release picked on the page (Monitor's release cards): the ticket panel
  // lists its tickets, narrowed by what's picked on the timeline.
  release?: Release | null;
  onReleaseClose?: () => void;
};

function LoadMoreProjectsButton({
  onClick,
  loading,
}: Readonly<{ onClick?: () => void; loading: boolean }>) {
  return (
    <div className="flex justify-center mt-3">
      <Button
        type="button"
        size="sm"
        onClick={onClick}
        disabled={loading}
        className="bg-primary text-primary-foreground hover:bg-primary/90"
      >
        {loading ? "Loading..." : "Load more projects"}
      </Button>
    </div>
  );
}

// Low -> High escalates through the orange family (lightest to most
// intense/red-leaning); Urgent stays destructive red as the tier beyond High.
const priorityColors: Record<string, string> = {
  Urgent: "bg-destructive/20 text-destructive border-destructive/30",
  High: "bg-chart-1/20 text-chart-1 border-chart-1/30",
  Medium: "bg-primary/20 text-primary border-primary/30",
  Low: "bg-chart-5/20 text-chart-5 border-chart-5/30",
  "No priority": "bg-card text-card-foreground border-muted",
};

const stateColors: Record<string, string> = {
  "needs-input": "bg-chart-1/20 text-chart-1",
  Backlog: "bg-card text-card-foreground",
  Todo: "bg-slate-500/20 text-slate-600",
  "In Progress": "bg-warning/20 text-warning",
  "In Review": "bg-blue-500/20 text-blue-600",
  Blocked: "bg-destructive/20 text-destructive",
  "Not Started": "bg-card text-card-foreground",
  Canceled: "bg-destructive/20 text-destructive",
  Cancelled: "bg-destructive/20 text-destructive",
  waiting: "bg-card text-card-foreground",
  Done: "bg-success/20 text-success",
  Completed: "bg-success/20 text-success",
  QA: "bg-blue-700/20 text-blue-700",
  "Business Review": "bg-orange-500/20 text-orange-600",
  Development: "bg-orange-500/20 text-orange-600",
  UAT: "bg-teal-500/20 text-teal-600",
  Planning: "bg-yellow-500/20 text-yellow-600",
};

// The status/priority filter buttons in "All issues in this cycle" used to
// order themselves by whatever order the API happened to return issues in —
// reusing these color maps' own key order (severity for priority, rough
// workflow order for status) instead gives a stable, predictable order that
// also matches the sequence already implied by their colors elsewhere.
const priorityOrder = Object.keys(priorityColors);
const stateOrder = Object.keys(stateColors);

function sortByFixedOrder<T extends string>(items: T[], order: string[]): T[] {
  return [...items].sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    return (ai === -1 ? order.length : ai) - (bi === -1 ? order.length : bi);
  });
}

// Under the timeline: what each color means. The flex gap spaces each dot
// and its label.
const LEGEND: { label: string; dot: string }[] = [
  { label: "Project has tickets", dot: "bg-card/90" },
  { label: "Completed", dot: "bg-success" },
  { label: "In Progress", dot: "bg-[#fb923c]/50" },
  { label: "Next", dot: "bg-[#2dd4bf]/50" },
  { label: "Planned", dot: "bg-[#60a5fa]/50" },
  { label: "Unstarted", dot: "bg-[#fde047]/50" },
  { label: "Overdue", dot: "bg-destructive/50" },
];

export function RoadmapTimeline({
  projectMilestones = [],
  allProjectNames = [],
  projectIdsByName = {},
  cycles: rawCycles = [],
  projectColorByName = {},
  projectStatusByName = {},
  projectTargetDateByName = {},
  slug = "",
  hasMoreProjects = false,
  loadingMoreProjects = false,
  onLoadMoreProjects,
  completedPaging,
  upcomingPaging,
  headerClassName,
  headerButtons,
  selection: controlledSelection,
  onSelectionChange,
  release = null,
  onReleaseClose,
}: RoadmapTimelineProps) {
  // Shown again with something already selected (minimized meanwhile): its
  // project starts open, so the selected release is in sight.
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() =>
    controlledSelection ? { [controlledSelection.projectName]: true } : {},
  );
  const [showCompleted, setShowCompleted] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [ownSelection, setOwnSelection] = useState<CycleSelection | null>(null);
  const isControlled = !!onSelectionChange;
  const selection = isControlled ? (controlledSelection ?? null) : ownSelection;
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [priorityFilters, setPriorityFilters] = useState<string[]>([]);
  // Remembered in this browser; a grid by default.
  const [viewMode, setViewMode] = useStoredChoice<IssueViewMode>("roadmap-tickets-view", "grid", [
    "grid",
    "board",
    "list",
  ]);
  // "View all" kept per user (portal.user_layout).
  const showAll = usePanelShowAll("monitor", "roadmap_issues");

  // Every project in an initiative typically shares one team, so cycles from
  // all of them are pooled into a single deduped, chronological list.
  const allBuckets = useMemo(() => {
    const byId = new Map<string, TimeBucket>();
    for (const c of rawCycles) {
      if (!c?.id || !c.startsAt || !c.endsAt || byId.has(c.id)) continue;
      byId.set(c.id, {
        key: c.id,
        label: c.number != null ? `#${c.number}` : (c.name ?? "Cycle"),
        start: new Date(c.startsAt),
        end: new Date(c.endsAt),
        isActive: !!c.isActive,
      });
    }
    return Array.from(byId.values()).sort(
      (a, b) => a.start.getTime() - b.start.getTime(),
    );
  }, [rawCycles]);

  // A cycle adds to what's already picked (keepRelease: the release card too);
  // a project or a release of the timeline starts over.
  const setSelection = (next: CycleSelection | null, keepRelease = false) => {
    const label = next?.cycleKey ? allBuckets.find((b) => b.key === next.cycleKey)?.label : undefined;
    const selected = next && { ...next, cycleLabel: label ? cycleName(label) : next.cycleLabel };
    if (onSelectionChange) {
      onSelectionChange(selected, keepRelease);
      return;
    }
    setOwnSelection(selected);
    if (!keepRelease) onReleaseClose?.();
  };

  const WINDOW_SIZE = 5; // 2 before + current + 2 after

  // Defaults to centering on the active cycle (2 before, current, 2 after);
  // the arrows shift this window across the rest of the fetched history.
  const [windowStart, setWindowStart] = useState<number | null>(null);

  useEffect(() => {
    if (allBuckets.length === 0) return;
    const activeIndex = allBuckets.findIndex((b) => b.isActive);
    const center = activeIndex >= 0 ? activeIndex : allBuckets.length - 1;
    const start = Math.max(0, Math.min(center - 2, allBuckets.length - WINDOW_SIZE));
    setWindowStart(start);
    // Only re-center when the underlying cycle list itself changes — not on
    // every render, which would fight the arrow buttons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawCycles]);

  const effectiveWindowStart = windowStart ?? 0;
  const buckets = useMemo(
    () => allBuckets.slice(effectiveWindowStart, effectiveWindowStart + WINDOW_SIZE),
    [allBuckets, effectiveWindowStart],
  );
  const canGoBack = effectiveWindowStart > 0;
  const canGoForward = effectiveWindowStart + WINDOW_SIZE < allBuckets.length;

  // Seed every known project (even ones with zero milestones) so they still
  // render a row — projects only ever get into `projectMilestones` via a
  // milestone, so without this a project with no milestones yet would simply
  // never appear in the timeline at all.
  const groupedMilestones = useMemo(() => {
    const seeded: Record<string, Milestone[]> = {};
    for (const name of allProjectNames) {
      seeded[name] = [];
    }

    return projectMilestones.reduce((acc: Record<string, Milestone[]>, m) => {
      const key = m.projectName ?? "Unknown Project";
      acc[key] ??= [];
      acc[key].push(m);
      return acc;
    }, seeded);
  }, [projectMilestones, allProjectNames]);

  // A milestone shows a colored block on the timeline in the cycles its
  // issues are in; with none in a cycle, a dashed one in the cycle its target
  // date falls in (MilestoneRow). With neither it would be a permanently
  // blank row, so it's dropped from the list, but the project itself always
  // stays — even if every one of
  // its milestones gets filtered out, it still renders, with nothing to expand
  // into (see ProjectRow's isExpandable) but its own bars.
  const sortedProjectEntries = useMemo(
    () =>
      Object.entries(groupedMilestones)
        .map(
          ([projectName, milestones]) =>
            [
              projectName,
              milestones
                .filter(
                  (m) => !!m.targetDate || (m.issues?.nodes ?? []).some((issue: any) => !!issue?.cycle?.id),
                )
                // Its rows top to bottom by target date (SPA-753).
                .sort(byMilestoneTargetDate),
            ] as [string, Milestone[]],
        )
        // Soonest deadline first among projects that actually have milestones
        // showing — a project with 0 (every one filtered out above, or none
        // to begin with) has nothing to be urgent about, so those always
        // sink to the bottom regardless of their own targetDate. Within each
        // group, projects with no targetDate set sort last, and equal/missing
        // dates fall back to name for a stable order.
        .sort(([nameA, milestonesA], [nameB, milestonesB]) => {
          const emptyA = milestonesA.length === 0;
          const emptyB = milestonesB.length === 0;
          if (emptyA !== emptyB) return emptyA ? 1 : -1;

          const dateA = projectTargetDateByName[nameA];
          const dateB = projectTargetDateByName[nameB];
          if (dateA && dateB) {
            const diff = new Date(dateA).getTime() - new Date(dateB).getTime();
            if (diff !== 0) return diff;
          } else if (dateA || dateB) {
            return dateA ? -1 : 1;
          }
          return nameA.localeCompare(nameB);
        }),
    [groupedMilestones, projectTargetDateByName],
  );

  // Finished and not-yet-started projects are tucked behind collapsed
  // dividers rather than shown inline — a project's Linear status *name*
  // (not the same thing as a milestone's derived status above) decides
  // which bucket it falls into. Anything else (active/in-progress work)
  // stays in the default visible list, unchanged from before.
  const { activeEntries, completedEntries, upcomingEntries } = useMemo(() => {
    const active: typeof sortedProjectEntries = [];
    const completed: typeof sortedProjectEntries = [];
    const upcoming: typeof sortedProjectEntries = [];
    for (const entry of sortedProjectEntries) {
      const status = projectStatusByName[entry[0]];
      if (status === "In Production") completed.push(entry);
      else if (status === "Backlog") upcoming.push(entry);
      else active.push(entry);
    }
    return { activeEntries: active, completedEntries: completed, upcomingEntries: upcoming };
  }, [sortedProjectEntries, projectStatusByName]);

  // A cycle picked by its column header: added to what's picked, or every
  // ticket of the customer in it when nothing is. Again: taken out.
  const toggleCycle = (bucket: TimeBucket) =>
    setSelection(withCycle(selection, bucket.key === selection?.cycleKey ? null : bucket), true);

  // Among all of them: the arrows may have moved it out of sight.
  const selectedBucket = useMemo(
    () => (selection ? allBuckets.find((b) => b.key === selection.cycleKey) ?? null : null),
    [selection, allBuckets],
  );

  const cyclesByProjectId = useProjectCycles(
    slug,
    Object.values(projectIdsByName),
    buckets.map((b) => b.key),
  );

  // What the ticket panel lists.
  const panelSelection = useMemo(() => withRelease(selection, release), [release, selection]);
  const panelRef = useRef<HTMLDivElement>(null);
  // Its milestones too: one project's picked from the card's list is a new
  // pick of the same release, and scrolls down again.
  const releaseKey = release ? `${release.number}|${release.milestoneIds.join(",")}` : null;
  useEffect(() => {
    if (!releaseKey) return;
    // The cycle stays: the release adds to it.
    setOwnSelection(cycleOnly);
    // The cards are at the top of the page and the tickets below the timeline.
    // 80px: under the sticky header.
    return panelRef.current ? smoothScrollTo(panelRef.current, 80) : undefined;
  }, [releaseKey]);

  // Not fetched here when the page shows the tickets itself.
  const { issues: cycleIssues, query: cycleIssuesQuery } = useRoadmapIssues(
    slug,
    isControlled ? null : panelSelection,
  );

  // The status and priority filters stay while the selection changes, and go
  // when the panel closes (like its search, which is the panel's own).
  const panelOpen = !!panelSelection;
  useEffect(() => {
    if (panelOpen) return;
    setStatusFilters([]);
    setPriorityFilters([]);
  }, [panelOpen]);

  const availableStatuses = useMemo(
    () =>
      sortByFixedOrder(
        Array.from(new Set(cycleIssues.map((i) => i.state?.name).filter((s) => !!s))) as string[],
        stateOrder,
      ),
    [cycleIssues],
  );
  const availablePriorities = useMemo(
    () =>
      sortByFixedOrder(
        Array.from(new Set<string>(cycleIssues.map((i) => i.priorityLabel).filter(Boolean))),
        priorityOrder,
      ),
    [cycleIssues],
  );

  // The ticket panel's texts: what was clicked on the timeline.
  let selectionTitle = "";
  let selectionSubtitle = "";
  let selectionEmptyText = "";
  const cycleDates = (bucket: TimeBucket) => {
    const start = bucket.start.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const end = bucket.end.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    return `${start} – ${end}`;
  };
  if (release) {
    selectionTitle = releaseFilterLabel(release);
    selectionSubtitle = `Every issue in ${release.milestoneNames.join(", ")}`;
    selectionEmptyText = "No issues in this release.";
    if (selection) {
      selectionTitle = [selectionTitle, selection.projectName, selection.cycleLabel].filter(Boolean).join(" · ");
      selectionSubtitle = `Issues in ${release.milestoneNames.join(", ")}`;
      if (selectedBucket) selectionSubtitle += `, in this cycle (${cycleDates(selectedBucket)})`;
      selectionEmptyText = "No issues in this release match the roadmap filters.";
    }
  } else if (selection) {
    if (selectedBucket) {
      selectionTitle = `${selectedBucket.label} · ${cycleDates(selectedBucket)}`;
      selectionSubtitle = "All issues in this cycle";
      selectionEmptyText = "No issues in this cycle.";
    } else if (selection.milestoneName) {
      selectionTitle = selection.milestoneName;
      selectionSubtitle = "Every issue in this release, across all cycles";
      selectionEmptyText = "No issues in this release.";
    } else {
      selectionTitle = selection.projectName;
      selectionSubtitle = "Every issue in this project, across all cycles";
      selectionEmptyText = "No issues found.";
    }
    if (selection.projectName) {
      selectionSubtitle += ` · opened from ${selection.projectName}`;
    }
    if (selection.milestoneName) {
      selectionSubtitle += ` · ${selection.milestoneName}`;
    }
  }

  const filteredIssues = cycleIssues.filter(
    (issue) =>
      (statusFilters.length === 0 || statusFilters.includes(issue.state?.name ?? "")) &&
      (priorityFilters.length === 0 || priorityFilters.includes(issue.priorityLabel)),
  );

  const cycleIssuesFilterState: FilterState = {
    selectedStatuses: statusFilters,
    onlyActive: false,
    availableStatuses,
    hasCycles: false,
    onToggleStatus: (s: string) =>
      setStatusFilters((prev) =>
        prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
      ),
    onToggleActive: () => {},
    selectedPriorities: priorityFilters,
    availablePriorities,
    onTogglePriority: (p: string) =>
      setPriorityFilters((prev) =>
        prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
      ),
    onClearFilters: () => {
      setStatusFilters([]);
      setPriorityFilters([]);
    },
  };

  function renderProjectRow([projectName, milestones]: [string, Milestone[]]) {
    return (
      <ProjectRow
        key={projectName}
        projectName={projectName}
        projectId={projectIdsByName[projectName] ?? null}
        projectColor={projectColorByName[projectName]}
        milestones={milestones}
        cycleIds={cyclesByProjectId[projectIdsByName[projectName] ?? ""] ?? []}
        buckets={buckets}
        expanded={!!expandedProjects[projectName]}
        onToggle={() =>
          setExpandedProjects((p) => ({
            ...p,
            [projectName]: !p[projectName],
          }))
        }
        selection={selection}
        // A project's cycle narrows the release card picked; one of the
        // timeline's own releases replaces it.
        onCycleSelect={(next) => setSelection(next, !!next.cycleKey && !next.milestoneId)}
        onCloseIssues={() => setSelection(null, true)}
      />
    );
  }

  // A collapsed "Upcoming"/"Completed" divider. The count shows "N+" while
  // Linear still has more projects in that group to page in.
  function renderCollapsedGroup({
    label,
    entries,
    open,
    onToggleOpen,
    paging,
    className,
  }: {
    label: string;
    entries: [string, Milestone[]][];
    open: boolean;
    onToggleOpen: () => void;
    paging?: ProjectGroupPaging;
    className: string;
  }) {
    if (entries.length === 0) return null;
    return (
      <div className={className}>
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex w-full items-center gap-1.5 py-2 smalltext font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          {label}
          <span className="smalltext font-normal text-muted-foreground/70">
            ({entries.length}
            {paging?.hasMore ? "+" : ""})
          </span>
        </button>
        {open && entries.map(renderProjectRow)}
        {open && paging?.hasMore && (
          <LoadMoreProjectsButton onClick={paging.onLoadMore} loading={paging.loadingMore} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
        <TimelineHeader
          onPrev={() => setWindowStart((w) => Math.max(0, (w ?? 0) - 1))}
          onNext={() =>
            setWindowStart((w) =>
              Math.max(0, Math.min(allBuckets.length - WINDOW_SIZE, (w ?? 0) + 1)),
            )
          }
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          className={headerClassName}
          headerButtons={headerButtons}
        />

        <CardContent className="overflow-x-auto px-2 sm:px-6">
          <div className="min-w-0 sm:min-w-[560px]">
            {allBuckets.length === 0 ? (
              <p className="py-6 text-center smalltext text-muted-foreground">
                No cycles found for this team.
              </p>
            ) : (
              <>
                <TimelineBucketsHeader
                  buckets={buckets}
                  selectedKey={selection?.cycleKey ?? null}
                  onSelect={(key) => {
                    const bucket = buckets.find((b) => b.key === key);
                    if (bucket) toggleCycle(bucket);
                  }}
                />
                {activeEntries.map(renderProjectRow)}

                {hasMoreProjects && (
                  <LoadMoreProjectsButton
                    onClick={onLoadMoreProjects}
                    loading={loadingMoreProjects}
                  />
                )}

                {renderCollapsedGroup({
                  label: "Upcoming",
                  entries: upcomingEntries,
                  open: showUpcoming,
                  onToggleOpen: () => setShowUpcoming((v) => !v),
                  paging: upcomingPaging,
                  className: "mt-3",
                })}

                {renderCollapsedGroup({
                  label: "Completed",
                  entries: completedEntries,
                  open: showCompleted,
                  onToggleOpen: () => setShowCompleted((v) => !v),
                  paging: completedPaging,
                  className: "mt-1",
                })}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 pt-3 border-t border-border smalltext text-muted-foreground">
                  {LEGEND.map(({ label, dot }) => (
                    <span key={label} className="flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden="true" />
                      <span>{label}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* The Developer page's ticket panel, with the tickets of what was
          clicked on the timeline. Its search stays while that changes. */}
      {panelSelection && !isControlled && (
        <div ref={panelRef} className="relative">
          <button
            type="button"
            onClick={() => setSelection(null)}
            className="absolute top-[25px] right-3 z-10 rounded-md p-1.5 text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Close cycle details"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
          <PriorityTasks
            loading={cycleIssuesQuery.isLoading}
            issuesData={filteredIssues}
            filterState={cycleIssuesFilterState}
            title={selectionTitle}
            icon={CalendarRange}
            subtitle={selectionSubtitle}
            slug={slug}
            showDates
            showProject={!!release}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            expanded={showAll.expanded}
            onExpandedChange={showAll.set}
            reserveTopRight={1}
            headerAction={
              <RoadmapFilterChips
                selection={selection}
                release={release}
                onSelectionChange={(next) => setSelection(next, true)}
                onReleaseClear={() => onReleaseClose?.()}
                onClearAll={() => setSelection(null)}
              />
            }
            emptyState={
              cycleIssues.length === 0 ? (
                <p className="smalltext text-muted-foreground p-2">{selectionEmptyText}</p>
              ) : undefined
            }
            footer={
              cycleIssuesQuery.hasNextPage && (
                <div className="flex justify-center mt-3">
                  <button
                    type="button"
                    onClick={() => cycleIssuesQuery.fetchNextPage()}
                    disabled={cycleIssuesQuery.isFetching}
                    className="smalltext px-3 py-1.5 rounded-md border border-border bg-muted/40 text-muted-foreground hover:bg-muted disabled:opacity-50"
                  >
                    {cycleIssuesQuery.isFetchingNextPage ? "Loading..." : "Load more issues"}
                  </button>
                </div>
              )
            }
          />
        </div>
      )}
    </div>
  );
}
