"use client";

import { Header } from "@/components/headerDashboard";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { smoothScrollTo } from "@/lib/smooth-scroll";
import { useParams } from "next/navigation";
import { RequestProjectDialog } from "@/components/client/request-project-dialog";
import { MarkAllSeenButton } from "@/components/client/mark-all-seen-button";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { API_HEADERS } from "@/lib/api-headers";
import { Button } from "@/components/components/ui/button";
import { AlertTriangle, ChevronDown, Loader2 } from "lucide-react";
import {
  usePinnedPanels,
  usePinnedPanelsOwnerId,
  useDashboardReadOnly,
  useReorderPinnedPanels,
  useAddPanels,
  useTogglePanelWidth,
  useUnpinPanel,
} from "@/hooks/use-pinned-panels";
import { PinnedPanelRenderer, dashboardTicketPanels } from "@/components/dashboard/pinned-panel-renderer";
import { SortablePinnedPanel } from "@/components/dashboard/sortable-pinned-panel";
import { DEFAULT_PANEL_IDS, isBuildTicketPanel, type PinnablePanelId } from "@/lib/pinnable-panels";
import { safeDecodeURIComponent } from "@/lib/utils";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { AskProject } from "@/components/dashboard/ask-project";

export async function fetchIssues(slug: string, ticketStatuses: string[] = []) {
  const statuses = [...new Set(ticketStatuses)];

  const params = new URLSearchParams({
    slug,
    ticket_statuses: statuses.join(","),
  });
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues?${params.toString()}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to fetch issues");
  return res.json();
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export async function fetchPoliciesStatus(userId: string) {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/agreePolicies/check?user_id=${userId}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to fetch policy status");
  return res.json();
}

export default function ClientDashboard() {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;
  const slug = customerSlug ?? urlSlug ?? profile?.linear_slug ?? "";
  const [selectedProjects, setSelectedProjects] = useState<Set<string>>(
    new Set(),
  );

  // 🔹 Issues query
  const {
    data: issuesData,
    isLoading: issuesLoading,
    isFetching: issuesFetching,
    error: issuesError,
    refetch: refetchIssues,
  } = useQuery({
    queryKey: ["linear-issues", slug],
    queryFn: () => fetchIssues(slug),
    enabled: !!slug,
    retry: 3,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
  });

  const allIssues: any[] = issuesData ?? [];

  const pinnedPanelsUserId = usePinnedPanelsOwnerId();
  // Stakeholders see the customer's Dashboard as it is (see useDashboardReadOnly).
  const dashboardReadOnly = useDashboardReadOnly();
  const { data: pinnedPanels } = usePinnedPanels(pinnedPanelsUserId);
  const reorderPinnedPanels = useReorderPinnedPanels(pinnedPanelsUserId);
  const addPanels = useAddPanels(pinnedPanelsUserId);
  const togglePanelWidth = useTogglePanelWidth(pinnedPanelsUserId);
  const unpinPanel = useUnpinPanel(pinnedPanelsUserId);
  // "View your dashboard": down to the pinned panels, the divider just under
  // the sticky header (80px).
  const dashboardStartRef = useRef<HTMLHRElement>(null);
  const stopScrollRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopScrollRef.current?.(), []);
  const scrollToDashboard = () => {
    if (!dashboardStartRef.current) return;
    stopScrollRef.current?.();
    stopScrollRef.current = smoothScrollTo(dashboardStartRef.current, 80);
  };

  const dndSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const handlePinnedPanelsDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id || !pinnedPanels) return;

    const oldIndex = pinnedPanels.findIndex((p) => p.panel_id === active.id);
    const newIndex = pinnedPanels.findIndex((p) => p.panel_id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(pinnedPanels, oldIndex, newIndex);
    reorderPinnedPanels.mutate(reordered.map((p) => p.panel_id));
  };

  const pinnedIds = new Set(pinnedPanels?.map((p) => p.panel_id) ?? []);

  // Build's ticket panels, pinned one by one. No search here: that's on Build.
  const ticketPanelById = new Map(
    dashboardTicketPanels(
      allIssues.filter((i: any) => selectedProjects.size === 0 || selectedProjects.has(i.project?.id)),
      issuesLoading,
    ).map((p) => [p.panelId, p]),
  );
  const missingDefaultPanels = DEFAULT_PANEL_IDS.filter(
    (id) => !pinnedIds.has(id),
  );

  const projects: { id: string; name: string }[] = Array.from(
    new Map(
      allIssues
        .filter((i: any) => i.project?.id && i.project?.name)
        .map((i: any) => [
          i.project.id,
          { id: i.project.id, name: i.project.name },
        ]),
    ).values(),
  );

  const toggleProject = (id: string) =>
    setSelectedProjects((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  return (
    <div className="min-h-screen">
      <Header
        title="Dashboard"
        subtitle={`Welcome back, ${capitalize(profile?.firstName ?? profile?.userName ?? profile?.email ?? "User")}`}
        subtitleClassName="smalltext"
        // Top right of the page, above everything (the Ask panel included).
        actions={
          <>
            <MarkAllSeenButton issues={allIssues} />
            <RequestProjectDialog slug={slug} requestedBy={profile?.email} compact />
          </>
        }
      />
      <div className="p-4 md:p-6 space-y-6 ">
        {/* Global query (SPA-582): ask about this project's documents, tests
            and issues. The headline feature: it nearly fills the screen. */}
        <AskProject slug={slug} hero />
        {issuesError && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Failed to load your issues — panels below may be showing
              incomplete data.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 shrink-0"
              onClick={() => refetchIssues()}
              disabled={issuesFetching}
            >
              {issuesFetching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              {issuesFetching ? "Retrying…" : "Retry"}
            </Button>
          </div>
        )}
        {/* Project filter buttons (All / per-project) hidden for now — may
            come back later. `selectedProjects` stays wired into the pinned
            panels below (progress_pie_chart, Build's ticket panels), currently
            always empty so nothing is
            filtered out. */}

        {/* Under the Ask panel, which nearly fills the screen: says the
            pinned panels are below, and takes you there. The arrows are
            decorative; the text names the button. */}
        <div className="flex flex-col items-center gap-1 pt-2">
          <button
            type="button"
            onClick={scrollToDashboard}
            className="group flex flex-col items-center gap-1 rounded-md px-3 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="smalltext">View your dashboard</span>
            <span className="flex flex-col items-center text-primary" aria-hidden="true">
              <ChevronDown className="h-5 w-5 motion-safe:animate-nudge-down" />
              <ChevronDown className="-mt-3 h-5 w-5 motion-safe:animate-nudge-down [animation-delay:200ms]" />
            </span>
          </button>
          <hr ref={dashboardStartRef} className="mt-2 w-full border-surface-line" />
        </div>

        {pinnedPanels && pinnedPanels.length > 0 ? (
          <DndContext
            sensors={dndSensors}
            collisionDetection={closestCenter}
            onDragEnd={handlePinnedPanelsDragEnd}
          >
            <SortableContext
              items={pinnedPanels.map((p) => p.panel_id)}
              strategy={rectSortingStrategy}
            >
              {/* Negative margin on mobile only, cancelling the page's own
                  p-4 so panels reach the screen edges — "Your Panels" and
                  the request button above stay inset since they're outside
                  this div. sm+ reverts to the normal contained grid. */}
              <div className="-mx-4 sm:mx-0 grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
                {pinnedPanels.map((pin) => (
                  <SortablePinnedPanel
                    key={pin.panel_id}
                    id={pin.panel_id}
                    fullWidth={pin.full_width}
                    toolbarInside={isBuildTicketPanel(pin.panel_id)}
                    readOnly={dashboardReadOnly}
                    onToggleWidth={() =>
                      togglePanelWidth.mutate({
                        panelId: pin.panel_id,
                        fullWidth: !pin.full_width,
                      })
                    }
                    onUnpin={() => unpinPanel.mutate(pin.panel_id)}
                  >
                    {(toolbar) => (
                    <PinnedPanelRenderer
                      panelId={pin.panel_id as PinnablePanelId}
                      slug={slug}
                      allIssues={allIssues}
                      selectedProjectIds={selectedProjects}
                      ticketPanel={ticketPanelById.get(pin.panel_id)}
                      headerButtons={toolbar}
                      hidePinButton
                    />
                    )}
                  </SortablePinnedPanel>
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : (
          // Tall enough to be worth scrolling to from "View your dashboard".
          <div className="flex min-h-[50svh] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/40 p-10 text-center">
            <p className="smalltext text-muted-foreground">
              {dashboardReadOnly
                ? "No panels on this dashboard yet. They're added by the project's owner."
                : "Pin your favorite panels from Monitor or Build to see them here."}
            </p>
            {!dashboardReadOnly && missingDefaultPanels.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => addPanels.mutate(missingDefaultPanels)}
                disabled={addPanels.isPending}
              >
                Add default panels
              </Button>
            )}
          </div>
        )}
      </div>

    </div>
  );
}
