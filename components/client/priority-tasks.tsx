"use client";

import { IssueSkeletons } from "./issue-skeletons";
import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { patchIssueState } from "@/lib/issues-api";
import { deriveIssueKind, getIssueCode } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AlertTriangle, ArrowRight, ArrowUpDown, Columns3, LayoutGrid, List, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUser } from "context/UserContext";
import { matchesIssueSearch } from "@/lib/issue-search";
import { type Issue, type IssueDetailTab, type IssueViewMode, type PriorityTasksProps, statusColors } from "./issues.types";
import { IssueDetailModal } from "./issue-detail-modal";
import { IssueCard, IssueListRow, type IssueUpdateProps } from "./issue-cards";
import { useIssueUpdateBadge } from "./use-issue-update-badge";
import { useUnseenTabs } from "./use-issue-tab-updates";
import { matchesIssueRef } from "@/hooks/use-issue-deep-link";
import { TaskFilterPanel, ActiveFilterChips, hasFilterOptions } from "./task-filter-panel";
import { cn } from "@/lib/utils";

// Board columns in the order a ticket moves through them; these always show
// (even empty). Any other open status a ticket is in gets its own column after.
const BOARD_COLUMNS = ["Backlog", "Planning", "Development", "QA", "UAT"];
// Finished or dropped work isn't part of the board.
const BOARD_HIDDEN_STATUSES = new Set(["Done", "Approved", "Canceled"]);

const VIEW_OPTIONS: { value: IssueViewMode; label: string; Icon: typeof List }[] = [
  { value: "grid", label: "Grid", Icon: LayoutGrid },
  { value: "board", label: "Board", Icon: Columns3 },
  { value: "list", label: "List", Icon: List },
];

function ViewSwitcher({ value, onChange }: { readonly value: IssueViewMode; readonly onChange: (v: IssueViewMode) => void }) {
  return (
    <div className="flex items-center rounded-md border border-input p-0.5" role="group" aria-label="View">
      {VIEW_OPTIONS.map(({ value: v, label, Icon }) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          aria-label={`${label} view`}
          title={`${label} view`}
          className={`flex h-6 w-7 items-center justify-center rounded transition-colors ${
            value === v ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}

export type { Decision, Test, TestExecution, Issue, FilterState, PriorityTasksProps } from "./issues.types";
export { STATUS_ORDER } from "./issues.types";
export { IssueDetailModal } from "./issue-detail-modal";

// Groups tickets into board columns. With a status filter on, only the
// filtered statuses get a column. `moved`: tickets dragged to another column
// whose new status the list doesn't show yet (ticket id → status).
function boardColumns(issues: Issue[], selectedStatuses: string[], moved: Record<string, string> = {}) {
  const byStatus = new Map<string, Issue[]>();
  issues.forEach((original) => {
    const i = original.id in moved
      ? ({ ...original, state: { ...original.state, name: moved[original.id] } } as Issue)
      : original;
    const status = i.state?.name ?? "No status";
    if (BOARD_HIDDEN_STATUSES.has(status)) return;
    byStatus.set(status, [...(byStatus.get(status) ?? []), i]);
  });
  const extra = [...byStatus.keys()].filter((s) => !BOARD_COLUMNS.includes(s));
  const statuses = [...BOARD_COLUMNS, ...extra].filter(
    (s) => (selectedStatuses.length === 0 ? true : selectedStatuses.includes(s)),
  );
  return statuses.map((status) => ({ status, issues: byStatus.get(status) ?? [] }));
}

// What every ticket card/row needs from the page.
type IssueItemProps = {
  readonly updates: (issue: Issue) => IssueUpdateProps;
  readonly lightCard: boolean;
  readonly showProject: boolean;
  readonly showDates: boolean;
};

const SCROLL_LIMIT = "max-h-[600px] overflow-y-auto";

// Spelled out so Tailwind sees the class names.
// Corner buttons are 28px wide, 6px apart, 12px from the card's edge; this
// leaves ~12px between them and the header's own content.
const CORNER_ROOM: Record<1 | 2 | 3, string> = { 1: "pr-14", 2: "pr-24", 3: "pr-32" };
// Grid header: on phones the search drops below the title, so only the title
// line keeps the room; from sm up it's one line, which keeps it as a whole.
const CORNER_ROOM_TITLE: Record<1 | 2 | 3, string> = { 1: "max-sm:pr-8", 2: "max-sm:pr-[4.5rem]", 3: "max-sm:pr-[6.5rem]" };
const CORNER_ROOM_ROW: Record<1 | 2 | 3, string> = { 1: "sm:pr-14", 2: "sm:pr-24", 3: "sm:pr-32" };

function IssueRows({ issues, className, ...item }: IssueItemProps & { readonly issues: Issue[]; readonly className: string }) {
  return (
    <div className={className}>
      {issues.map((issue) => (
        <IssueListRow
          key={issue.id}
          issue={issue}
          {...item.updates(issue)}
          lightCard={item.lightCard}
          showProject={item.showProject}
        />
      ))}
    </div>
  );
}

// The small card's body: skeletons, "No issues." or the rows.
function CompactIssues({ loading, issues, ...item }: IssueItemProps & { readonly loading: boolean; readonly issues: Issue[] }) {
  if (loading) {
    return <IssueSkeletons view="list" count={4} />;
  }
  if (issues.length === 0) {
    return <p className="smalltext text-muted-foreground italic px-1">No issues.</p>;
  }
  return (
    <IssueRows issues={issues} className="flex flex-col gap-0.5 flex-1 min-h-0 overflow-y-auto custom-scrollbar" {...item} />
  );
}

function BoardCard({ issue, ...item }: IssueItemProps & { readonly issue: Issue }) {
  return (
    <IssueCard
      issue={issue}
      {...item.updates(issue)}
      lightCard={item.lightCard}
      showProject={item.showProject}
      statusAndCycleOnly
    />
  );
}

// A card that can be dragged to another column. No keyboard dragging: Enter
// on the card opens it, and the modal's status picker moves it from there.
function DraggableBoardCard({ issue, ...item }: IssueItemProps & { readonly issue: Issue }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: issue.id, data: { issue } });
  return (
    <div ref={setNodeRef} {...listeners} className={cn("touch-manipulation", isDragging && "opacity-40")}>
      <BoardCard issue={issue} {...item} />
    </div>
  );
}

function BoardColumn({
  status,
  issues,
  expanded,
  draggable,
  ...item
}: IssueItemProps & {
  readonly status: string;
  readonly issues: Issue[];
  readonly expanded: boolean;
  readonly draggable: boolean;
}) {
  // "No status" isn't a status a ticket can be moved to.
  const { setNodeRef, isOver, active } = useDroppable({ id: status, disabled: !draggable || status === "No status" });
  const draggedFrom = (active?.data.current?.issue as Issue | undefined)?.state?.name;
  const highlight = isOver && draggedFrom !== status;
  return (
    <section
      ref={setNodeRef}
      aria-label={`${status}, ${issues.length} ticket${issues.length === 1 ? "" : "s"}`}
      className={cn(
        "flex w-72 shrink-0 flex-col rounded-lg bg-muted/30 p-2 ring-inset transition-colors",
        highlight && "bg-primary/10 ring-2 ring-primary/40",
      )}
    >
      <header className="flex items-center justify-between px-1 pb-2">
        <span
          className={`smalltext rounded px-2 py-0.5 font-medium ${
            statusColors[status as keyof typeof statusColors] ?? "bg-muted text-muted-foreground"
          }`}
        >
          {status}
        </span>
        <span className="smalltext tabular-nums text-muted-foreground">{issues.length}</span>
      </header>
      <div className={`flex flex-col gap-2 custom-scrollbar ${expanded ? "" : SCROLL_LIMIT}`}>
        {issues.length === 0 && <p className="smalltext text-muted-foreground italic px-1 py-3">No tickets</p>}
        {issues.map((issue) =>
          draggable ? (
            <DraggableBoardCard key={issue.id} issue={issue} {...item} />
          ) : (
            <BoardCard key={issue.id} issue={issue} {...item} />
          ),
        )}
      </div>
    </section>
  );
}

// Developers and admins drag cards between columns to change their status,
// the same power as the modal's status picker; everyone else sees the board
// read-only. The card shows in its new column right away; if the change
// fails it goes back and a toast says why.
function BoardView({
  issues,
  selectedStatuses,
  expanded,
  slug,
  ...item
}: IssueItemProps & {
  readonly issues: Issue[];
  readonly selectedStatuses: string[];
  readonly expanded: boolean;
  readonly slug?: string;
}) {
  const { profile } = useUser();
  const queryClient = useQueryClient();
  const canMove = profile?.role === "developer" || profile?.role === "admin";
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<Issue | null>(null);
  // Mouse: a few pixels before it's a drag, so a click still opens the card.
  // Touch: press and hold, so swiping still scrolls the board.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
  );

  // Once the refetched list shows a ticket's new status, stop overriding it.
  useEffect(() => {
    setMoved((prev) => {
      const pending = Object.entries(prev).filter(([id, status]) => issues.find((i) => i.id === id)?.state?.name !== status);
      return pending.length === Object.keys(prev).length ? prev : Object.fromEntries(pending);
    });
  }, [issues]);

  const columns = boardColumns(issues, selectedStatuses, moved);

  const onDragStart = ({ active }: DragStartEvent) => setDragging((active.data.current?.issue as Issue) ?? null);

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const issue = active.data.current?.issue as Issue | undefined;
    const target = over?.id as string | undefined;
    if (!issue || !target || target === issue.state?.name) return;
    const previous = moved[issue.id];
    setMoved((m) => ({ ...m, [issue.id]: target }));
    try {
      await patchIssueState({
        issueId: issue.id,
        stateName: target,
        actorEmail: profile?.email,
        // Pages across customers (developer dashboard) tag each ticket with its own.
        slug: slug ?? (issue as any)._project,
        issueCode: getIssueCode(issue.branchName),
        issueType: deriveIssueKind(issue.labels?.nodes),
      });
      // Same lists the modal refreshes after a status change.
      queryClient.invalidateQueries({
        predicate: (query) =>
          ["linear-issues", "linear-issues-developer", "roadmap"].includes(query.queryKey[0] as string),
      });
    } catch (err) {
      setMoved((m) => {
        const { [issue.id]: _, ...rest } = m;
        return previous ? { ...rest, [issue.id]: previous } : rest;
      });
      toast.error(err instanceof Error ? err.message : `Failed to move ticket to "${target}".`);
    }
  };

  const board = (
    <div className="flex gap-3 overflow-x-auto pt-3 pb-2 custom-scrollbar">
      {columns.map(({ status, issues: columnIssues }) => (
        <BoardColumn
          key={status}
          status={status}
          issues={columnIssues}
          expanded={expanded}
          draggable={canMove}
          {...item}
        />
      ))}
    </div>
  );

  if (!canMove) return board;
  return (
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      {board}
      <DragOverlay>
        {dragging && (
          <div className="w-[17rem] rotate-2 cursor-grabbing shadow-lg">
            <BoardCard issue={dragging} {...item} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function GridView({
  issues,
  expanded,
  scrollRef,
  ...item
}: IssueItemProps & {
  readonly issues: Issue[];
  readonly expanded: boolean;
  readonly scrollRef: React.RefObject<HTMLDivElement>;
}) {
  return (
    <div
      ref={scrollRef}
      className={`
        grid gap-2 grid-flow-row auto-rows-auto pt-3
        grid-cols-[repeat(auto-fit,minmax(280px,1fr))]
        custom-scrollbar
        overflow-x-hidden
        ${expanded ? "overflow-y-visible h-auto" : SCROLL_LIMIT}
      `}
    >
      {issues.map((issue) => (
        <IssueCard
          key={issue.id}
          issue={issue}
          {...item.updates(issue)}
          lightCard={item.lightCard}
          showProject={item.showProject}
          dueDate={item.showDates ? issue.dueDate : undefined}
          completedAt={item.showDates ? issue.completedAt : undefined}
        />
      ))}
    </div>
  );
}

// One line of cards scrolling sideways, same card style and width as the
// Build page's Suggested Features row. Phones: 280px, so a whole card fits a
// 375px screen inside the panel's padding. `wrap` ("View all"): the same
// cards, same size, in as many lines as they need, so expanding or
// collapsing never resizes them (a grid would stretch a few to the width).
function RowView({ issues, wrap = false, ...item }: IssueItemProps & { readonly issues: Issue[]; readonly wrap?: boolean }) {
  return (
    <div className={wrap ? "flex flex-wrap gap-3 pt-3 pb-2" : "flex gap-3 overflow-x-auto pt-3 pb-2 custom-scrollbar"}>
      {issues.map((issue) => (
        <div key={issue.id} className="w-[280px] sm:w-80 shrink-0">
          <IssueCard
            issue={issue}
            {...item.updates(issue)}
            lightCard={item.lightCard}
            showProject={item.showProject}
          />
        </div>
      ))}
    </div>
  );
}

// The full card's body: skeletons, the empty state, or the tickets in the
// chosen view (board, list, grid or a sideways row).
function IssueViews({
  loading,
  issues,
  viewMode,
  emptyState,
  selectedStatuses,
  expanded,
  scrollRef,
  slug,
  ...item
}: IssueItemProps & {
  readonly loading: boolean;
  readonly issues: Issue[];
  readonly viewMode: IssueViewMode;
  readonly emptyState: React.ReactNode;
  readonly selectedStatuses: string[];
  readonly expanded: boolean;
  readonly scrollRef: React.RefObject<HTMLDivElement>;
  readonly slug?: string;
}) {
  if (loading) {
    return <IssueSkeletons view={viewMode} />;
  }
  if (issues.length === 0) {
    return emptyState ?? <p className="smalltext text-muted-foreground italic p-2">No issues match the current filters.</p>;
  }
  if (viewMode === "board") {
    return <BoardView issues={issues} selectedStatuses={selectedStatuses} expanded={expanded} slug={slug} {...item} />;
  }
  // "View all" on a row shows every ticket at once, in several lines.
  if (viewMode === "row") {
    return <RowView issues={issues} wrap={expanded} {...item} />;
  }
  if (viewMode === "list") {
    return (
      <IssueRows
        issues={issues}
        className={`flex flex-col gap-0.5 pt-3 custom-scrollbar ${expanded ? "" : SCROLL_LIMIT}`}
        {...item}
      />
    );
  }
  return <GridView issues={issues} expanded={expanded} scrollRef={scrollRef} {...item} />;
}

export function PriorityTasks({
  issuesData,
  filterState,
  title = "Priority Tasks",
  compact = false,
  lightCard = false,
  showProject = false,
  headerAction,
  slug,
  sortBy,
  onSortByChange,
  initialModalTab,
  openIssueId,
  openIssueTab,
  onDeepLinkClose,
  viewMode = "grid",
  onViewModeChange,
  emptyState,
  loading = false,
  searchQuery,
  subtitle,
  footer,
  showDates = false,
  reserveTopRight,
  icon,
  expanded: expandedProp,
  onExpandedChange,
  headerButtons,
}: PriorityTasksProps) {
  // Room right of the header for the corner buttons (see CORNER_ROOM).
  const cornerRoom = reserveTopRight ? CORNER_ROOM[reserveTopRight] : "";
  // Full card's header: with its own search, phones break it in two lines
  // and only the title's keeps the room; else it's always a single line.
  let headerRowRoom = "";
  let headerTitleRoom = "";
  if (reserveTopRight) {
    headerRowRoom = `${CORNER_ROOM_ROW[reserveTopRight]} ${searchQuery === undefined ? "" : CORNER_ROOM_TITLE[reserveTopRight]}`;
    headerTitleRoom = searchQuery === undefined ? CORNER_ROOM_TITLE[reserveTopRight] : "";
  }
  // The panel's own icon in orange, or the amber warning triangle.
  const TitleIcon = icon ?? AlertTriangle;
  const titleIconColor = icon ? "text-primary" : "text-warning";
  const scrollRef = useRef<HTMLDivElement>(null);
  // "View all": the caller's (saved per user, see usePanelShowAll) when it
  // passes one; otherwise this panel's own, forgotten on reload.
  const [expandedLocal, setExpandedLocal] = useState(false);
  const expanded = expandedProp ?? expandedLocal;
  const setExpanded = (update: (v: boolean) => boolean) => {
    const next = update(expanded);
    if (onExpandedChange) onExpandedChange(next);
    else setExpandedLocal(next);
  };
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);
  // The tab to open it on, when opened from a card's "Recently updated" badge
  // or one of its tab dots (null: the modal's usual first tab, where the dots
  // of the tabs with something new can be seen).
  const [selectedTab, setSelectedTab] = useState<IssueDetailTab | null>(null);
  const [titleFilter, setTitleFilter] = useState("");
  const { profile } = useUser();
  const { unseenUpdate, unseenUpdateTab } = useIssueUpdateBadge();
  const unseenTabsOf = useUnseenTabs();

  // Deep link from a notification — open once the target issue actually
  // shows up in issuesData (it may not be there on the very first render if
  // the fetch is still in flight).
  useEffect(() => {
    if (!openIssueId) return;
    const match = issuesData.find((i) => matchesIssueRef(i, openIssueId));
    if (match) setSelectedIssue(match);
  }, [openIssueId, issuesData]);

  const {
    selectedStatuses,
    onlyActive,
    selectedCycles = [],
    selectedPriorities = [],
    dateFrom = "",
    dateTo = "",
  } = filterState;

  const activeFilters =
    selectedStatuses.length +
    selectedCycles.length +
    selectedPriorities.length +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0) +
    (onlyActive ? 1 : 0);

  // The page's search (shared by its panels), or this panel's own box.
  const hasOwnSearch = searchQuery === undefined;
  const visibleIssues = issuesData.filter((i) => matchesIssueSearch(i, searchQuery ?? titleFilter));

  const itemProps: IssueItemProps = {
    updates: (issue) => {
      const unseenTabs = unseenTabsOf(issue);
      const updateTab = unseenUpdateTab(issue, profile?.email);
      const update = unseenUpdate(issue, profile?.email);
      // Its tab's own dot already says it (a status change has no tab's).
      const hasDot = update === "change" && !!updateTab && unseenTabs.includes(updateTab);
      return {
        onOpen: (tab = null) => {
          setSelectedTab(tab);
          setSelectedIssue(issue);
        },
        update: hasDot ? null : update,
        updateTab,
        unseenTabs,
      };
    },
    lightCard,
    showProject,
    showDates,
  };

  // Pages spanning multiple customers (the developer dashboard) don't pass a
  // fixed `slug` — fall back to the selected issue's own `_project` tag.
  const modal = selectedIssue && (
    <IssueDetailModal
      issue={selectedIssue}
      slug={slug ?? (selectedIssue as any)._project}
      onClose={() => {
        if (matchesIssueRef(selectedIssue, openIssueId ?? null)) onDeepLinkClose?.();
        setSelectedIssue(null);
      }}
      initialTab={
        matchesIssueRef(selectedIssue, openIssueId ?? null)
          ? (openIssueTab ?? initialModalTab)
          : (selectedTab ?? initialModalTab)
      }
    />
  );
  if (compact) {
    return (
      <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground flex flex-col w-full h-full ">
        <CardHeader
          className={`flex flex-row items-center justify-between flex-shrink-0 pt-[14px] pb-3 ${cornerRoom || "pr-10"}`}
        >
          <CardTitle className="body font-semibold flex items-center gap-2">
            <TitleIcon className={`h-4 w-4 ${titleIconColor}`} />
            {title}
          </CardTitle>
          <div className="flex items-center gap-2">
            {headerAction}
            {issuesData.length > 0 && (
              <span className="smalltext text-muted-foreground tabular-nums">
                {issuesData.length} issue{issuesData.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex-1 flex flex-col overflow-hidden px-2 pb-3">
          <CompactIssues loading={loading} issues={visibleIssues} {...itemProps} />
        </CardContent>
        {modal}
      </Card>
    );
  }

  return (
    <Card className="bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl text-foreground flex flex-col w-full h-full">
      {/* 24px on top, as on the sides and bottom (SPA-639). */}
      <CardHeader className="flex flex-col gap-2 flex-shrink-0 pt-6 pb-3">
        {/* One line: the title on the left; on the right search, View all and
            then the corner buttons (drag / expand / pin on the Dashboard, pin
            on Build), which float over the room kept for them. On phones the
            search and View all drop below the title. Without a search of its
            own (Build's is the page's), it's one line on phones too. */}
        {/* From sm up it never wraps, so search and View all stay level with
            the corner buttons even at half width: the search shrinks first,
            then the title truncates. */}
        <div className={`flex items-center gap-2 ${hasOwnSearch ? "flex-wrap sm:flex-nowrap" : ""} ${headerRowRoom}`}>
          <CardTitle className={`body font-semibold flex items-center gap-2 min-h-7 min-w-0 mr-auto ${headerTitleRoom}`}>
            <TitleIcon className={`h-4 w-4 shrink-0 ${titleIconColor}`} />
            <span className="truncate">{title}</span>
          </CardTitle>
          <div className={`flex items-center gap-2 ${hasOwnSearch ? "w-full sm:w-auto sm:shrink sm:min-w-0" : "shrink-0"}`}>
            {hasOwnSearch && (
              <div className="relative flex-1 min-w-[120px] sm:flex-none sm:w-52 sm:shrink">
                <Search className="absolute left-2.5 top-1/2 z-10 -translate-y-1/2 h-3.5 w-3.5 text-field-placeholder pointer-events-none" />
                <Input
                  type="text"
                  aria-label="Search by title or issue code"
                  placeholder="Search by title or code..."
                  value={titleFilter}
                  onChange={(e) => setTitleFilter(e.target.value)}
                  // Edged in the cards' color.
                  className="h-7 pl-8 border-surface-raised smalltext shadow-none"
                />
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 text-muted-foreground"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Collapse" : "View all"}
              <ArrowRight
                className={`ml-1 h-3 w-3 transition-transform ${expanded ? "rotate-90" : ""}`}
              />
            </Button>
            {headerButtons}
          </div>
        </div>
        {subtitle && <p className="smalltext text-muted-foreground -mt-1">{subtitle}</p>}
        {(headerAction || (sortBy && onSortByChange) || hasFilterOptions(filterState) || activeFilters > 0 || onViewModeChange) && (
        <div className="flex items-center gap-2 flex-wrap">
          {headerAction}
          {sortBy && onSortByChange && (
            <Select
              value={sortBy}
              onValueChange={(v) => onSortByChange(v as "updated" | "priority")}
            >
              <SelectTrigger
                className="h-7 w-[130px] shrink-0 gap-1.5 rounded-md border border-surface-line bg-surface-raised px-3 smalltext font-medium shadow-none ring-offset-background hover:bg-accent hover:text-accent-foreground focus:ring-1 focus:ring-ring [&>span]:truncate"
                onClick={(e) => e.stopPropagation()}
              >
                <ArrowUpDown className="h-3 w-3 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="updated" className="smalltext">
                  Last Updated
                </SelectItem>
                <SelectItem value="priority" className="smalltext">
                  Priority
                </SelectItem>
              </SelectContent>
            </Select>
          )}
          {(hasFilterOptions(filterState) || activeFilters > 0) && (
            <Popover open={filterOpen} onOpenChange={setFilterOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 smalltext gap-1.5 relative"
                  onClick={(e) => e.stopPropagation()}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Filter
                  {activeFilters > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center">
                      {activeFilters}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-96 p-4 bg-background border-border text-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <TaskFilterPanel filterState={filterState} activeFilters={activeFilters} />
              </PopoverContent>
            </Popover>
          )}
          {onViewModeChange && <ViewSwitcher value={viewMode} onChange={onViewModeChange} />}
        </div>
        )}
      </CardHeader>
      {activeFilters > 0 && (
        <div className="px-6 pb-3 -mt-1 flex-shrink-0">
          <ActiveFilterChips filterState={filterState} />
        </div>
      )}
      {/* A row of cards keeps 8px under it for its scrollbar: 16 + 8 makes the
          same 24px at the bottom as the other views. */}
      <CardContent className={cn("flex-1 overflow-hidden overflow-x-hidden", viewMode === "row" && "pb-4")}>
        <IssueViews
          loading={loading}
          issues={visibleIssues}
          viewMode={viewMode}
          emptyState={emptyState}
          selectedStatuses={selectedStatuses}
          expanded={expanded}
          scrollRef={scrollRef}
          slug={slug}
          {...itemProps}
        />
        {footer}
      </CardContent>
      {modal}
    </Card>
  );
}
