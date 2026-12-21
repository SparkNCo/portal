// @ts-nocheck
// SPA-771: the client's approval of a release that's ready to deploy, kept on
// the customer row (migration 20261217140000_customers_release_approval.sql):
// one approval at a time, for one release number, with the date the client
// wants it deployed. The "Approve Release" button in the portal's header
// writes it; the release cards show it, so the developers know to deploy.
import { supabase } from "../client.ts";
import { notifyUsers } from "../utils/notify.ts";
import { escapeIlike, resolveCustomerUserIdBySlug } from "../utils/slug.ts";
import { roadmapForCustomer, ticketsForCustomer } from "../lib/tickets/provider.ts";
import { releaseNumber } from "../lib/tickets/releases.ts";

const SCHEMA = "portal";

// "2.1", "2.1.3": the release numbers lib/releases.ts reads from milestone titles.
const RELEASE_NUMBER_RE = /^\d+(?:\.\d+){1,3}$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class ApprovalError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type ReleaseApproval = {
  // The customer has the button at all (customers.release_approval_required).
  required: boolean;
  // The approved release's number, null when none is approved.
  release: string | null;
  // YYYY-MM-DD
  deployDate: string | null;
  approvedAt: string | null;
  // The approver's name (or email when they have none).
  approvedBy: string | null;
};

const displayName = (user: any): string | null => {
  if (!user) {
    return null;
  }
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return full || user.userName || user.email || null;
};

export async function getReleaseApproval(customerId: string): Promise<ReleaseApproval> {
  const { data, error } = await supabase.schema(SCHEMA)
    .from("customers")
    .select("release_approval_required, approved_release, approved_release_deploy_date, approved_release_by, approved_release_at")
    .eq("customer_id", customerId)
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }

  let approvedBy: string | null = null;
  if (data?.approved_release && data.approved_release_by) {
    const { data: user } = await supabase.schema(SCHEMA)
      .from("users")
      .select("firstName, lastName, userName, email")
      .eq("id", data.approved_release_by)
      .maybeSingle();
    approvedBy = displayName(user);
  }

  return {
    // Before the migration has run the column doesn't exist: no button.
    required: data?.release_approval_required === true,
    release: data?.approved_release ?? null,
    deployDate: data?.approved_release_deploy_date ?? null,
    approvedAt: data?.approved_release_at ?? null,
    approvedBy,
  };
}

// The client side of this initiative may approve: its customer, the
// stakeholders assigned to it, and admins (who preview it). Not developers:
// they deploy what was approved.
async function approverFor(email: string, customerId: string, slug: string) {
  const { data: user, error } = await supabase.schema(SCHEMA)
    .from("users")
    .select("id, role, customer_id, firstName, lastName, userName, email")
    .ilike("email", escapeIlike(email.trim()))
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  if (!user) {
    throw new ApprovalError("Your account isn't set up yet.", 403);
  }

  if (user.role === "admin") {
    return user;
  }
  if (user.role === "customer" && user.customer_id === customerId) {
    return user;
  }
  if (user.role === "stakeholder") {
    const customerUserId = await resolveCustomerUserIdBySlug(SCHEMA, slug);
    if (customerUserId) {
      const { data: assignment } = await supabase.schema(SCHEMA)
        .from("assignments")
        .select("id")
        .eq("customer_id", customerUserId)
        .eq("user_id", user.id)
        .eq("role", "stakeholder")
        .limit(1)
        .maybeSingle();
      if (assignment) {
        return user;
      }
    }
  }
  throw new ApprovalError("Only the client's team can approve a release.", 403);
}

async function assertRequired(customerId: string) {
  const approval = await getReleaseApproval(customerId);
  if (!approval.required) {
    throw new ApprovalError("This initiative doesn't use release approvals.", 400);
  }
  return approval;
}

// The initiative's developers (for the notification).
async function developerIds(slug: string): Promise<string[]> {
  const customerUserId = await resolveCustomerUserIdBySlug(SCHEMA, slug);
  if (!customerUserId) {
    return [];
  }
  const { data, error } = await supabase.schema(SCHEMA)
    .from("assignments")
    .select("user_id")
    .eq("customer_id", customerUserId)
    .eq("role", "developer");
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []).map((a) => a.user_id).filter(Boolean);
}

const formatDay = (isoDay: string) =>
  new Date(`${isoDay}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// Developers get it linked to their dashboard (where they see the release
// cards); admins and the rest of the client's team to Monitor. Best-effort.
async function notifyApproval(slug: string, actorEmail: string, action: string, release: string, preview: string | null) {
  const routeSlug = encodeURIComponent(slug.toLowerCase());
  const fields = {
    actorEmail,
    action,
    objectType: "release",
    objectId: release,
    objectTitle: `Release ${release}`,
    preview: preview ?? undefined,
  };
  try {
    const devs = await developerIds(slug);
    await Promise.all([
      notifyUsers({ ...fields, userIds: devs, link: `/${routeSlug}/developer` }),
      notifyUsers({ ...fields, userIds: [], includeAdmins: true, includeClientOf: slug, excludeUserIds: devs, link: `/${routeSlug}/monitor` }),
    ]);
  } catch (err) {
    console.error("[roadmap] release approval notification failed (non-fatal):", err);
  }
}

// POST { email, release, deployDate }
export async function approveRelease(customer: { customer_id: string }, slug: string, body: any): Promise<ReleaseApproval> {
  const { email, release, deployDate } = body ?? {};
  if (!email || typeof email !== "string") {
    throw new ApprovalError("email is required", 400);
  }
  if (typeof release !== "string" || !RELEASE_NUMBER_RE.test(release)) {
    throw new ApprovalError("release must be a release number, like 2.1", 400);
  }
  if (typeof deployDate !== "string" || !ISO_DAY_RE.test(deployDate) || Number.isNaN(Date.parse(deployDate))) {
    throw new ApprovalError("deployDate must be a date (YYYY-MM-DD)", 400);
  }

  const user = await approverFor(email, customer.customer_id, slug);
  await assertRequired(customer.customer_id);

  const { error } = await supabase.schema(SCHEMA)
    .from("customers")
    .update({
      approved_release: release,
      approved_release_deploy_date: deployDate,
      approved_release_by: user.id,
      approved_release_at: new Date().toISOString(),
    })
    .eq("customer_id", customer.customer_id);
  if (error) {
    throw new Error(error.message);
  }

  await notifyApproval(slug, user.email, "release_approved", release, `Deploy on ${formatDay(deployDate)}`);
  return await getReleaseApproval(customer.customer_id);
}

// DELETE { email }
export async function removeReleaseApproval(customer: { customer_id: string }, slug: string, body: any): Promise<ReleaseApproval> {
  const { email } = body ?? {};
  if (!email || typeof email !== "string") {
    throw new ApprovalError("email is required", 400);
  }

  const user = await approverFor(email, customer.customer_id, slug);
  const current = await assertRequired(customer.customer_id);
  if (!current.release) {
    return current;
  }

  const { error } = await supabase.schema(SCHEMA)
    .from("customers")
    .update({
      approved_release: null,
      approved_release_deploy_date: null,
      approved_release_by: null,
      approved_release_at: null,
    })
    .eq("customer_id", customer.customer_id);
  if (error) {
    throw new Error(error.message);
  }

  await notifyApproval(slug, user.email, "release_approval_removed", current.release, null);
  return await getReleaseApproval(customer.customer_id);
}

// SPA-776: who may mark an approved release as deployed: admins, and the
// developers assigned to this initiative. Not the client: they approve it.
async function deployerFor(email: string, slug: string) {
  const { data: user, error } = await supabase.schema(SCHEMA)
    .from("users")
    .select("id, role, email")
    .ilike("email", escapeIlike(email.trim()))
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  if (!user) {
    throw new ApprovalError("Your account isn't set up yet.", 403);
  }
  if (user.role === "admin") {
    return user;
  }
  if (user.role === "developer" && (await developerIds(slug)).includes(user.id)) {
    return user;
  }
  throw new ApprovalError("Only admins and this initiative's developers can mark a release as deployed.", 403);
}

// How many tickets go to the ticket system at once.
const BATCH = 5;

export type CompleteResult = {
  release: string;
  // Tickets moved from Approved to Done.
  moved: number;
  // Those that couldn't be moved (the ticket system refused).
  failed: { id: string; error: string }[];
};

// POST ?complete=1 { email, release }: every Approved ticket of the approved
// release goes to Done (deployed), so its card shows Released. Only while
// that release is the approved one. The tickets that fail are reported, the
// rest still move; calling it again retries only what's still Approved.
export async function completeRelease(customer: any, slug: string, body: any): Promise<CompleteResult> {
  const { email, release } = body ?? {};
  if (!email || typeof email !== "string") {
    throw new ApprovalError("email is required", 400);
  }
  if (typeof release !== "string" || !RELEASE_NUMBER_RE.test(release)) {
    throw new ApprovalError("release must be a release number, like 2.1", 400);
  }

  const user = await deployerFor(email, slug);
  const approval = await getReleaseApproval(customer.customer_id);
  if (approval.release !== release) {
    throw new ApprovalError(`Release ${release} isn't approved.`, 409);
  }

  const roadmap = roadmapForCustomer(customer);
  const { releases } = await roadmap.releases();
  const milestoneIds = releases.filter((m) => releaseNumber(m.name) === release).map((m) => m.id);
  if (milestoneIds.length === 0) {
    throw new ApprovalError(`Release ${release} wasn't found.`, 404);
  }

  const ids = await roadmap.approvedTicketIds(milestoneIds);
  const tickets = ticketsForCustomer(customer);
  const failed: CompleteResult["failed"] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    const results = await Promise.allSettled(batch.map((id) => tickets.setIssueState(id, "Done")));
    results.forEach((result, j) => {
      if (result.status === "rejected") {
        failed.push({ id: batch[j], error: result.reason?.message ?? String(result.reason) });
      }
    });
  }
  if (failed.length > 0) {
    console.error(`[roadmap] release ${release}: ${failed.length} of ${ids.length} tickets not moved to Done`, failed);
  }

  const moved = ids.length - failed.length;
  if (moved > 0) {
    // The client's team and admins: it's out. Best-effort.
    try {
      await notifyUsers({
        actorEmail: user.email,
        action: "release_deployed",
        objectType: "release",
        objectId: release,
        objectTitle: `Release ${release}`,
        userIds: [],
        includeAdmins: true,
        includeClientOf: slug,
        link: `/${encodeURIComponent(slug.toLowerCase())}/monitor`,
      });
    } catch (err) {
      console.error("[roadmap] release deployed notification failed (non-fatal):", err);
    }
  }
  return { release, moved, failed };
}
