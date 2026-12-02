"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/components/ui/button";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { TICKET_PANEL_ICONS } from "@/components/client/ticket-panel-icons";
import { TicketSearchInput, useTicketSearch } from "@/components/client/ticket-search";
import { isClosedIssue } from "@/components/client/issues.types";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import { matchesIssueSearch } from "@/lib/issue-search";
import { cn } from "@/lib/utils";

export type TicketPanelSpec = {
  panelId: string;
  title: string;
  issues: any[];
  loading: boolean;
  /** While searching, leave out tickets another panel already shows (e.g.
   * Recently Created, whose tickets are often in another panel too). */
  skipDuplicatesWhileSearching?: boolean;
};

// "Recently Created": open tickets created in the last two weeks, newest
// first, at most 20 (any status but finished ones: Done, and Approved, which
// has its own "Awaiting Deployment" panel). Give it the tickets already
// narrowed to the selected project, so the 20 are that project's.
const RECENT_DAYS = 14;
const RECENT_LIMIT = 20;
export function recentlyCreated(issues: any[], now = Date.now()): any[] {
  const since = now - RECENT_DAYS * 24 * 60 * 60 * 1000;
  return issues
    .filter((i) => !isClosedIssue(i) && new Date(i.createdAt ?? 0).getTime() >= since)
    .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime())
    .slice(0, RECENT_LIMIT);
}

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

// One ticket panel: full width, with its "View all" kept per user and page.
function TicketPanel({
  page,
  panel,
  slug,
  searchQuery,
}: Readonly<{
  page: string;
  panel: TicketPanelSpec;
  slug: string;
  searchQuery: string;
}>) {
  const showAll = usePanelShowAll(page, panel.panelId);
  return (
    // Phones: each panel its own bordered, rounded box (as on desktop), so
    // one category of tickets is clearly apart from the next.
    <div className="flex min-w-0 flex-col max-sm:overflow-hidden max-sm:rounded-xl max-sm:border max-sm:border-surface-line">
      <PriorityTasks
        loading={panel.loading}
        issuesData={panel.issues}
        filterState={noopFilterState}
        onOpenChat={() => {}}
        title={panel.title}
        icon={TICKET_PANEL_ICONS[panel.panelId]}
        slug={slug}
        lightCard
        viewMode="row"
        expanded={showAll.expanded}
        onExpandedChange={showAll.set}
        searchQuery={searchQuery}
      />
    </div>
  );
}

// Build's ticket panels as one group, on Build and pinned to the Dashboard
// (as a single panel, "build_tickets"): one search above them filters them
// all. While searching, panels without matches hide (one still loading
// doesn't) and a summary says how many tickets matched in how many panels;
// with no search they all show, empty or not, since that says something too.
export function BuildTicketPanels({
  page,
  slug,
  panels,
  filters,
  actions,
  anyError = false,
  noMatchSuffix = "",
  controlsClassName,
}: Readonly<{
  /** For each panel's saved "View all" (user_layout), e.g. "build". */
  page: string;
  slug: string;
  panels: TicketPanelSpec[];
  /** Left of the search, e.g. Build's project filter. */
  filters?: ReactNode;
  /** At the end of the search row, e.g. Build's pin. */
  actions?: ReactNode;
  /** Some tickets couldn't be loaded: said when nothing matches. */
  anyError?: boolean;
  /** After "No tickets match …", e.g. " in this project". */
  noMatchSuffix?: string;
  controlsClassName?: string;
}>) {
  const { search, setSearch, appliedSearch, clear, inputRef } = useTicketSearch();

  const matchesOf = (issues: any[]) => (appliedSearch ? issues.filter((i) => matchesIssueSearch(i, appliedSearch)) : issues);
  // Tickets the search found in the panels that keep their duplicates: the
  // others (Recently Created) leave these out, so a ticket isn't listed twice.
  const foundElsewhere = new Set(
    panels.filter((p) => !p.skipDuplicatesWhileSearching).flatMap((p) => matchesOf(p.issues).map((i) => i.id)),
  );
  const shownPanels = panels.map((original) => {
    const panel =
      appliedSearch && original.skipDuplicatesWhileSearching
        ? { ...original, issues: original.issues.filter((i) => !foundElsewhere.has(i.id)) }
        : original;
    const matches = matchesOf(panel.issues);
    return { panel, matches, hidden: !!appliedSearch && !panel.loading && matches.length === 0 };
  });
  const anyLoading = panels.some((p) => p.loading);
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

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Filters every ticket panel below. */}
      <div className={cn("flex flex-col gap-2 sm:flex-row sm:items-center", controlsClassName)}>
        {filters}
        <TicketSearchInput ref={inputRef} value={search} onChange={setSearch} />
        <div className="flex min-w-0 items-center gap-2">
          <p role="status" className="smalltext text-muted-foreground empty:hidden">
            {searchSummary}
          </p>
          {appliedSearch && !nothingFound && (
            <Button variant="ghost" size="sm" className="h-8 shrink-0 text-primary" onClick={clear}>
              Clear
            </Button>
          )}
        </div>
        {actions && <div className="flex items-center gap-1.5 sm:ml-auto">{actions}</div>}
      </div>

      {/* One message instead of the same one in every panel. */}
      <div role="status" className="empty:hidden">
        {nothingFound && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/60 px-4 py-10 text-center">
            <p className="smalltext text-muted-foreground break-words max-w-full">
              No tickets match “{appliedSearch}”{noMatchSuffix}.
            </p>
            {anyError && (
              <p className="smalltext text-red-400">Some tickets couldn&apos;t be loaded, so there may be more.</p>
            )}
            <Button variant="outline" size="sm" onClick={clear}>
              Clear search
            </Button>
          </div>
        )}
      </div>

      {/* One per row, the full width: a single row of tickets until "View
          all" shows every one in several rows (kept per user). Not edge to
          edge on phones: the side gutter shows each panel's border. */}
      <div className="grid grid-cols-1 gap-4 md:gap-6">
        {/* Hidden ones stay mounted: a ticket open in one of them doesn't
            close when a status change leaves it without matches. */}
        {shownPanels.map(({ panel, hidden }) => (
          <div key={panel.panelId} hidden={hidden} className="min-w-0">
            <TicketPanel page={page} panel={panel} slug={slug} searchQuery={appliedSearch} />
          </div>
        ))}
      </div>
    </div>
  );
}
