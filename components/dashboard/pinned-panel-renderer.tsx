"use client";

import { DEPLOYED_STATUSES, isClosedIssue } from "@/components/client/issues.types";
import type { ReactNode } from "react";
import { ProgressPieChart } from "@/components/client/progress-pie-chart";
import { SoftwareKPIs } from "@/components/roadmap/software-kpis";
import { RoadmapSkeleton } from "@/components/roadmap/roadmap-skeleton";
import { RoadmapTimeline } from "@/components/roadmap/roadmap-timeline";
import { MetricsPanel } from "@/components/metrics/metrics-panel";
import { TicketPanel, recentlyCreated, type TicketPanelSpec } from "@/components/build/build-ticket-panels";
import { PinButton } from "@/components/dashboard/pin-button";
import type { PinnablePanelId } from "@/lib/pinnable-panels";
import { useRoadmapData } from "@/hooks/use-roadmap-data";
import { cn } from "@/lib/utils";

const PRIORITY_RANK: Record<string, number> = {
  Urgent: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

// Closest-to-done first (Done itself is excluded — handled separately so it
// always sinks to the very bottom regardless of priority). Reverse of the
// forward workflow order in STATUS_ORDER (issues.types.ts): Backlog →
// Planning → Business Review → Development → QA → UAT → Done.
const STATUS_RANK: Record<string, number> = {
  UAT: 5,
  QA: 4,
  Development: 3,
  "Business Review": 2,
  Planning: 1,
  Backlog: 0,
};

// The wrapper every panel branch below repeats identically: a relatively
// positioned container with the PinButton floated in its corner (skipped
// when the caller already reserves that space itself — see hidePinButton's
// docs on PinnedPanelRenderer), and content pushed down to clear it.
function PinnedPanelShell({
  panelId,
  hidePinButton,
  className,
  children,
}: Readonly<{
  panelId: PinnablePanelId;
  hidePinButton?: boolean;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <div className={cn("relative", className)}>
      {!hidePinButton && <PinButton panelId={panelId} />}
      <div className={hidePinButton ? "" : "pt-12"}>{children}</div>
    </div>
  );
}

export function PinnedPanelRenderer({
  panelId,
  slug,
  allIssues,
  selectedProjectIds,
  hidePinButton,
  ticketPanel,
  ticketSearch = "",
  readOnly = false,
}: Readonly<{
  panelId: PinnablePanelId;
  slug: string;
  allIssues: any[];
  selectedProjectIds?: Set<string>;
  /** A Build ticket panel: its tickets, already narrowed by the search
   * (dashboardTicketPanels, searchTicketPanels). */
  ticketPanel?: TicketPanelSpec;
  /** The Dashboard's one search over its Build ticket panels. */
  ticketSearch?: string;
  hidePinButton?: boolean;
  /** Stakeholder's view of the customer's Dashboard: no corner buttons, so
   * no room kept for them. */
  readOnly?: boolean;
}>) {
  const matchesSelectedProject = (i: any) =>
    !selectedProjectIds ||
    selectedProjectIds.size === 0 ||
    selectedProjectIds.has(i.project?.id);

  if (panelId === "progress_pie_chart") {
    const issues = allIssues.filter(matchesSelectedProject);
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <ProgressPieChart issuesData={issues} />
      </PinnedPanelShell>
    );
  }

  if (panelId === "software_kpis") {
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <SoftwareKPIs linearName={slug} />
      </PinnedPanelShell>
    );
  }

  if (panelId === "metrics_panel") {
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <MetricsPanel slug={slug} edgeToEdge layoutPage="dashboard" />
      </PinnedPanelShell>
    );
  }

  if (panelId === "roadmap_timeline") {
    return (
      <RoadmapTimelinePinned
        panelId={panelId}
        slug={slug}
        hidePinButton={hidePinButton}
      />
    );
  }

  if (ticketPanel) {
    // The drag / width / unpin buttons sit in its corner, level with its
    // title (SortablePinnedPanel's toolbarInside): room kept for the three.
    return (
      <TicketPanel
        page="dashboard"
        panel={ticketPanel}
        slug={slug}
        searchQuery={ticketSearch}
        reserveTopRight={readOnly ? undefined : 3}
      />
    );
  }

  return null;
}

function RoadmapTimelinePinned({
  panelId,
  slug,
  hidePinButton,
}: Readonly<{
  panelId: PinnablePanelId;
  slug: string;
  hidePinButton?: boolean;
}>) {
  const {
    milestones,
    projectNames,
    projectIdsByName,
    projectColorByName,
    projectStatusByName,
    projectTargetDateByName,
    cycles,
    hasMoreProjects,
    loadingMoreProjects,
    onLoadMoreProjects,
    completedPaging,
    upcomingPaging,
    isLoading,
  } = useRoadmapData(slug);
  if (isLoading) {
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <RoadmapSkeleton />
      </PinnedPanelShell>
    );
  }
  return (
    <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
      <RoadmapTimeline
        projectMilestones={milestones}
        allProjectNames={projectNames}
        projectIdsByName={projectIdsByName}
        projectColorByName={projectColorByName}
        projectStatusByName={projectStatusByName}
        projectTargetDateByName={projectTargetDateByName}
        cycles={cycles}
        slug={slug}
        hasMoreProjects={hasMoreProjects}
        loadingMoreProjects={loadingMoreProjects}
        onLoadMoreProjects={onLoadMoreProjects}
        completedPaging={completedPaging}
        upcomingPaging={upcomingPaging}
      />
    </PinnedPanelShell>
  );
}

const newestUpdatedFirst = (a: any, b: any) =>
  new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();

// Build's ticket panels from the Dashboard's issues, in Build's order, with
// the same filters and sorting as there. The page keeps the ones pinned and
// runs its one search over them.
export function dashboardTicketPanels(allIssues: any[], loading: boolean): TicketPanelSpec[] {
  const inStatus = (name: string) => allIssues.filter((i) => i.state?.name === name);
  const bugs = allIssues
    .filter(
      (i) =>
        (i.labels?.nodes ?? []).some((l: any) => l.name?.toLowerCase() === "bug") &&
        !isClosedIssue(i),
    )
    .sort((a, b) => {
      const rankA = PRIORITY_RANK[a.priorityLabel] ?? 0;
      const rankB = PRIORITY_RANK[b.priorityLabel] ?? 0;
      if (rankA !== rankB) {
        return rankB - rankA;
      }
      const statusRankA = STATUS_RANK[a.state?.name ?? ""] ?? -1;
      const statusRankB = STATUS_RANK[b.state?.name ?? ""] ?? -1;
      if (statusRankA !== statusRankB) {
        return statusRankB - statusRankA;
      }
      return new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime();
    });
  // Each id is also the key the panel's "View all" is saved under
  // (user_layout, "dashboard:<id>:all").
  return [
    { panelId: "bugs_list", title: "Bugs", issues: bugs, loading },
    { panelId: "build_product_decisions", title: "Clarification Needed", issues: inStatus("Business Review"), loading },
    { panelId: "build_acceptance_testing", title: "Acceptance Testing", issues: inStatus("UAT").sort(newestUpdatedFirst), loading },
    { panelId: "build_done", title: "Awaiting Deployment", issues: inStatus("Approved").sort(newestUpdatedFirst), loading },
    {
      panelId: "build_recently_created",
      title: "Recently Created",
      issues: recentlyCreated(allIssues),
      loading,
      skipDuplicatesWhileSearching: true,
    },
    {
      panelId: "build_deployed",
      title: "Deployed",
      issues: allIssues.filter((i) => DEPLOYED_STATUSES.includes(i.state?.name)).sort(
        (a, b) =>
          new Date(b.completedAt ?? b.updatedAt ?? 0).getTime() - new Date(a.completedAt ?? a.updatedAt ?? 0).getTime(),
      ),
      loading,
    },
    { panelId: "build_backlog", title: "Unscheduled", issues: inStatus("Backlog").sort(newestUpdatedFirst), loading },
  ];
}
