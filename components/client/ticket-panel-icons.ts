import { Bug, CircleCheck, Clock, FlaskConical, ListTodo, PackageCheck, Scale, type LucideIcon } from "lucide-react";

// The icon left of each ticket panel's title, the same on its own page
// (Build) and pinned on the Dashboard. By panel id.
export const TICKET_PANEL_ICONS: Record<string, LucideIcon> = {
  // Waiting for the client's decision.
  build_product_decisions: Scale,
  // In UAT, for the client to test.
  build_acceptance_testing: FlaskConical,
  // Newest first.
  build_recently_created: Clock,
  // "Unscheduled": the backlog, not in a cycle yet.
  build_backlog: ListTodo,
  // "Awaiting Deployment": approved, not deployed yet.
  build_done: CircleCheck,
  // "Deployed": Done or Completed.
  build_deployed: PackageCheck,
  bugs_list: Bug,
};
