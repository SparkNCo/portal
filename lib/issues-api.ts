import { API_JSON_HEADERS as API_HEADERS, API_HEADERS as API_AUTH_HEADERS } from "@/lib/api-headers";
import { localDay } from "@/lib/utils";

// Uploads a file to Linear's storage through our backend (Linear's presigned
// URLs aren't CORS-enabled for the browser) and returns its asset URL — usable
// as a markdown image in a ticket's description.
export async function uploadIssueFile(file: File): Promise<{ name: string; url: string }> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/upload`, {
    method: "POST",
    // No Content-Type — the browser sets the multipart boundary itself.
    headers: API_AUTH_HEADERS,
    body: formData,
  });
  if (!res.ok) throw new Error(`Failed to upload ${file.name}`);
  const { name, url } = await res.json();
  return { name, url };
}

export interface CreateIssuePayload {
  title: string;
  description: string;
  priority: string;
  slug: string;
  type?: string;
  projectId?: string;
  projectMilestoneId?: string;
  estimate?: number;
  labelIds?: string[];
  /** Email of the portal user asking for the ticket (shown as "Requested by"). */
  requestedBy?: string;
}

// Linear tickets only show up in the portal when they belong to one of the
// customer's projects, so a Linear bug must pick one. Jira lists every ticket
// in the project (its "projects" here are epics), so there it stays optional.
export function isProjectRequired(projects: { id: string }[]): boolean {
  return !projects.some((p) => p.id.startsWith("jira:"));
}

// The last project a ticket was filed under, remembered in this browser for a
// few hours so filing several tickets in a row doesn't mean picking it every
// time. Keyed by customer and user. It's only a preselection: it's used only
// when the project is still in the list the server returns.
const LAST_PROJECT_TTL_MS = 8 * 60 * 60 * 1000;
const lastProjectKey = (slug: string, userId?: string | null) => `portal:last-project:${slug}:${userId ?? "anon"}`;

export function pickRememberedProject(
  raw: string | null,
  projects: { id: string }[],
  now = Date.now(),
): string | null {
  if (!raw) return null;
  try {
    const { projectId, savedAt } = JSON.parse(raw) as { projectId?: unknown; savedAt?: unknown };
    if (typeof projectId !== "string" || typeof savedAt !== "number") return null;
    if (now - savedAt > LAST_PROJECT_TTL_MS || savedAt > now) return null;
    return projects.some((p) => p.id === projectId) ? projectId : null;
  } catch {
    return null;
  }
}

export function recallLastProject(slug: string, userId: string | null | undefined, projects: { id: string }[]): string | null {
  try {
    return pickRememberedProject(localStorage.getItem(lastProjectKey(slug, userId)), projects);
  } catch {
    return null; // storage blocked (private mode, disabled site data)
  }
}

export function rememberLastProject(slug: string, userId: string | null | undefined, projectId: string) {
  try {
    localStorage.setItem(lastProjectKey(slug, userId), JSON.stringify({ projectId, savedAt: Date.now() }));
  } catch {
    // Only a convenience: nothing to do if storage is blocked.
  }
}

export async function postCreateIssue(payload: CreateIssuePayload) {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/create`, {
    method: "POST",
    headers: API_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    // The server says why when it has a reason (e.g. a completed project).
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "Failed to create issue");
  }
  return res.json();
}

// Moves a ticket to another status (PATCH /issues), the same call as the
// ticket modal's status picker. With a slug and actorEmail the backend also
// marks the change and notifies the initiative. Rejects when it didn't move
// (e.g. a Jira workflow with no step to that status), with the server's reason.
export async function patchIssueState(payload: {
  issueId: string;
  stateName: string;
  actorEmail?: string;
  slug?: string;
  issueCode?: string;
  issueType?: string | null;
}): Promise<void> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues`, {
    method: "PATCH",
    headers: API_HEADERS,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error ?? `Failed to move ticket to "${payload.stateName}"`);
  }
}

// One ticket by its id (Linear or `jira:…`), whatever its status — for
// tickets a project's list doesn't include (it returns at most 100, so older
// Done ones are often missing). Rejects when it's gone (e.g. purged).
export async function fetchIssueById(
  id: string,
): Promise<{ id: string; identifier?: string | null; title: string; branchName?: string | null }> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/by-id?id=${encodeURIComponent(id)}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Ticket not found");
  return res.json();
}

export async function fetchProjects(slug: string) {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/projects?slug=${encodeURIComponent(slug)}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to fetch projects");
  return res.json() as Promise<{ id: string; name: string }[]>;
}

// Soonest target date first; the ones without a date go last, in the order
// they came.
export function sortByTargetDate<T extends { targetDate?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (!a.targetDate || !b.targetDate) {
      return Number(!a.targetDate) - Number(!b.targetDate);
    }
    return a.targetDate.localeCompare(b.targetDate);
  });
}

// A release in the pickers, with its target date: "2.1: Admin Dashboard
// (Dec 4 2026)". The date is read as that day, not as UTC midnight.
export function releaseLabel(milestone: { name: string; targetDate?: string | null }): string {
  if (!milestone.targetDate) return milestone.name;
  const date = localDay(milestone.targetDate);
  const monthName = date.toLocaleDateString("en-US", { month: "short" });
  return `${milestone.name} (${monthName} ${date.getDate()} ${date.getFullYear()})`;
}

// A release still open to tickets: its target date is today or later, or it
// has none. One whose date passed is done (released) or late (past due), and
// isn't offered in the ticket's release picker. `today` is the local day,
// "YYYY-MM-DD".
export function isUpcomingRelease(milestone: { targetDate?: string | null }, today: string): boolean {
  return !milestone.targetDate || milestone.targetDate.slice(0, 10) >= today;
}

/** Today's local day as "YYYY-MM-DD" (not UTC's, which can be a day off). */
export function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// A project's milestones, for the pickers. Shown as "Releases" in the UI;
// the code, the API and Linear keep calling them milestones.
export async function fetchMilestones(projectId: string) {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/milestones?projectId=${encodeURIComponent(projectId)}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to fetch releases");
  return sortByTargetDate((await res.json()) as { id: string; name: string; targetDate: string | null }[]);
}
