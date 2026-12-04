export type PinnablePanelId =
  | "progress_pie_chart"
  | "software_kpis"
  | "roadmap_timeline"
  | "metrics_panel"
  // Build's ticket panels, each pinned on its own. On the Dashboard one search
  // filters the pinned ones (BUILD_TICKET_PANEL_IDS).
  | "bugs_list"
  | "build_product_decisions"
  | "build_acceptance_testing"
  | "build_recently_created"
  // Shown as "Refinement" (Backlog tickets); the id predates the rename and
  // stays, so panels people already pinned keep working.
  | "build_backlog"
  // Shown as "Awaiting Deployment" (Approved tickets); same reason.
  | "build_done";

// `fullWidth`: the width a panel is pinned with — as it shows on its own page.
// Build's ticket panels take the whole width there, so they're pinned
// full width; Monitor's charts sit two per row, so they're pinned half width.
// Only the starting width: it can still be changed on the Dashboard.
export const PINNABLE_PANELS: Record<
  PinnablePanelId,
  { label: string; sourceDashboard: "monitor" | "build"; fullWidth: boolean }
> = {
  progress_pie_chart: { label: "Project Status", sourceDashboard: "monitor", fullWidth: false },
  software_kpis: { label: "SDLC Metrics", sourceDashboard: "monitor", fullWidth: false },
  roadmap_timeline: { label: "Roadmap Timeline", sourceDashboard: "monitor", fullWidth: false },
  metrics_panel: { label: "Cycle & Issue Metrics", sourceDashboard: "monitor", fullWidth: false },
  bugs_list: { label: "Bugs", sourceDashboard: "build", fullWidth: true },
  build_product_decisions: { label: "Business Reviews", sourceDashboard: "build", fullWidth: true },
  build_acceptance_testing: { label: "Acceptance Testing", sourceDashboard: "build", fullWidth: true },
  build_recently_created: { label: "Recently Created", sourceDashboard: "build", fullWidth: true },
  build_backlog: { label: "Refinement", sourceDashboard: "build", fullWidth: true },
  build_done: { label: "Awaiting Deployment", sourceDashboard: "build", fullWidth: true },
};

// Build's ticket panels, in Build's order: on the Dashboard one search above
// the panels filters the ones pinned.
export const BUILD_TICKET_PANEL_IDS: PinnablePanelId[] = [
  "bugs_list",
  "build_product_decisions",
  "build_acceptance_testing",
  "build_recently_created",
  "build_backlog",
  "build_done",
];

export const isBuildTicketPanel = (panelId: string): boolean =>
  (BUILD_TICKET_PANEL_IDS as string[]).includes(panelId);

// The width a panel is pinned with (unknown ids: half, as before).
export function pinnedFullWidth(panelId: string): boolean {
  return PINNABLE_PANELS[panelId as PinnablePanelId]?.fullWidth ?? false;
}

export const DEFAULT_PANEL_IDS: PinnablePanelId[] = [
  "progress_pie_chart",
  "software_kpis",
  "build_product_decisions",
  "build_acceptance_testing",
];
