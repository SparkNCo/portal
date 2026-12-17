"use client";

import type { ReactNode, Ref } from "react";
import { Button } from "@/components/components/ui/button";
import { PriorityTasks } from "@/components/client/priority-tasks";
import { TICKET_PANEL_ICONS } from "@/components/client/ticket-panel-icons";
import { TicketSearchInput, useTicketSearch } from "@/components/client/ticket-search";
import { isClosedIssue } from "@/components/client/issues.types";
import { PinButton } from "@/components/dashboard/pin-button";
import { usePanelShowAll } from "@/hooks/use-user-layout";
import { matchesIssueSearch } from "@/lib/issue-search";
import type { PinnablePanelId } from "@/lib/pinnable-panels";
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
// SPA-767: what each panel is for, in italics under its title (on Build and
// pinned on the Dashboard). Keyed by panel id.
export const TICKET_PANEL_DESCRIPTIONS: Record<string, string> = {
  build_product_decisions:
    "Please review any outstanding questions and design documents for this ticket and provide the required clarification. Once complete we will schedule this item for development",
  build_acceptance_testing:
    "The work for this ticket has been completed. Please review the attached test results and demos. With your approval, we will schedule this item for release",
  build_done: "These tickets have been approved and are awaiting the next release deployment",
  bugs_list: "Open bugs reported for this initiative, highest priority first",
  build_recently_created: "Open tickets created in the last two weeks, newest first",
  build_deployed: "These tickets have been deployed and are live",
  build_backlog: "These tickets are in the backlog and haven't been scheduled for development yet",
};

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

// One search over several ticket panels (Build): each panel with its matches, hidden while searching if it
// has none (one still loading isn't), and the summary for the search row.
export function searchTicketPanels(panels: TicketPanelSpec[], appliedSearch: string) {
  const matchesOf = (issues: any[]) => (appliedSearch ? issues.filter((i) => matchesIssueSearch(i, appliedSearch)) : issues);
  // Tickets the search found in the panels that keep their duplicates: the
  // others (Recently Created) leave these out, so a ticket isn't listed twice.
  const foundElsewhere = new Set(
    panels.filter((p) => !p.skipDuplicatesWhileSearching).flatMap((p) => matchesOf(p.issues).map((i) => i.id)),
  );
  const shown = panels.map((original) => {
    const panel =
      appliedSearch && original.skipDuplicatesWhileSearching
        ? { ...original, issues: original.issues.filter((i) => !foundElsewhere.has(i.id)) }
        : original;
    const matches = matchesOf(panel.issues);
    return { panel, matches, hidden: !!appliedSearch && !panel.loading && matches.length === 0 };
  });
  const anyLoading = panels.some((p) => p.loading);
  // A ticket can be in several panels: counted once.
  const foundTickets = new Set(shown.flatMap((p) => p.matches.map((i) => i.id))).size;
  const foundPanels = shown.filter((p) => p.matches.length > 0).length;
  const nothingFound = !!appliedSearch && !anyLoading && foundTickets === 0;
  let summary = "";
  if (appliedSearch && anyLoading) {
    summary = "Loading tickets…";
  } else if (appliedSearch && foundTickets > 0) {
    summary = `${count(foundTickets, "ticket")} in ${count(foundPanels, "panel")}`;
  }
  return { shown, summary, nothingFound };
}

// The search row above the panels: the box, how many matched and Clear.
export function TicketSearchRow({
  search,
  onSearchChange,
  inputRef,
  appliedSearch,
  summary,
  nothingFound,
  onClear,
  filters,
  actions,
  className,
}: Readonly<{
  search: string;
  onSearchChange: (value: string) => void;
  inputRef: Ref<HTMLInputElement>;
  appliedSearch: string;
  summary: string;
  nothingFound: boolean;
  onClear: () => void;
  /** Left of the search, e.g. Build's project filter. */
  filters?: ReactNode;
  /** At the end of the row. */
  actions?: ReactNode;
  className?: string;
}>) {
  return (
    <div className={cn("flex flex-col gap-2 sm:flex-row sm:items-center", className)}>
      {filters}
      <TicketSearchInput ref={inputRef} value={search} onChange={onSearchChange} />
      <div className="flex min-w-0 items-center gap-2">
        {/* <output>: a polite status, read out when the count changes. */}
        <output className="smalltext text-muted-foreground empty:hidden">{summary}</output>
        {appliedSearch && !nothingFound && (
          <Button variant="ghost" size="sm" className="h-8 shrink-0 text-primary" onClick={onClear}>
            Clear
          </Button>
        )}
      </div>
      {actions && <div className="flex items-center gap-1.5 sm:ml-auto">{actions}</div>}
    </div>
  );
}

// One message instead of the same one in every panel.
export function NoTicketsMatch({
  nothingFound,
  appliedSearch,
  suffix = "",
  anyError = false,
  onClear,
}: Readonly<{
  nothingFound: boolean;
  appliedSearch: string;
  /** After "No tickets match …", e.g. " in this project". */
  suffix?: string;
  /** Some tickets couldn't be loaded: said when nothing matches. */
  anyError?: boolean;
  onClear: () => void;
}>) {
  return (
    // <output>: a polite status, there before the message so it's read out
    // when it shows. Spans inside, as <output> only takes inline content.
    <output className="block empty:hidden">
      {nothingFound && (
        <span className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/60 px-4 py-10 text-center">
          <span className="block smalltext text-muted-foreground break-words max-w-full">
            No tickets match “{appliedSearch}”{suffix}.
          </span>
          {anyError && (
            <span className="block smalltext text-red-400">Some tickets couldn&apos;t be loaded, so there may be more.</span>
          )}
          <Button variant="outline" size="sm" onClick={onClear}>
            Clear search
          </Button>
        </span>
      )}
    </output>
  );
}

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

// One ticket panel: full width, with its "View all" kept per user and page,
// filtered by the page's search (no search box of its own). `headerButtons`:
// next to "View all", in the same group (Build's pin; the Dashboard's drag /
// width / unpin).
export function TicketPanel({
  page,
  panel,
  slug,
  searchQuery,
  headerButtons,
}: Readonly<{
  page: string;
  panel: TicketPanelSpec;
  slug: string;
  searchQuery: string;
  headerButtons?: ReactNode;
}>) {
  const showAll = usePanelShowAll(page, panel.panelId);
  return (
    // Phones: each panel its own bordered, rounded box (as on desktop), so
    // one category of tickets is clearly apart from the next.
    <div className="relative flex min-w-0 flex-col max-sm:overflow-hidden max-sm:rounded-xl max-sm:border max-sm:border-surface-line">
      <PriorityTasks
        loading={panel.loading}
        issuesData={panel.issues}
        filterState={noopFilterState}
        onOpenChat={() => {}}
        title={panel.title}
        subtitle={TICKET_PANEL_DESCRIPTIONS[panel.panelId] && <span className="italic">{TICKET_PANEL_DESCRIPTIONS[panel.panelId]}</span>}
        icon={TICKET_PANEL_ICONS[panel.panelId]}
        slug={slug}
        lightCard
        viewMode="row"
        expanded={showAll.expanded}
        onExpandedChange={showAll.set}
        searchQuery={searchQuery}
        headerButtons={headerButtons}
      />
    </div>
  );
}

// Build's ticket panels: one search above them filters them all. While
// searching, panels without matches hide (one still loading doesn't) and a
// summary says how many tickets matched in how many panels; with no search
// they all show, empty or not, since that says something too. Each panel has
// its own pin: pinned to the Dashboard one by one, with no search there.
export function BuildTicketPanels({
  slug,
  panels,
  filters,
  anyError = false,
  noMatchSuffix = "",
}: Readonly<{
  slug: string;
  panels: TicketPanelSpec[];
  /** Left of the search, e.g. Build's project filter. */
  filters?: ReactNode;
  /** Some tickets couldn't be loaded: said when nothing matches. */
  anyError?: boolean;
  /** After "No tickets match …", e.g. " in this project". */
  noMatchSuffix?: string;
}>) {
  const { search, setSearch, appliedSearch, clear, inputRef } = useTicketSearch();
  const { shown, summary, nothingFound } = searchTicketPanels(panels, appliedSearch);

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Filters every ticket panel below. */}
      <TicketSearchRow
        search={search}
        onSearchChange={setSearch}
        inputRef={inputRef}
        appliedSearch={appliedSearch}
        summary={summary}
        nothingFound={nothingFound}
        onClear={clear}
        filters={filters}
      />

      <NoTicketsMatch
        nothingFound={nothingFound}
        appliedSearch={appliedSearch}
        suffix={noMatchSuffix}
        anyError={anyError}
        onClear={clear}
      />

      {/* One per row, the full width: a single row of tickets until "View
          all" shows every one in several rows (kept per user). Not edge to
          edge on phones: the side gutter shows each panel's border. */}
      <div className="grid grid-cols-1 gap-4 md:gap-6">
        {/* Hidden ones stay mounted: a ticket open in one of them doesn't
            close when a status change leaves it without matches. */}
        {shown.map(({ panel, hidden }) => (
          <div key={panel.panelId} hidden={hidden} className="min-w-0">
            <TicketPanel
              page="build"
              panel={panel}
              slug={slug}
              searchQuery={appliedSearch}
              headerButtons={<PinButton panelId={panel.panelId as PinnablePanelId} inline />}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
