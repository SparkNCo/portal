"use client";

import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { TimelineHeader, TimelineBucketsHeader } from "./TimelineHeader";
import type { TimeBucket } from "./TimelineHeader";
import { ProjectRow } from "./ProjectRow";
import type { CycleSelection } from "./ProjectRow";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { EditIssueModal } from "@/components/build/edit-issue-modal";
import { useStoredChoice } from "@/hooks/use-stored-choice";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import type { FilterState, Issue, IssueViewMode } from "@/components/client/issues.types";
import { API_JSON_HEADERS } from "@/lib/api-headers";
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

function toIssue(issue: any): Issue {
  return {
    id: issue.id,
    branchName: issue.identifier ?? issue.id,
    title: issue.title ?? "Untitled",
    priorityLabel: issue.priorityLabel ?? "Low",
    state: issue.state,
    description: issue.description ?? null,
    // The roadmap's queries don't ask for label ids; cards tell them apart by it.
    labels: issue.labels && {
      nodes: (issue.labels.nodes ?? []).map((l: any) => ({ ...l, id: l.id ?? l.name })),
    },
    estimate: issue.estimate ?? null,
    createdAt: issue.createdAt,
    dueDate: issue.dueDate ?? null,
    completedAt: issue.completedAt ?? null,
  };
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
}: RoadmapTimelineProps) {
  const queryClient = useQueryClient();
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});
  const [showCompleted, setShowCompleted] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [selection, setSelection] = useState<CycleSelection | null>(null);
  const [editingIssue, setEditingIssue] = useState<Issue | null>(null);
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

  // A milestone only ever shows a colored block on the timeline when it has
  // at least one issue assigned to a cycle — otherwise every bucket renders
  // empty for it regardless of which window is showing. Those milestones
  // are dropped from the list entirely rather than shown as a permanently
  // blank row, but the project itself always stays — even if every one of
  // its milestones gets filtered out, it still renders with "0 releases"
  // (see ProjectRow's milestoneCount, which counts this filtered list).
  const sortedProjectEntries = useMemo(
    () =>
      Object.entries(groupedMilestones)
        .map(
          ([projectName, milestones]) =>
            [
              projectName,
              milestones.filter((m) =>
                (m.issues?.nodes ?? []).some((issue: any) => !!issue?.cycle?.id),
              ),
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

  const selectedBucket = useMemo(
    () => (selection ? buckets.find((b) => b.key === selection.cycleKey) ?? null : null),
    [selection, buckets],
  );

  // Builds the query for GET /roadmap: a specific cycle when one was
  // clicked, or — when a project/milestone was clicked directly — every
  // issue under it with no cycle restriction at all (the edge function
  // branches on cycleId's absence to fetch that way, and milestoneId takes
  // priority over projectId there since a milestone already implies one
  // project). Milestone is always forwarded to the network — it used to be a
  // client-side filter over the project's own (paginated, first: 25) fetch,
  // but that silently showed "no issues" for any milestone whose issues
  // hadn't happened to load onto that first page yet. A dedicated
  // milestone-scoped Linear query doesn't have that gap.
  function buildIssuesParams(sel: CycleSelection, after?: string | null) {
    const params = new URLSearchParams();
    if (sel.cycleKey) params.set("cycleId", sel.cycleKey);
    if (sel.milestoneId) params.set("milestoneId", sel.milestoneId);
    if (sel.projectId) params.set("projectId", sel.projectId);
    if (after) params.set("after", after);
    return params;
  }

  // Fetches the real, complete set of issues in the clicked cycle/milestone
  // (or, with neither selected, the whole project) directly from Linear
  // (team-wide) rather than pooling whatever happened to already be loaded
  // via project milestones. Under the "roadmap" key on purpose: a status or
  // priority change in the ticket modals refreshes every query under it, so
  // these cards show the change without reloading the page.
  const cycleIssuesQuery = useInfiniteQuery({
    queryKey: [
      "roadmap",
      slug,
      "issues",
      selection?.cycleKey ?? null,
      selection?.projectId ?? null,
      selection?.milestoneId ?? null,
    ],
    queryFn: async ({ pageParam }) => {
      const params = buildIssuesParams(selection!, pageParam);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`,
        { headers: API_JSON_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch cycle issues");
      return res.json();
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: any) =>
      lastPage?.pageInfo?.hasNextPage ? (lastPage.pageInfo.endCursor ?? null) : null,
    enabled: !!selection,
  });
  const cycleIssues: Issue[] = useMemo(
    () => (cycleIssuesQuery.data?.pages ?? []).flatMap((page: any) => (page?.nodes ?? []).map(toIssue)),
    [cycleIssuesQuery.data],
  );

  // A different selection starts without the previous one's filters (a
  // refresh of the same one keeps them). The search is the ticket panel's
  // own, cleared by its key.
  useEffect(() => {
    setStatusFilters([]);
    setPriorityFilters([]);
  }, [selection?.cycleKey, selection?.projectId, selection?.milestoneId]);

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
  if (selection) {
    if (selectedBucket) {
      const start = selectedBucket.start.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const end = selectedBucket.end.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      selectionTitle = `${selectedBucket.label} · ${start} – ${end}`;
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
    selectionSubtitle += ` · opened from ${selection.projectName}`;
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
        buckets={buckets}
        expanded={!!expandedProjects[projectName]}
        onToggle={() =>
          setExpandedProjects((p) => ({
            ...p,
            [projectName]: !p[projectName],
          }))
        }
        selection={selection}
        onCycleSelect={(next) => setSelection(next)}
        onCloseIssues={() => setSelection(null)}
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
        />

        <CardContent className="overflow-x-auto px-2 sm:px-6">
          <div className="min-w-0 sm:min-w-[560px]">
            {allBuckets.length === 0 ? (
              <p className="py-6 text-center smalltext text-muted-foreground">
                No cycles found for this team.
              </p>
            ) : (
              <>
                <TimelineBucketsHeader buckets={buckets} />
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
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-success" />
                    Completed
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#fb923c]/50" />
                    In Progress
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#2dd4bf]/50" />
                    Next
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#60a5fa]/50" />
                    Planned
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#fde047]/50" />
                    Unstarted
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-destructive/50" />
                    Overdue
                  </span>
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* The Developer page's ticket panel, with the tickets of what was
          clicked on the timeline. Keyed by it: another selection starts with
          an empty search and no ticket open. */}
      {selection && (
        <div
          key={`${selection.cycleKey ?? ""}|${selection.projectId ?? ""}|${selection.milestoneId ?? ""}`}
          className="relative"
        >
          <button
            type="button"
            onClick={() => setSelection(null)}
            className="absolute top-[15px] right-3 z-10 rounded-md p-1.5 text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Close cycle details"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
          <PriorityTasks
            loading={cycleIssuesQuery.isLoading}
            issuesData={filteredIssues}
            filterState={cycleIssuesFilterState}
            onEditIssue={setEditingIssue}
            title={selectionTitle}
            icon={CalendarRange}
            subtitle={selectionSubtitle}
            slug={slug}
            showDates
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            expanded={showAll.expanded}
            onExpandedChange={showAll.set}
            reserveTopRight={1}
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
      {editingIssue && (
        <EditIssueModal
          issue={editingIssue}
          slug={slug}
          onClose={() => setEditingIssue(null)}
          onSaved={() => queryClient.invalidateQueries({ queryKey: ["roadmap", slug] })}
        />
      )}
    </div>
  );
}
