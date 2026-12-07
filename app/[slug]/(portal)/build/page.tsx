"use client";

import { Header } from "@/components/headerDashboard";
import { MarkAllSeenButton } from "@/components/client/mark-all-seen-button";
import { IssueDetailModal } from "@/components/client/priority-tasks";
import { TicketRequestForms } from "@/components/build/ticket-request-forms";
import { SuggestedFeaturesRow } from "@/components/build/suggested-features-row";
import { useQuery } from "@tanstack/react-query";
import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useIssueDeepLink, useDeepLinkedIssueFallback, matchesIssueRef } from "@/hooks/use-issue-deep-link";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { useSelectedProject } from "@/lib/selected-project-context";
import { fetchIssues } from "../dashboard/page";
import { BuildTicketPanels, recentlyCreated, type TicketPanelSpec } from "@/components/build/build-ticket-panels";
import type { Issue } from "@/components/client/issues.types";
import { DEPLOYED_STATUSES, isClosedIssue } from "@/components/client/issues.types";
import { deriveIssueKind, safeDecodeURIComponent } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Radix Select reserves the empty string for "no value" internally, so "no
// project selected" (show every project) needs its own sentinel instead.
const ALL_PROJECTS_VALUE = "__all__";

// Bugs are listed as a worklist: most urgent first.
const PRIORITY_RANK: Record<string, number> = { Urgent: 4, High: 3, Medium: 2, Low: 1 };

export default function BuildPage() {
  return (
    <Suspense fallback={null}>
      <BuildPageContent />
    </Suspense>
  );
}

function BuildPageContent() {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  // Deep link from a notification (see components/notifications/
  // NotificationBell.tsx), features and bugs alike. Opened further down, by
  // the page rather than by the panels.
  const { openIssueId, openIssueTab, clearDeepLink } = useIssueDeepLink();
  // Aliased — this page already has its own `selectedProject` state below
  // for the Linear sub-project filter buttons, a different concept.
  const { selectedProject: selectedSidebarProject } = useSelectedProject();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;
  // Only used if there's no slug to go on: developers reach this page at
  // /{slug}/build (old /dev/build links redirect there), so the URL's slug
  // normally wins below.
  const developerProject =
    profile?.role === "developer"
      ? (selectedSidebarProject ?? profile?.assignment_id?.[0]?.clientName ?? null)
      : null;
  const slug = customerSlug ?? urlSlug ?? profile?.linear_slug ?? developerProject ?? "";

  const [selectedProject, setSelectedProject] = useState<string | null>(null);

  // Linear's issues query has no pagination and caps at 100 results — fetching
  // every issue for the project (all statuses, full history) risks Business
  // Review / UAT / Backlog tickets falling outside that cap. Filtering by
  // status server-side keeps the result set to just what this page needs.
  const { data: issuesData, isLoading: issuesLoading, isError: issuesError } = useQuery({
    queryKey: ["linear-issues", slug, "Business Review,UAT,Backlog"],
    queryFn: () => fetchIssues(slug, ["Business Review", "UAT", "Backlog"]),
    enabled: !!slug,
  });

  // Approved in UAT and not deployed yet (Done) get their own query: they
  // pile up the most, so sharing the 100-issue cap above would crowd out the
  // active panels. The "Awaiting Deployment" panel.
  const { data: approvedData, isLoading: approvedLoading, isError: approvedError } = useQuery({
    queryKey: ["linear-issues", slug, "Approved"],
    queryFn: () => fetchIssues(slug, ["Approved"]),
    enabled: !!slug,
  });

  // Done and Completed tickets, the "Deployed" panel: their own query too,
  // for the same reason (they're the most of all).
  const { data: doneData, isLoading: doneLoading, isError: doneError } = useQuery({
    queryKey: ["linear-issues", slug, DEPLOYED_STATUSES.join(",")],
    queryFn: () => fetchIssues(slug, DEPLOYED_STATUSES),
    enabled: !!slug,
  });

  // "Bugs" and "Recently Created": tickets of every status. Same query (and
  // cache) as the Dashboard's and Monitor's pages.
  const { data: everyIssueData, isLoading: everyIssueLoading, isError: everyIssueError } = useQuery({
    queryKey: ["linear-issues", slug],
    queryFn: () => fetchIssues(slug),
    enabled: !!slug,
  });

  const allIssues: any[] = issuesData ?? [];
  // Every ticket on the page, for "Mark all as seen".
  const pageIssues: any[] = [...allIssues, ...(approvedData ?? []), ...(doneData ?? []), ...(everyIssueData ?? [])];

  // Open bugs: by priority, oldest first within the same one.
  const bugIssues = (everyIssueData ?? [])
    .filter((i: any) => deriveIssueKind(i.labels?.nodes) === "bug" && !isClosedIssue(i))
    .sort((a: any, b: any) => {
      const byPriority = (PRIORITY_RANK[b.priorityLabel] ?? 0) - (PRIORITY_RANK[a.priorityLabel] ?? 0);
      if (byPriority !== 0) {
        return byPriority;
      }
      return new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime();
    });

  // "Awaiting Deployment": Approved only (Done is deployed), last updated first.
  const approvedIssues = (approvedData ?? [])
    .filter((i: any) => i.state?.name === "Approved")
    .sort(
      (a: any, b: any) =>
        new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
    );

  // "Deployed": Done or Completed, last finished first.
  const deployedIssues = (doneData ?? [])
    .filter((i: any) => DEPLOYED_STATUSES.includes(i.state?.name))
    .sort(
      (a: any, b: any) =>
        new Date(b.completedAt ?? b.updatedAt ?? 0).getTime() - new Date(a.completedAt ?? a.updatedAt ?? 0).getTime(),
    );

  const businessReviewIssues = allIssues.filter(
    (i: any) => i.state?.name === "Business Review",
  );

  const uatIssues = allIssues
    .filter((i: any) => i.state?.name === "UAT")
    .sort(
      (a: any, b: any) =>
        new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
    );

  // "Unscheduled": Backlog tickets, last updated first.
  const refinementIssues = allIssues
    .filter((i: any) => i.state?.name === "Backlog")
    .sort(
      (a: any, b: any) =>
        new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
    );

  const projects: { id: string; name: string }[] = Array.from(
    new Map(
      [...bugIssues, ...businessReviewIssues, ...uatIssues, ...(everyIssueData ?? []).filter((i: any) => !isClosedIssue(i)), ...refinementIssues, ...approvedIssues]
        .filter((i: any) => i.project?.id && i.project?.name)
        .map((i: any) => [
          i.project.id,
          { id: i.project.id, name: i.project.name },
        ]),
    ).values(),
  );

  const inSelectedProject = (issues: any[]) =>
    selectedProject ? issues.filter((i: any) => i.project?.id === selectedProject) : issues;

  // Top to bottom, each a full-width row of cards scrolling sideways.
  const panels: TicketPanelSpec[] = [
    // Each also its pin's id (lib/pinnable-panels.ts) and the key its "View
    // all" is saved under (user_layout).
    { panelId: "bugs_list", title: "Bugs", issues: bugIssues, loading: everyIssueLoading },
    // "Clarification Needed": Business Review tickets (id from when it was
    // "Business Reviews").
    { panelId: "build_product_decisions", title: "Clarification Needed", issues: businessReviewIssues, loading: issuesLoading },
    { panelId: "build_acceptance_testing", title: "Acceptance Testing", issues: uatIssues, loading: issuesLoading },
    // "Awaiting Deployment" (id from when it also listed Done tickets).
    { panelId: "build_done", title: "Awaiting Deployment", issues: approvedIssues, loading: approvedLoading },
    // The last two weeks, at most 20: of the selected project, so it's
    // narrowed before the limit.
    {
      panelId: "build_recently_created",
      title: "Recently Created",
      issues: recentlyCreated(inSelectedProject(everyIssueData ?? [])),
      loading: everyIssueLoading,
      skipDuplicatesWhileSearching: true,
    },
    // So a user can see what's been deployed.
    { panelId: "build_deployed", title: "Deployed", issues: deployedIssues, loading: doneLoading },
    // "Unscheduled": Backlog tickets (id from when it was "Backlog", then
    // "Refinement"). To go once tickets are scheduled automatically.
    { panelId: "build_backlog", title: "Unscheduled", issues: refinementIssues, loading: issuesLoading },
  ];

  const anyError = issuesError || approvedError || doneError || everyIssueError;

  // The deep-linked issue isn't necessarily in one of the panels above — a
  // decision/demo/design notification can point at an issue in any status.
  // Once they've all loaded and it's genuinely not among them, fetch that one
  // issue directly by id (same lookup EditIssueModal's "similar issue" hint
  // already uses) and open it in its own modal instead of leaving the deep
  // link a no-op.
  // The page opens it itself, once: the same ticket can be in several panels
  // (a bug is also in "Recently Created"), and each would open its own modal.
  const [linkedIssue, setLinkedIssue] = useState<Issue | null>(null);
  const linkOpen = !!linkedIssue && matchesIssueRef(linkedIssue, openIssueId);
  const inPanels: Issue | undefined = openIssueId
    ? panels.flatMap((p) => p.issues).find((i: any) => matchesIssueRef(i, openIssueId))
    : undefined;
  const fallbackIssue = useDeepLinkedIssueFallback({
    issueId: openIssueId,
    slug,
    enabled: !!issuesData && !!approvedData && !!doneData && !!everyIssueData && !inPanels && !linkOpen,
    onUnavailable: clearDeepLink,
  });
  const foundIssue: Issue | undefined = inPanels ?? fallbackIssue;

  // Kept from when it was found, so a refetch that moves it to another panel
  // doesn't close or reload the open modal.
  useEffect(() => {
    if (!openIssueId) {
      setLinkedIssue(null);
      return;
    }
    if (foundIssue) {
      setLinkedIssue((prev) => (prev && matchesIssueRef(prev, openIssueId) ? prev : foundIssue));
    }
  }, [openIssueId, foundIssue]);

  return (
    <div className="min-h-screen">
      <Header
        title="Build"
        subtitle="Guide new features"
        subtitleClassName="smalltext"
        actions={<MarkAllSeenButton issues={pageIssues} />}
      />

      <div className="p-4 md:p-6 space-y-6">
        {/* Keyed by the initiative: a draft isn't carried over to another. */}
        <div className="-mx-4 sm:mx-0">
          <TicketRequestForms key={slug} slug={slug} />
        </div>

        <div className="-mx-4 sm:mx-0">
          <SuggestedFeaturesRow slug={slug} />
        </div>
        {/* One search for every ticket panel; each pinned to the Dashboard on
            its own. */}
        <BuildTicketPanels
          slug={slug}
          panels={panels.map((panel) => ({ ...panel, issues: inSelectedProject(panel.issues) }))}
          anyError={anyError}
          noMatchSuffix={selectedProject ? " in this project" : ""}
          filters={
            projects.length > 0 && (
              <Select
                value={selectedProject ?? ALL_PROJECTS_VALUE}
                onValueChange={(value) =>
                  setSelectedProject(value === ALL_PROJECTS_VALUE ? null : value)
                }
              >
                <SelectTrigger className="h-8 w-full sm:w-[200px] smalltext" aria-label="Filter by project">
                  <SelectValue placeholder="All Projects" />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value={ALL_PROJECTS_VALUE} className="smalltext">
                    All Projects
                  </SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id} className="smalltext">
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )
          }
        />
      </div>

      {linkedIssue && linkOpen && (
        <IssueDetailModal
          key={linkedIssue.id}
          issue={linkedIssue}
          slug={slug}
          onClose={clearDeepLink}
          initialTab={openIssueTab}
        />
      )}

    </div>
  );
}
