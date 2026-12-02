"use client";

import { isClosedIssue } from "@/components/client/issues.types";
import type { ReactNode } from "react";
import { ProgressPieChart } from "@/components/client/progress-pie-chart";
import { SoftwareKPIs } from "@/components/roadmap/software-kpis";
import { RoadmapSkeleton } from "@/components/roadmap/roadmap-skeleton";
import { RoadmapTimeline } from "@/components/roadmap/roadmap-timeline";
import { MetricsPanel } from "@/components/metrics/metrics-panel";
import { BuildTicketPanels, recentlyCreated, type TicketPanelSpec } from "@/components/build/build-ticket-panels";
import { PinButton } from "@/components/dashboard/pin-button";
import type { PinnablePanelId } from "@/lib/pinnable-panels";
import { useRoadmapData } from "@/hooks/use-roadmap-data";
import { cn } from "@/lib/utils";

// Build's ticket panels, pinned together: on the Dashboard the drag / width
// / unpin buttons sit inside the group's corner, level with its search row,
// instead of on a strip above it (see SortablePinnedPanel's toolbarInside).
export const TICKET_PANEL_IDS = new Set<PinnablePanelId>(["build_tickets"]);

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
  issuesLoading = false,
  readOnly = false,
}: Readonly<{
  panelId: PinnablePanelId;
  slug: string;
  allIssues: any[];
  /** `allIssues` is still being fetched: ticket panels show placeholders. */
  issuesLoading?: boolean;
  selectedProjectIds?: Set<string>;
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

  if (panelId === "build_tickets") {
    return (
      <PinnedBuildTickets
        slug={slug}
        allIssues={allIssues.filter(matchesSelectedProject)}
        loading={issuesLoading}
        readOnly={readOnly}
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
// the same filters and sorting as there.
function PinnedBuildTickets({
  slug,
  allIssues,
  loading,
  readOnly,
}: Readonly<{
  slug: string;
  allIssues: any[];
  loading: boolean;
  readOnly: boolean;
}>) {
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
  // Ids kept from when each was pinned on its own: "View all" is still
  // saved under them (user_layout, "dashboard:<id>:all").
  const panels: TicketPanelSpec[] = [
    { panelId: "bugs_list", title: "Bugs", issues: bugs, loading },
    { panelId: "build_product_decisions", title: "Business Reviews", issues: inStatus("Business Review"), loading },
    { panelId: "build_acceptance_testing", title: "Acceptance Testing", issues: inStatus("UAT").sort(newestUpdatedFirst), loading },
    {
      panelId: "build_recently_created",
      title: "Recently Created",
      issues: recentlyCreated(allIssues),
      loading,
      skipDuplicatesWhileSearching: true,
    },
    { panelId: "build_backlog", title: "Refinement", issues: inStatus("Backlog").sort(newestUpdatedFirst), loading },
    { panelId: "build_done", title: "Awaiting Deployment", issues: inStatus("Approved").sort(newestUpdatedFirst), loading },
  ];

  return (
    // One frame around the group, so it's clear which panels its search
    // filters. 24px all round, like the panels inside it; the corner buttons
    // sit level with its search row (TOOLBAR_INSIDE_TOP), which leaves room.
    <div className="rounded-none border border-transparent p-6 sm:rounded-xl sm:border-surface-line">
      <BuildTicketPanels
        page="dashboard"
        slug={slug}
        panels={panels}
        // Phones: below the corner buttons; from sm: beside them.
        controlsClassName={readOnly ? undefined : "max-sm:pt-9 sm:pr-28"}
      />
    </div>
  );
}
