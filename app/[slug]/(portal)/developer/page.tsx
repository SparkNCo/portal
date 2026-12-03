"use client";

import { Header } from "@/components/headerDashboard";
import { QuickLinks } from "@/components/developer/quick-links";
import { ToolShortcuts } from "@/components/developer/tool-shortcuts";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { CreateIssue } from "@/components/shared/create-issue";
import { PolicyApprovalModal } from "@/components/ui/PolicyApprovalModal";
import { LogHoursModal } from "@/components/developer/log-hours-modal";
import { MyHoursModal } from "@/components/developer/my-hours-modal";
import { Button } from "@/components/components/ui/button";
import { Clock, History, RefreshCw, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useUser } from "context/UserContext";
import { useSelectedProject } from "@/lib/selected-project-context";
import { pickDeveloperProject } from "@/lib/developer-routes";
import { useParams } from "next/navigation";
import { safeDecodeURIComponent } from "@/lib/utils";
import { smoothScrollTo } from "@/lib/smooth-scroll";
import { AskProject } from "@/components/dashboard/ask-project";
import { useState, useEffect, useRef, Suspense } from "react";
import { IssueDetailModal } from "@/components/client/priority-tasks";
import { DeveloperRoadmap } from "@/components/developer/developer-roadmap";
import { ReleaseCards } from "@/components/roadmap/release-cards";
import type { CycleSelection } from "@/components/roadmap/ProjectRow";
import { useRoadmapIssues } from "@/hooks/use-roadmap-issues";
import { useStoredChoice } from "@/hooks/use-stored-choice";
import { useIssueDeepLink, useDeepLinkedIssueFallback, matchesIssueRef } from "@/hooks/use-issue-deep-link";
import { fetchIssues, fetchPoliciesStatus } from "../dashboard/page";
import type { IssueViewMode } from "@/components/client/issues.types";
import { isClosedIssue } from "@/components/client/issues.types";

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

const NO_CYCLE_LABEL = "No cycle";

// Reads a ticket link's params (useIssueDeepLink), which needs a Suspense
// boundary around it.
export default function DeveloperDashboard() {
  return (
    <Suspense fallback={null}>
      <DeveloperDashboardContent />
    </Suspense>
  );
}

function DeveloperDashboardContent() {
  const { profile } = useUser();
  const queryClient = useQueryClient();
  const { selectedProject: selectedProjectFromSidebar } = useSelectedProject();
  const { slug: rawUrlSlug } = useParams<{ slug?: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : null;
  const userId = profile?.id;
  const notionUrl = "https://www.notion.so/YOUR_POLICIES";
  const [showPoliciesModal, setShowPoliciesModal] = useState(false);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedCycles, setSelectedCycles] = useState<string[]>([]);
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<"updated" | "priority">("updated");
  // Remembered in this browser; a grid by default.
  const [viewMode, setViewMode] = useStoredChoice<IssueViewMode>(
    "developer-tickets-view",
    "grid",
    ["grid", "board", "list"],
  );
  const [showLogHours, setShowLogHours] = useState(false);
  const [showMyHours, setShowMyHours] = useState(false);

  // 🔹 Policies approval query
  const { data: policiesStatus } = useQuery<{ approved: boolean }, Error>({
    queryKey: ["policies-status", userId],
    queryFn: () => fetchPoliciesStatus(userId!),
    enabled: !!userId,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (policiesStatus && !policiesStatus.approved) {
      setShowPoliciesModal(true);
    }
  }, [policiesStatus]);

  const assignments: any[] = Array.isArray(profile?.assignment_id)
    ? (profile.assignment_id as any[])
    : [];

  // Each project: { clientName, linear_slug, allocation (weekly hours, for the
  // Log Hours vs. allocation comparison chart) }
  const projects = assignments
    .filter((a) => a.clientName)
    .map((a) => ({
      clientName: a.clientName as string,
      slug: (a.linear_slug ?? a.clientName) as string,
      allocation: (a.allocation ?? null) as number | null,
    }));

  // The initiative in the URL (/{slug}/developer); the sidebar's last pick
  // and then the first assignment only fill in if the URL's slug isn't one
  // of theirs. Issues are still fetched for every assignment (the hours
  // chart compares all of them), then filtered to this one.
  const selectedProject = pickDeveloperProject(profile, urlSlug, selectedProjectFromSidebar);

  const {
    data: issuesData,
    isLoading: issuesLoading,
    isFetching: issuesFetching,
    refetch: refetchIssues,
  } = useQuery({
    queryKey: ["linear-issues-developer", projects.map((p) => p.clientName)],
    queryFn: async () => {
      const results = await Promise.all(
        projects.map(async (p) => {
          const issues = await fetchIssues(p.clientName);
          return issues.map((i: any) => ({ ...i, _project: p.clientName }));
        }),
      );
      return results.flat();
    },
    enabled: projects.length > 0,
  });

  const allIssues: any[] = (issuesData ?? [])
    .filter((i: any) => !isClosedIssue(i));

  const availableStatuses = [...new Set(allIssues.map((i: any) => i?.state?.name).filter(Boolean))] as string[];
  // "Cycle N" labels of the cycles the listed tickets are in, newest first,
  // plus "No cycle" when some ticket isn't in one.
  const cycleOf = (i: any): string => (i.cycle?.number != null ? `Cycle ${i.cycle.number}` : NO_CYCLE_LABEL);
  const availablePriorities = [
    ...new Set(allIssues.map((i: any) => i.priorityLabel).filter(Boolean)),
  ] as string[];

  const initiativeIssues = selectedProject
    ? allIssues.filter((i: any) => i._project === selectedProject)
    : allIssues;

  // What's picked on the roadmap (a project, a release or a cycle of either)
  // or a release card above it filters the list. Tied to the initiative it was
  // picked in, so switching initiative drops it.
  const [roadmapPick, setRoadmapPick] = useState<{
    initiative: string;
    selection: CycleSelection;
    label: string;
    // Set when it's a release card.
    releaseNumber?: string;
  } | null>(null);
  const ticketsRef = useRef<HTMLDivElement>(null);
  const stopScrollRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopScrollRef.current?.(), []);

  const pickOnRoadmap = (
    initiative: string,
    selection: CycleSelection | null,
    label: string,
    releaseNumber?: string,
  ) => {
    setRoadmapPick(selection ? { initiative, selection, label, releaseNumber } : null);
    // Down to the tickets for a release or a cycle. Not for a whole project:
    // that click also opens its releases, which would go off screen.
    if (ticketsRef.current && (selection?.milestoneId || selection?.cycleKey || selection?.milestoneIds?.length)) {
      stopScrollRef.current?.();
      // 80px: under the sticky header.
      stopScrollRef.current = smoothScrollTo(ticketsRef.current, 80);
    }
  };
  const roadmapFilter = roadmapPick && roadmapPick.initiative === selectedProject ? roadmapPick : null;
  const roadmapIssues = useRoadmapIssues(selectedProject ?? "", roadmapFilter?.selection ?? null, true);

  // Its open tickets, as this page's own list has them (cycle, project, last
  // update). One that isn't in it (the list is capped) still shows.
  const initiativeIssueById = new Map(initiativeIssues.map((i: any) => [i.id, i]));
  const projectIssues: any[] = roadmapFilter
    ? roadmapIssues.issues
        .filter((i) => !isClosedIssue(i))
        .map((i) => initiativeIssueById.get(i.id) ?? { ...i, _project: selectedProject })
    : initiativeIssues;

  const PRIORITY_ORDER = ["Urgent", "High", "Medium", "Low", "No priority"];

  const statusFiltered = selectedStatuses.length > 0
    ? projectIssues.filter((i: any) => selectedStatuses.includes(i?.state?.name))
    : projectIssues;

  const availableCycles = [...new Set(projectIssues.map(cycleOf))].sort((a, b) => {
    if (a === NO_CYCLE_LABEL) return 1;
    if (b === NO_CYCLE_LABEL) return -1;
    return Number(b.replace(/\D/g, "")) - Number(a.replace(/\D/g, ""));
  });

  const cycleFiltered = selectedCycles.length > 0
    ? statusFiltered.filter((i: any) => selectedCycles.includes(cycleOf(i)))
    : statusFiltered;

  const priorityFiltered = selectedPriorities.length > 0
    ? cycleFiltered.filter((i: any) => selectedPriorities.includes(i.priorityLabel))
    : cycleFiltered;

  // A ticket link (?ticket=SPA-123&tab=…): developers have no Monitor, so a
  // copied link sends them here (see issueShareUrl). Opened from the list
  // when it's on screen, else looked up by number in this initiative.
  const { openIssueId, openIssueTab, clearDeepLink } = useIssueDeepLink();
  // "View all" kept per user (portal.user_layout).
  const showAll = usePanelShowAll("developer", "developer_tasks");

  // Nothing to list because of the roadmap, not of the other filters.
  let roadmapEmptyState: React.ReactNode;
  if (roadmapFilter && roadmapIssues.query.isError) {
    roadmapEmptyState = (
      <p className="smalltext text-destructive p-2">Couldn't load the tickets of {roadmapFilter.label}.</p>
    );
  } else if (roadmapFilter && projectIssues.length === 0) {
    roadmapEmptyState = (
      <p className="smalltext text-muted-foreground italic p-2">No open tickets in {roadmapFilter.label}.</p>
    );
  }

  const visibleIssues = [...priorityFiltered].sort((a: any, b: any) => {
    if (sortBy === "priority")
      return PRIORITY_ORDER.indexOf(a.priorityLabel) - PRIORITY_ORDER.indexOf(b.priorityLabel);
    // default: last updated
    return new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();
  });

  // Not in the list on screen (filtered out, closed, another assignee…):
  // fetched by number for the initiative on screen.
  const deepLinkSlug = selectedProject ?? projects[0]?.clientName ?? "";
  const deepLinkFallback = useDeepLinkedIssueFallback({
    issueId: openIssueId,
    slug: deepLinkSlug,
    enabled: !!issuesData && !visibleIssues.some((i: any) => matchesIssueRef(i, openIssueId)),
    onUnavailable: clearDeepLink,
  });

  const filterState = {
    selectedStatuses,
    onlyActive: false,
    availableStatuses,
    hasCycles: false,
    onToggleStatus: (s: string) =>
      setSelectedStatuses((prev) =>
        prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
      ),
    onToggleActive: () => {},
    selectedCycles,
    availableCycles,
    onToggleCycle: (c: string) =>
      setSelectedCycles((prev) =>
        prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c],
      ),
    selectedPriorities,
    availablePriorities,
    onTogglePriority: (p: string) =>
      setSelectedPriorities((prev) =>
        prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
      ),
    onClearFilters: () => {
      setSelectedStatuses([]);
      setSelectedCycles([]);
      setSelectedPriorities([]);
    },
  };

  return (
    <div className="min-h-screen">
      <PolicyApprovalModal
        open={showPoliciesModal}
        userId={userId!}
        notionUrl={notionUrl}
        onApproved={() => setShowPoliciesModal(false)}
      />
      <Header
        title="Developer Dashboard"
        subtitle={`Welcome back, ${capitalize(profile?.firstName ?? profile?.userName ?? profile?.email ?? "Developer")}`}
        subtitleClassName="smalltext"
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              className="smalltext"
              onClick={() => setShowMyHours(true)}
            >
              <History className="h-4 w-4" />
              <span className="hidden sm:inline">My Hours</span>
            </Button>
            <Button size="sm" className="smalltext" onClick={() => setShowLogHours(true)}>
              <Clock className="h-4 w-4" />
              <span className="hidden sm:inline">Log Hours</span>
            </Button>
          </>
        }
      />

      <div className="p-4 md:p-6 space-y-6">
        {profile?.developerType !== "internal" && (
          <div className="-mx-4 sm:mx-0 grid gap-6 md:grid-cols-2">
            <QuickLinks />
            <ToolShortcuts />
          </div>
        )}

        {/* Same cards as on Monitor: one picked lists its tickets, whatever
            the project. */}
        {selectedProject && (
          <div className="-mx-4 sm:mx-0 empty:hidden">
            <ReleaseCards
              key={selectedProject}
              slug={selectedProject}
              selectedNumber={roadmapFilter?.releaseNumber ?? null}
              onSelect={(release) =>
                pickOnRoadmap(
                  selectedProject,
                  release
                    ? {
                        projectName: "",
                        projectId: null,
                        milestoneName: null,
                        milestoneId: null,
                        cycleKey: null,
                        milestoneIds: release.milestoneIds,
                      }
                    : null,
                  release ? `Release ${release.number}` : "",
                  release?.number,
                )
              }
            />
          </div>
        )}

        {selectedProject && (
          <div className="-mx-4 sm:mx-0">
            <DeveloperRoadmap
              key={selectedProject}
              slug={selectedProject}
              // A release card's pick isn't anything on the timeline.
              selection={roadmapFilter?.releaseNumber ? null : (roadmapFilter?.selection ?? null)}
              onSelectionChange={(selection, label) => pickOnRoadmap(selectedProject, selection, label)}
            />
          </div>
        )}

        <div ref={ticketsRef} className="-mx-4 sm:mx-0 overflow-x-hidden">
          {projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/40 p-10 text-center">
              <p className="smalltext font-medium text-foreground">
                No assigned projects yet
              </p>
              <p className="smalltext text-muted-foreground">
                Once you're assigned to a customer, their issues will show up
                here.
              </p>
            </div>
          ) : (
            <PriorityTasks
              loading={issuesLoading || (!!roadmapFilter && roadmapIssues.loading)}
              emptyState={roadmapEmptyState}
              issuesData={visibleIssues}
              filterState={filterState}
              onOpenChat={() => {}}
              title={selectedProject ?? "All Tasks"}
              showProject
              sortBy={sortBy}
              onSortByChange={setSortBy}
              openIssueId={openIssueId}
              openIssueTab={openIssueTab}
              onDeepLinkClose={clearDeepLink}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              expanded={showAll.expanded}
              onExpandedChange={showAll.set}
              headerAction={
                <>
                {/* Fetches the tickets again from Linear; the list stays on
                    screen while it does. */}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 smalltext gap-1.5"
                  onClick={() => {
                    void refetchIssues();
                    if (roadmapFilter) {
                      void roadmapIssues.query.refetch();
                    }
                  }}
                  disabled={issuesFetching}
                  title="Refresh tickets"
                  aria-label="Refresh tickets"
                >
                  <RefreshCw className={`h-3 w-3 ${issuesFetching ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span className="hidden sm:inline">{issuesFetching && !issuesLoading ? "Refreshing…" : "Refresh"}</span>
                </Button>
                {/* Also the way to drop it with the roadmap minimized. */}
                {roadmapFilter && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 min-w-0 max-w-full smalltext gap-1.5 border-primary/40 text-primary"
                    onClick={() => setRoadmapPick(null)}
                    title={`Roadmap: ${roadmapFilter.label}. Click to show every ticket`}
                    aria-label={`Clear roadmap filter: ${roadmapFilter.label}`}
                  >
                    <span className="truncate">{roadmapFilter.label}</span>
                    <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </Button>
                )}
                </>
              }
            />
          )}
        </div>

        {/* Global query (SPA-582) about the selected initiative. Keyed by it
            so switching initiatives clears the previous answer. */}
        {selectedProject && (
          <div className="-mx-4 sm:mx-0">
            <AskProject key={selectedProject} slug={selectedProject} />
          </div>
        )}

        {/* <CreateIssue
          slug={projects[0]?.clientName ?? ""}
          projectId=""
          profile={profile}
        /> */}
      </div>

      {deepLinkFallback && (
        <IssueDetailModal
          issue={deepLinkFallback}
          slug={deepLinkSlug}
          onClose={clearDeepLink}
          initialTab={openIssueTab}
        />
      )}


      {showLogHours && profile?.id && profile?.email && (
        <LogHoursModal
          projects={projects}
          issues={allIssues}
          developerId={profile.id}
          developerEmail={profile.email}
          onClose={() => setShowLogHours(false)}
          onChanged={() =>
            queryClient.invalidateQueries({ queryKey: ["hours-logged", profile.id] })
          }
        />
      )}

      {showMyHours && profile?.id && profile?.email && (
        <MyHoursModal
          projects={projects}
          issues={allIssues}
          developerId={profile.id}
          developerEmail={profile.email}
          onClose={() => setShowMyHours(false)}
        />
      )}
    </div>
  );
}
