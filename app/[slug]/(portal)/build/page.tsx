"use client";

import { Header } from "@/components/headerDashboard";
import { PriorityTasks, IssueDetailModal } from "@/components/client/priority-tasks";
import { TicketRequestForms } from "@/components/build/ticket-request-forms";
import { SuggestedFeaturesRow } from "@/components/build/suggested-features-row";
import { TICKET_PANEL_ICONS } from "@/components/client/ticket-panel-icons";
import { EditIssueModal } from "@/components/build/edit-issue-modal";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useIssueDeepLink, useDeepLinkedIssueFallback, matchesIssueRef } from "@/hooks/use-issue-deep-link";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { useSelectedProject } from "@/lib/selected-project-context";
import { fetchIssues } from "../dashboard/page";
import { PagePanel } from "@/components/dashboard/page-panel";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import type { Issue } from "@/components/client/issues.types";
import { isClosedIssue } from "@/components/client/issues.types";
import { deriveIssueKind, safeDecodeURIComponent } from "@/lib/utils";
import { matchesIssueSearch } from "@/lib/issue-search";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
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

// How long after the last key the search applies: panels without matches hide,
// and shouldn't come and go with every letter.
const SEARCH_DELAY_MS = 200;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Build's panels have no status filters.
const noopFilterState = {
  selectedStatuses: [],
  onlyActive: false,
  availableStatuses: [],
  hasCycles: false,
  onToggleStatus: () => {},
  onToggleActive: () => {},
  onClearFilters: () => {},
};

// One ticket panel: full width, with its "View all" kept per user.
function BuildTicketsPanel({
  panelId,
  title,
  loading,
  issues,
  slug,
  searchQuery,
  onEditIssue,
}: Readonly<{
  panelId: string;
  title: string;
  loading: boolean;
  issues: Issue[];
  slug: string;
  searchQuery: string;
  onEditIssue: (issue: Issue) => void;
}>) {
  const showAll = usePanelShowAll("build", panelId);
  return (
    <PagePanel
      page="build"
      panelId={panelId}
      toolbar="inside"
      // Level with the header row; 1px lower on phones, where this wrapper
      // has its own border around the card's.
      cornerClassName="top-4 sm:top-[15px] right-3"
      expandable={false}
      // Phones: each panel its own bordered, rounded box (as on desktop),
      // so one category of tickets is clearly apart from the next.
      className="flex min-w-0 flex-col max-sm:overflow-hidden max-sm:rounded-xl max-sm:border max-sm:border-surface-line"
      contentClassName="flex-1 min-w-0"
    >
      <PriorityTasks
        loading={loading}
        issuesData={issues}
        filterState={noopFilterState}
        onOpenChat={() => {}}
        onEditIssue={onEditIssue}
        title={title}
        icon={TICKET_PANEL_ICONS[panelId]}
        slug={slug}
        lightCard
        viewMode="row"
        reserveTopRight={1}
        expanded={showAll.expanded}
        onExpandedChange={showAll.set}
        searchQuery={searchQuery}
      />
    </PagePanel>
  );
}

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
  // One search for every ticket panel.
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setSearch("");
    setAppliedSearch("");
    searchInputRef.current?.focus();
  };
  const [editingIssue, setEditingIssue] = useState<Issue | null>(null);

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

  // "Bugs" and "Recently Created": tickets of every status. Same query (and
  // cache) as the Dashboard's and Monitor's pages.
  const { data: everyIssueData, isLoading: everyIssueLoading, isError: everyIssueError } = useQuery({
    queryKey: ["linear-issues", slug],
    queryFn: () => fetchIssues(slug),
    enabled: !!slug,
  });

  const allIssues: any[] = issuesData ?? [];

  // Newest first, any status except finished ones: Done, and Approved, which
  // has its own "Awaiting Deployment" panel.
  const recentIssues = (everyIssueData ?? []).filter((i: any) => !isClosedIssue(i)).sort(
    (a: any, b: any) =>
      new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime(),
  );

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

  const businessReviewIssues = allIssues.filter(
    (i: any) => i.state?.name === "Business Review",
  );

  const uatIssues = allIssues
    .filter((i: any) => i.state?.name === "UAT")
    .sort(
      (a: any, b: any) =>
        new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
    );

  // "Refinement": Backlog tickets, last updated first.
  const refinementIssues = allIssues
    .filter((i: any) => i.state?.name === "Backlog")
    .sort(
      (a: any, b: any) =>
        new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime(),
    );

  const projects: { id: string; name: string }[] = Array.from(
    new Map(
      [...bugIssues, ...businessReviewIssues, ...uatIssues, ...recentIssues, ...refinementIssues, ...approvedIssues]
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
  const panels: { panelId: string; title: string; issues: any[]; loading: boolean }[] = [
    // Id kept from when Bugs was its own page (pinned panels keep working).
    { panelId: "bugs_list", title: "Bugs", issues: bugIssues, loading: everyIssueLoading },
    { panelId: "build_product_decisions", title: "Business Reviews", issues: businessReviewIssues, loading: issuesLoading },
    { panelId: "build_acceptance_testing", title: "Acceptance Testing", issues: uatIssues, loading: issuesLoading },
    { panelId: "build_recently_created", title: "Recently Created", issues: recentIssues, loading: everyIssueLoading },
    // Id kept from when this panel was "Backlog" (pinned panels keep working).
    { panelId: "build_backlog", title: "Refinement", issues: refinementIssues, loading: issuesLoading },
    // Id kept from when this panel also listed Done tickets.
    { panelId: "build_done", title: "Awaiting Deployment", issues: approvedIssues, loading: approvedLoading },
  ];

  // While searching, panels without matches hide (one still loading doesn't).
  // With no search they all show, empty or not: that says something too.
  const shownPanels = panels.map((panel) => {
    const issues: any[] = inSelectedProject(panel.issues);
    const matches = appliedSearch ? issues.filter((i) => matchesIssueSearch(i, appliedSearch)) : issues;
    return { ...panel, issues, matches, hidden: !!appliedSearch && !panel.loading && matches.length === 0 };
  });
  const anyLoading = panels.some((p) => p.loading);
  const anyError = issuesError || approvedError || everyIssueError;
  // A ticket can be in several panels: counted once.
  const foundTickets = new Set(shownPanels.flatMap((p) => p.matches.map((i) => i.id))).size;
  const foundPanels = shownPanels.filter((p) => p.matches.length > 0).length;
  const nothingFound = !!appliedSearch && !anyLoading && foundTickets === 0;
  let searchSummary = "";
  if (appliedSearch && anyLoading) {
    searchSummary = "Loading tickets…";
  } else if (appliedSearch && foundTickets > 0) {
    searchSummary = `${count(foundTickets, "ticket")} in ${count(foundPanels, "panel")}`;
  }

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
    enabled: !!issuesData && !!approvedData && !!everyIssueData && !inPanels && !linkOpen,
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
      <Header title="Build" subtitle="Guide new features" subtitleClassName="smalltext" />

      <div className="p-4 md:p-6 space-y-6">
        {/* Keyed by the initiative: a draft isn't carried over to another. */}
        <div className="-mx-4 sm:mx-0">
          <TicketRequestForms key={slug} slug={slug} />
        </div>

        <div className="-mx-4 sm:mx-0">
          <SuggestedFeaturesRow slug={slug} />
        </div>
        {/* Filters every ticket panel below. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {projects.length > 0 && (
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
          )}
          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={searchInputRef}
              type="search"
              aria-label="Search every panel by title or issue code"
              placeholder="Search by title or code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 pl-8 bg-background border-surface-raised text-foreground smalltext shadow-none"
            />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <p role="status" className="smalltext text-muted-foreground empty:hidden">
              {searchSummary}
            </p>
            {appliedSearch && !nothingFound && (
              <Button variant="ghost" size="sm" className="h-8 shrink-0 text-primary" onClick={clearSearch}>
                Clear
              </Button>
            )}
          </div>
        </div>

        {/* One message instead of the same one in every panel. */}
        <div role="status" className="empty:hidden">
          {nothingFound && (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/60 px-4 py-10 text-center">
              <p className="smalltext text-muted-foreground break-words max-w-full">
                No tickets match “{appliedSearch}”{selectedProject ? " in this project" : ""}.
              </p>
              {anyError && (
                <p className="smalltext text-red-400">Some tickets couldn&apos;t be loaded, so there may be more.</p>
              )}
              <Button variant="outline" size="sm" onClick={clearSearch}>
                Clear search
              </Button>
            </div>
          )}
        </div>

        {/* One per row, the full width: a single row of tickets until "View
            all" shows every one in several rows (kept per user). The pin
            sits inside each panel's corner. */}
        {/* Not edge to edge on phones (no -mx-4): the side gutter shows each
            panel's border. */}
        <div className="grid grid-cols-1 gap-4 md:gap-6">
          {/* Hidden ones stay mounted: a ticket open in one of them doesn't
              close when a status change leaves it without matches. */}
          {shownPanels.map(({ panelId, title, issues, loading, hidden }) => (
            <div key={panelId} hidden={hidden} className="min-w-0">
              <BuildTicketsPanel
                panelId={panelId}
                title={title}
                loading={loading}
                issues={issues}
                slug={slug}
                searchQuery={appliedSearch}
                onEditIssue={setEditingIssue}
              />
            </div>
          ))}
        </div>
      </div>

      {linkedIssue && linkOpen && (
        <IssueDetailModal
          key={linkedIssue.id}
          issue={linkedIssue}
          slug={slug}
          onClose={clearDeepLink}
          onEdit={isClosedIssue(linkedIssue) ? undefined : () => setEditingIssue(linkedIssue)}
          initialTab={openIssueTab}
        />
      )}

      {editingIssue && (
        <EditIssueModal
          issue={editingIssue}
          slug={slug}
          onClose={() => setEditingIssue(null)}
        />
      )}
    </div>
  );
}
