// Admin → Hours: every developer's logged hours, combined. The fetch and the
// pure aggregation the page draws (totals, per project, per week, logged vs
// allocated); the aggregation has no React or network so the unit tests
// (tests/unit/admin-hours.spec.ts) can call it directly.

import type { HoursLogEntry } from "./hours-api";
import type { LoggedTicket } from "../supabase/functions/hours/hoursRules";

export type AdminHoursEntry = {
  id: string;
  developer_id: string;
  developer_email: string;
  project_slug: string;
  project_name: string;
  hours: number | string; // numeric(3,1): may come back as a string
  worked_on: string; // YYYY-MM-DD
  tickets: { id?: string; code?: string; title?: string }[];
  issue_ids?: string[];
  summary: string | null;
  created_at?: string;
};

export type AdminAllocation = {
  developer_id: string;
  project_slug: string;
  project_name: string;
  allocation: number; // hours per week
};

export type AdminDeveloper = { id: string; email: string; name: string };

export type AdminHoursOverview = {
  from: string;
  to: string;
  entries: AdminHoursEntry[];
  allocations: AdminAllocation[];
  developers: AdminDeveloper[];
};

// As the shared line chart and day details take it (hours-line-chart.tsx).
export function toHoursLogEntry(e: AdminHoursEntry): HoursLogEntry {
  return {
    id: e.id,
    developer_id: e.developer_id,
    developer_email: e.developer_email,
    project_slug: e.project_slug,
    project_name: e.project_name,
    hours: hoursOf(e),
    worked_on: e.worked_on,
    issue_ids: e.issue_ids ?? [],
    tickets: (e.tickets ?? []).flatMap((t): LoggedTicket[] =>
      t.id ? [{ id: t.id, code: t.code ?? null, title: t.title ?? null }] : [],
    ),
    summary: e.summary,
    created_at: e.created_at ?? "",
    updated_at: e.created_at ?? "",
  };
}

export type HoursFilters = { projectSlug?: string; developerId?: string };

const DAY_MS = 86_400_000;

export const hoursOf = (e: Pick<AdminHoursEntry, "hours">): number => Number(e.hours) || 0;

// Half-hour data, so one decimal is exact; drops a trailing ".0".
export const formatHours = (h: number): string => String(Math.round(h * 10) / 10);

const toUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Days in an inclusive range: 2026-12-01 → 2026-12-07 is 7.
export function daysInRange(from: string, to: string): number {
  return Math.max(0, Math.round((toUtc(to) - toUtc(from)) / DAY_MS) + 1);
}

// The Monday of the week the day falls in.
export function weekStart(iso: string): string {
  const ms = toUtc(iso);
  const day = new Date(ms).getUTCDay(); // 0 = Sunday
  return toIso(ms - ((day + 6) % 7) * DAY_MS);
}

export function filterEntries(entries: AdminHoursEntry[], { projectSlug, developerId }: HoursFilters) {
  return entries.filter(
    (e) => (!projectSlug || e.project_slug === projectSlug) && (!developerId || e.developer_id === developerId),
  );
}

export type ProjectTotal = { slug: string; name: string; hours: number; share: number; developers: number };

// Most hours first; share is of the total shown (0–1).
export function totalsByProject(entries: AdminHoursEntry[]): ProjectTotal[] {
  const bySlug = new Map<string, { name: string; hours: number; devs: Set<string> }>();
  for (const e of entries) {
    const row = bySlug.get(e.project_slug) ?? { name: e.project_name, hours: 0, devs: new Set<string>() };
    row.hours += hoursOf(e);
    row.devs.add(e.developer_id);
    bySlug.set(e.project_slug, row);
  }
  const total = entries.reduce((sum, e) => sum + hoursOf(e), 0);
  return [...bySlug.entries()]
    .map(([slug, r]) => ({ slug, name: r.name, hours: r.hours, share: total ? r.hours / total : 0, developers: r.devs.size }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
}

export const OTHER_SERIES = "__other__";

export type WeeklySeries = { key: string; name: string };
export type WeeklyRow = { week: string } & Record<string, number | string>;

// One row per week of the range (empty weeks included, so gaps show), one
// numeric column per project. Past `maxSeries` projects the smallest are
// summed into OTHER_SERIES, or the stacked bars stop being readable.
export function weeklyByProject(
  entries: AdminHoursEntry[],
  from: string,
  to: string,
  maxSeries = 7,
): { rows: WeeklyRow[]; series: WeeklySeries[] } {
  const projects = totalsByProject(entries);
  const shown = projects.length > maxSeries ? projects.slice(0, maxSeries - 1) : projects;
  const shownSlugs = new Set(shown.map((p) => p.slug));
  const series: WeeklySeries[] = shown.map((p) => ({ key: p.slug, name: p.name }));
  if (projects.length > shown.length) series.push({ key: OTHER_SERIES, name: "Other" });

  const rows = new Map<string, WeeklyRow>();
  for (let ms = toUtc(weekStart(from)); ms <= toUtc(to); ms += 7 * DAY_MS) {
    const week = toIso(ms);
    rows.set(week, Object.fromEntries([["week", week], ...series.map((s) => [s.key, 0])]) as WeeklyRow);
  }
  for (const e of entries) {
    const row = rows.get(weekStart(e.worked_on));
    if (!row) continue;
    const key = shownSlugs.has(e.project_slug) ? e.project_slug : OTHER_SERIES;
    row[key] = (row[key] as number) + hoursOf(e);
  }
  return { rows: [...rows.values()], series };
}

export type AllocationRow = {
  projectSlug: string;
  projectName: string;
  developerId: string;
  developerName: string;
  logged: number;
  // Weekly allocation × weeks in the range; null when not assigned there.
  allocated: number | null;
  // logged / allocated (1 = on plan); null without an allocation.
  usage: number | null;
};

// Every developer–project pair with hours or an assignment: logged in the
// range against what their weekly allocation adds up to over it.
export function loggedVsAllocated(
  entries: AdminHoursEntry[],
  allocations: AdminAllocation[],
  developers: AdminDeveloper[],
  from: string,
  to: string,
): AllocationRow[] {
  const weeks = daysInRange(from, to) / 7;
  const devName = new Map(developers.map((d) => [d.id, d.name]));
  const pairs = new Map<string, AllocationRow>();
  const pair = (projectSlug: string, projectName: string, developerId: string, fallbackName: string) => {
    const key = `${projectSlug}\u0000${developerId}`;
    let row = pairs.get(key);
    if (!row) {
      row = {
        projectSlug,
        projectName,
        developerId,
        developerName: devName.get(developerId) ?? fallbackName,
        logged: 0,
        allocated: null,
        usage: null,
      };
      pairs.set(key, row);
    }
    return row;
  };

  for (const a of allocations) {
    const row = pair(a.project_slug, a.project_name, a.developer_id, a.developer_id);
    row.allocated = (row.allocated ?? 0) + a.allocation * weeks;
  }
  for (const e of entries) {
    pair(e.project_slug, e.project_name, e.developer_id, e.developer_email).logged += hoursOf(e);
  }
  for (const row of pairs.values()) {
    row.usage = row.allocated ? row.logged / row.allocated : null;
  }
  return [...pairs.values()].sort(
    (a, b) => a.projectName.localeCompare(b.projectName) || b.logged - a.logged || a.developerName.localeCompare(b.developerName),
  );
}

export type HoursKpis = { total: number; projects: number; developers: number; perWeek: number };

export function hoursKpis(entries: AdminHoursEntry[], from: string, to: string): HoursKpis {
  const total = entries.reduce((sum, e) => sum + hoursOf(e), 0);
  const weeks = daysInRange(from, to) / 7;
  return {
    total,
    projects: new Set(entries.map((e) => e.project_slug)).size,
    developers: new Set(entries.map((e) => e.developer_id)).size,
    perWeek: weeks ? total / weeks : 0,
  };
}

export async function fetchAdminHours(from: string, to: string, accessToken: string): Promise<AdminHoursOverview> {
  const params = new URLSearchParams({ scope: "all", from, to });
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/hours?${params}`, {
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY!,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? "Failed to load hours");
  return body as AdminHoursOverview;
}
