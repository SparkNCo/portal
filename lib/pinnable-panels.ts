export type PinnablePanelId =
  | "progress_pie_chart"
  | "software_kpis"
  | "roadmap_timeline"
  | "metrics_panel"
  // Build's ticket panels (Bugs, Business Reviews, Acceptance Testing,
  // Recently Created, Refinement, Awaiting Deployment), pinned together under
  // their one search. They used to be pinned one by one; the migration
  // 20261202120000_pin_build_tickets_together.sql turned those pins into this.
  | "build_tickets";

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
  build_tickets: { label: "Build Tickets", sourceDashboard: "build", fullWidth: true },
};

// The width a panel is pinned with (unknown ids: half, as before).
export function pinnedFullWidth(panelId: string): boolean {
  return PINNABLE_PANELS[panelId as PinnablePanelId]?.fullWidth ?? false;
}

export const DEFAULT_PANEL_IDS: PinnablePanelId[] = [
  "progress_pie_chart",
  "software_kpis",
  "build_tickets",
];
