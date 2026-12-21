// @ts-nocheck
// Roadmap timeline data, through the ticket-system wrapper (Linear or the
// customer's Jira — lib/tickets/provider.ts, adapters in
// lib/tickets/{linear,jira}/roadmap.ts).
//
//   ?slug=&group=active|completed|upcoming[&projectsAfter=]
//       → { initiative: { id, projects: { pageInfo, nodes } }, cycles }
//   ?projectCycles={ids}&cycles={ids}
//       → { projectId: [ids of those cycles it has tickets in] }
//   ?slug=&releases=1      → { releases: milestones that start with a number,
//                             with their ticket counts (the release cards),
//                             others: the rest, in projects that aren't over,
//                             approval: the client's release approval (SPA-771) }
//   POST   ?slug=&approval=1 { email, release, deployDate } → approves a release
//   DELETE ?slug=&approval=1 { email }                      → removes the approval
//       (both answer the new approval; releaseApproval.ts)
//   POST   ?slug=&complete=1 { email, release }         → the approved release's
//       Approved tickets to Done (SPA-776) → { release, moved, failed }
//   ?milestoneIds={ids}[&cycleId=][&projectId=][&after=]
//                                                   → issues of several milestones
//   ?cycleId=[&projectId=][&milestoneId=][&after=]  → issues in a cycle
//   ?cycleId=&slug=[&after=]                        → a whole cycle: the
//                                                     customer's issues in it
//   ?milestoneId= | ?projectId= [&after=]           → issues of a milestone / project
import { corsHeaders } from "../utils/headers.ts";
import { TicketError } from "../lib/tickets/errors.ts";
import { customerBySlug, roadmapForCustomer, roadmapForId } from "../lib/tickets/provider.ts";
import { ApprovalError, approveRelease, completeRelease, getReleaseApproval, removeReleaseApproval } from "./releaseApproval.ts";

const EMPTY_PAGE = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const idList = (value: string | null) => (value ?? "").split(",").map((id) => id.trim()).filter(Boolean);

// An issue list: a cycle's (optionally narrowed), else a milestone's or a project's.
async function issues(searchParams: URLSearchParams) {
  const after = searchParams.get("after");
  const cycleId = searchParams.get("cycleId");
  const projectId = searchParams.get("projectId");
  const milestoneId = searchParams.get("milestoneId");
  const milestoneIds = idList(searchParams.get("milestoneIds"));

  if (milestoneIds.length > 0) {
    // One customer's milestones: all from the same ticket system.
    return await (await roadmapForId(milestoneIds[0])).milestonesIssues(milestoneIds, after, cycleId, projectId);
  }
  if (cycleId && !projectId && !milestoneId) {
    // A whole cycle (its column header): only this customer's tickets in it,
    // so the customer is needed (the slug), not just the cycle's id.
    const rawSlug = searchParams.get("slug");
    const customer = rawSlug ? await customerBySlug(decodeURIComponent(rawSlug)) : null;
    if (!customer) throw new TicketError("A whole cycle needs the customer's slug", 400);
    return await roadmapForCustomer(customer).cycleIssues(cycleId, after, null, null);
  }
  if (cycleId) {
    return await (await roadmapForId(cycleId)).cycleIssues(cycleId, after, projectId, milestoneId);
  }
  if (milestoneId) {
    return await (await roadmapForId(milestoneId)).milestoneIssues(milestoneId, after);
  }
  return await (await roadmapForId(projectId!)).projectIssues(projectId!, after);
}

async function projectCycles(searchParams: URLSearchParams) {
  const projectIds = idList(searchParams.get("projectCycles"));
  const cycleIds = idList(searchParams.get("cycles"));
  if (projectIds.length === 0 || cycleIds.length === 0) return {};
  // One customer's projects: all from the same ticket system.
  return await (await roadmapForId(projectIds[0])).projectCycles(projectIds, cycleIds);
}

async function projects(searchParams: URLSearchParams) {
  const rawSlug = searchParams.get("slug");
  const slug = rawSlug ? decodeURIComponent(rawSlug) : null;
  if (!slug) return json({ error: "Missing slug" }, 400);

  const customer = await customerBySlug(slug);
  if (!customer) {
    console.error("[roadmap] no customer row for clientName", slug);
    throw new Error("Customer not found");
  }
  if (!customer.linear_slug) {
    console.error("[roadmap] customer has no linear_slug configured", { slug });
    return json({ error: "No Linear initiative configured" }, 400);
  }

  if (searchParams.has("releases")) {
    const [releases, approval] = await Promise.all([
      roadmapForCustomer(customer).releases(),
      getReleaseApproval(customer.customer_id),
    ]);
    return json({ ...releases, approval });
  }

  const projectsAfter = searchParams.get("projectsAfter");
  const rawGroup = searchParams.get("group");
  const group = rawGroup === "completed" || rawGroup === "upcoming" ? rawGroup : "active";

  const roadmap = roadmapForCustomer(customer);
  const data = await roadmap.projects(group, projectsAfter);

  // Cycles are fetched once, with the first page of the active group; the
  // completed/upcoming calls and "load more" pages skip them.
  const cycles = projectsAfter || group !== "active" ? EMPTY_PAGE : await roadmap.cycles(data?.initiative?.projects?.nodes ?? []);

  return json({ ...data, cycles });
}

// SPA-771: approving a release (POST) or removing the approval (DELETE).
// SPA-776: ?complete=1 marks the approved release as deployed.
async function approval(req: Request, searchParams: URLSearchParams) {
  const rawSlug = searchParams.get("slug");
  const slug = rawSlug ? decodeURIComponent(rawSlug) : null;
  if (!slug) {
    return json({ error: "Missing slug" }, 400);
  }
  const customer = await customerBySlug(slug);
  if (!customer) {
    return json({ error: "Customer not found" }, 404);
  }
  const body = await req.json().catch(() => ({}));
  if (searchParams.has("complete")) {
    return req.method === "POST" ? json(await completeRelease(customer, slug, body)) : json({ error: "Method not allowed" }, 405);
  }
  if (req.method === "POST") {
    return json(await approveRelease(customer, slug, body));
  }
  if (req.method === "DELETE") {
    return json(await removeReleaseApproval(customer, slug, body));
  }
  return json({ error: "Method not allowed" }, 405);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    const { searchParams } = new URL(req.url);
    if (searchParams.has("approval") || searchParams.has("complete")) {
      return await approval(req, searchParams);
    }
    if (searchParams.has("projectCycles")) {
      return json(await projectCycles(searchParams));
    }
    if (searchParams.get("milestoneIds") || searchParams.get("cycleId") || searchParams.get("milestoneId") || searchParams.get("projectId")) {
      return json(await issues(searchParams));
    }
    return await projects(searchParams);
  } catch (error) {
    if (error instanceof TicketError || error instanceof ApprovalError) return json({ error: error.message }, error.status);
    console.error("[roadmap] request failed", error.message);
    return json({ error: error.message }, 500);
  }
});
