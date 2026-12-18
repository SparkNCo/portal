// @ts-nocheck
// The ticket-system wrapper. Every call that used to go straight to Linear
// asks this for the right adapter instead:
//   ticketsForSlug(slug) — a customer's page (list tickets, create one…)
//   ticketsForId(id)     — a request that only carries a ticket/project id
//   ticketsForCustomer(row)
// The adapter is chosen from `customers.systems.tickets` (missing = Linear).
// Linear and Jira adapters take and return the same shapes.
import { supabase } from "../../client.ts";
import { escapeIlike } from "../../utils/slug.ts";
import { TicketError, type TicketCustomer } from "./errors.ts";
import { parseTicketId } from "./ids.ts";
import { ticketSystemOf } from "./ticketSystem.ts";
import { isCustomerProject, linearTickets, type TicketsAdapter } from "./linear/issues.ts";
import { jiraTickets } from "./jira/issues.ts";
import { linearRoadmap, type RoadmapAdapter } from "./linear/roadmap.ts";
import { jiraRoadmap } from "./jira/roadmap.ts";

const CUSTOMER_COLUMNS = "customer_id, clientName, linear_slug, linear_projects, systems";

// `slug` is the customer's URL name (clientName, matched case-insensitively).
export async function customerBySlug(slug: string): Promise<TicketCustomer | null> {
  const { data, error } = await supabase
    .schema("portal")
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .ilike("clientName", escapeIlike(slug))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// By the initiative's stable slug (mixed casing in old rows).
export async function customerByLinearSlug(linearSlug: string): Promise<TicketCustomer | null> {
  const { data, error } = await supabase
    .schema("portal")
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .ilike("linear_slug", escapeIlike(linearSlug))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function customerById(customerId: string): Promise<TicketCustomer | null> {
  const { data, error } = await supabase.schema("portal").from("customers").select(CUSTOMER_COLUMNS).eq("customer_id", customerId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export function ticketsForCustomer(customer: TicketCustomer): TicketsAdapter {
  return ticketSystemOf(customer.systems) === "jira" ? jiraTickets(customer) : linearTickets(customer);
}

export async function ticketsForSlug(slug: string): Promise<{ customer: TicketCustomer; tickets: TicketsAdapter }> {
  const customer = await customerBySlug(slug);
  if (!customer) throw new TicketError("Customer not found", 404);
  return { customer, tickets: ticketsForCustomer(customer) };
}

// The Jira customer a `jira:…` id belongs to.
async function jiraCustomerOf(customerId: string): Promise<TicketCustomer> {
  const customer = await customerById(customerId);
  if (!customer || ticketSystemOf(customer.systems) !== "jira") throw new TicketError("Ticket not found", 404);
  return customer;
}

// A Linear id needs no customer (one workspace); a Jira id names its own.
export async function ticketsForId(id: string): Promise<TicketsAdapter> {
  const parsed = parseTicketId(id);
  if (parsed.system === "linear") return linearTickets(null);
  return jiraTickets(await jiraCustomerOf(parsed.customerId));
}

// Whether a ticket is one of this customer's: a Jira id names its customer;
// a Linear ticket has to sit in one of the customer's initiative projects
// (the same rule the portal's lists use).
export async function issueBelongsToCustomer(customer: TicketCustomer, issue: { id: string; project?: { id?: string } | null }): Promise<boolean> {
  const parsed = parseTicketId(issue.id);
  if (parsed.system === "jira") return parsed.customerId === customer.customer_id;
  if (ticketSystemOf(customer.systems) !== "linear") return false;
  const projectId = issue.project?.id;
  return !!projectId && (await isCustomerProject(customer, projectId));
}

// ── Roadmap ───────────────────────────────────────────────────────────────

export function roadmapForCustomer(customer: TicketCustomer): RoadmapAdapter {
  return ticketSystemOf(customer.systems) === "jira" ? jiraRoadmap(customer) : linearRoadmap(customer);
}

// For requests that only carry a cycle / project / milestone id.
export async function roadmapForId(id: string): Promise<RoadmapAdapter> {
  const parsed = parseTicketId(id);
  if (parsed.system === "linear") return linearRoadmap(null);
  return jiraRoadmap(await jiraCustomerOf(parsed.customerId));
}
