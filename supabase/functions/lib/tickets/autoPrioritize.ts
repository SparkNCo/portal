// @ts-nocheck
// SPA-760: after a bug or feature is created in the portal, the AI estimates
// its effort and it's put in the cycle it belongs to (cyclePlanner.ts). Runs
// in the background: a failure is logged and the ticket stays as created.
import { supabase } from "../../client.ts";
import { resolveCustomerUserIdBySlug } from "../../utils/slug.ts";
import type { TicketCustomer } from "./errors.ts";
import type { TicketsAdapter } from "./linear/issues.ts";
import { cycleCapacity, planCycle } from "./cyclePlanner.ts";
import { estimateEffort } from "./effortEstimate.ts";

const PRIORITY_ORDER: Record<string, number> = { urgent: 1, high: 2, medium: 3, low: 4 };

export type NewTicket = {
  id: string;
  type: "bug" | "feature";
  title: string;
  description: string;
  priority: string;
  // Already set by whoever created it: kept, and the AI isn't asked.
  estimate?: number | null;
};

// The weekly hours of each developer assigned to the initiative.
async function developerHours(customer: TicketCustomer): Promise<number[]> {
  // assignments.customer_id is the customer's user, not customers.customer_id.
  const customerUserId = await resolveCustomerUserIdBySlug("portal", customer.clientName);
  if (!customerUserId) return [];
  const { data, error } = await supabase
    .schema("portal")
    .from("assignments")
    .select("allocation")
    .eq("customer_id", customerUserId)
    .eq("role", "developer");
  if (error) throw new Error(error.message);
  return (data ?? []).map((a) => a.allocation ?? 0);
}

async function saveEstimate(tickets: TicketsAdapter, ticketId: string, estimate: number) {
  try {
    await tickets.updateIssue(ticketId, { estimate });
  } catch (err) {
    // E.g. a team without estimates. The cycle can still be worked out.
    console.error("[autoPrioritize] couldn't save the estimate:", err);
  }
}

async function assignCycle(customer: TicketCustomer, tickets: TicketsAdapter, ticket: NewTicket, estimate: number | null) {
  const capacity = cycleCapacity(await developerHours(customer));
  if (capacity === 0) {
    console.warn(`[autoPrioritize] ${customer.clientName} has no developers with hours: no cycle assigned`);
    return;
  }

  const [created, { currentCycleId, cycles }] = await Promise.all([tickets.getIssue(ticket.id), tickets.issueCycles(ticket.id)]);
  if (!created || cycles.length === 0) return;

  const others = await tickets.planningTickets(cycles.filter((c) => c.isActive).map((c) => c.id));
  const cycleId = planCycle(
    {
      id: ticket.id,
      priority: PRIORITY_ORDER[String(ticket.priority ?? "").toLowerCase()] ?? 0,
      estimate,
      createdAt: created.createdAt ?? new Date().toISOString(),
      cycleId: null,
      milestone: created.projectMilestone ?? null,
      progress: "not-started",
    },
    others,
    cycles,
    capacity,
  );

  // No cycle with room: out of the one the team's settings may have put it in.
  if (cycleId !== currentCycleId) await tickets.updateIssue(ticket.id, { cycleId });
}

export async function autoPrioritize(customer: TicketCustomer, tickets: TicketsAdapter, ticket: NewTicket): Promise<void> {
  try {
    let estimate = Number(ticket.estimate) || null;
    if (!estimate) {
      estimate = await estimateEffort(ticket.type, ticket.title, ticket.description);
      if (estimate) await saveEstimate(tickets, ticket.id, estimate);
    }
    await assignCycle(customer, tickets, ticket, estimate);
  } catch (err) {
    console.error(`[autoPrioritize] ${ticket.id} failed:`, err);
  }
}
