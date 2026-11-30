"use client";

import { isClosedIssue } from "@/components/client/issues.types";
import type { ReactNode } from "react";
import { ProgressPieChart } from "@/components/client/progress-pie-chart";
import { SoftwareKPIs } from "@/components/roadmap/software-kpis";
import { RoadmapSkeleton } from "@/components/roadmap/roadmap-skeleton";
import { RoadmapTimeline } from "@/components/roadmap/roadmap-timeline";
import { MetricsPanel } from "@/components/metrics/metrics-panel";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { TICKET_PANEL_ICONS } from "@/components/client/ticket-panel-icons";
import { PinButton } from "@/components/dashboard/pin-button";
import type { PinnablePanelId } from "@/lib/pinnable-panels";
import { useRoadmapData } from "@/hooks/use-roadmap-data";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import { cn } from "@/lib/utils";

const noopFilterState = {
  selectedStatuses: [],
  onlyActive: false,
  availableStatuses: [],
  hasCycles: false,
  onToggleStatus: () => {},
  onToggleActive: () => {},
  onClearFilters: () => {},
};

// Ticket panels: on the Dashboard their drag / width / unpin buttons sit
// inside the panel's corner, level with its title, instead of on a strip
// above it (see SortablePinnedPanel's toolbarInside). Charts and the other
// panels keep the strip, since they have controls of their own up there.
// They look as on their own page (Build, Bugs): one row of cards, with
// "View all" for every ticket in several rows — not a compact list.
export const TICKET_PANEL_IDS = new Set<PinnablePanelId>([
  "build_product_decisions",
  "build_acceptance_testing",
  "build_recently_created",
  "build_backlog",
  "build_done",
  "bugs_list",
]);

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
  onOpenChat,
  onEditIssue,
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
  onOpenChat?: (title: string) => void;
  onEditIssue?: (issue: any) => void;
  hidePinButton?: boolean;
  /** Stakeholder's view of the customer's Dashboard: no corner buttons, so
   * no room kept for them. */
  readOnly?: boolean;
}>) {
  // Ticket panels' "View all" (several rows), kept per user.
  const showAll = usePanelShowAll("dashboard", panelId);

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

  if (panelId === "build_product_decisions") {
    const issues = allIssues.filter(
      (i) => i.state?.name === "Business Review" && matchesSelectedProject(i),
    );
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <PriorityTasks
          loading={issuesLoading}
          issuesData={issues}
          filterState={noopFilterState}
          onOpenChat={onOpenChat ?? (() => {})}
          onEditIssue={onEditIssue}
          title="Business Review"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
    );
  }

  if (panelId === "build_acceptance_testing") {
    const issues = allIssues
      .filter((i) => i.state?.name === "UAT" && matchesSelectedProject(i))
      .sort(
        (a, b) =>
          new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
      );
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <PriorityTasks
          loading={issuesLoading}
          issuesData={issues}
          filterState={noopFilterState}
          onOpenChat={onOpenChat ?? (() => {})}
          onEditIssue={onEditIssue}
          title="Acceptance Testing"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
    );
  }

  if (panelId === "build_recently_created") {
    // Newest first, any status except finished ones (Done, Approved).
    const issues = allIssues
      .filter((i) => !isClosedIssue(i) && matchesSelectedProject(i))
      .sort(
        (a, b) =>
          new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime(),
      );
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <PriorityTasks
          loading={issuesLoading}
          issuesData={issues}
          filterState={noopFilterState}
          onOpenChat={onOpenChat ?? (() => {})}
          onEditIssue={onEditIssue}
          title="Recently Created"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
    );
  }

  // "Refinement": Backlog tickets, last updated first (id kept from when it
  // was called Backlog).
  if (panelId === "build_backlog") {
    const issues = allIssues
      .filter((i) => i.state?.name === "Backlog" && matchesSelectedProject(i))
      .sort(
        (a, b) =>
          new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
      );
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <PriorityTasks
          loading={issuesLoading}
          issuesData={issues}
          filterState={noopFilterState}
          onOpenChat={onOpenChat ?? (() => {})}
          onEditIssue={onEditIssue}
          title="Refinement"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
    );
  }

  // "Awaiting Deployment": Approved only (Done is deployed), last updated
  // first (id kept from when it also listed Done tickets).
  if (panelId === "build_done") {
    const issues = allIssues
      .filter((i) => i.state?.name === "Approved" && matchesSelectedProject(i))
      .sort(
        (a, b) =>
          new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
      );
    return (
      <PinnedPanelShell panelId={panelId} hidePinButton={hidePinButton}>
        <PriorityTasks
          loading={issuesLoading}
          issuesData={issues}
          filterState={noopFilterState}
          onOpenChat={onOpenChat ?? (() => {})}
          onEditIssue={onEditIssue}
          title="Awaiting Deployment"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
    );
  }

  if (panelId === "bugs_list") {
    const bugs = allIssues
      .filter(
        (i) =>
          (i.labels?.nodes ?? []).some((l: any) => l.name?.toLowerCase() === "bug") &&
          !isClosedIssue(i),
      )
      .sort((a, b) => {
        const rankA = PRIORITY_RANK[a.priorityLabel] ?? 0;
        const rankB = PRIORITY_RANK[b.priorityLabel] ?? 0;
        if (rankA !== rankB) return rankB - rankA;

        const statusRankA = STATUS_RANK[a.state?.name ?? ""] ?? -1;
        const statusRankB = STATUS_RANK[b.state?.name ?? ""] ?? -1;
        if (statusRankA !== statusRankB) return statusRankB - statusRankA;

        return (
          new Date(a.createdAt ?? 0).getTime() -
          new Date(b.createdAt ?? 0).getTime()
        );
      });

    return (
      <PinnedPanelShell
        panelId={panelId}
        hidePinButton={hidePinButton}
        className="w-full max-w-full overflow-hidden"
      >
        <PriorityTasks
          loading={issuesLoading}
          issuesData={bugs}
          filterState={noopFilterState}
          onOpenChat={() => {}}
          onEditIssue={onEditIssue}
          title="Bugs"
          slug={slug}
          viewMode="row"
          icon={TICKET_PANEL_ICONS[panelId]}
          expanded={showAll.expanded}
          onExpandedChange={showAll.set}
          lightCard
          reserveTopRight={hidePinButton && !readOnly ? 3 : undefined}
        />
      </PinnedPanelShell>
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
