// The release cards on Monitor. A release is a number ("2.1") that one or more
// milestones start with ("2.1: MCP Auth", "2.1: Admin Dashboard"), whatever
// their project. No imports: unit-tested (tests/unit/releases.spec.ts).

export type ReleaseMilestone = {
  id: string;
  name: string;
  // YYYY-MM-DD
  targetDate: string | null;
  projectName: string | null;
  total: number;
  closed: number;
  // Done only: deployed (SPA-776). Missing from older answers.
  done?: number;
  // Where it's renamed in the ticket system.
  url?: string | null;
  // Its project is over.
  finished?: boolean;
};

// A milestone that isn't in any release card.
export type UnnumberedMilestone = Pick<ReleaseMilestone, "id" | "name" | "projectName" | "url" | "finished">;

// past-due: its date passed with tickets still open · released: passed, all
// finished, or every ticket Done (deployed, SPA-776) whatever the date ·
// ready / in-progress: the next one · planned: any later one.
export type ReleaseStatus = "past-due" | "released" | "ready" | "in-progress" | "planned";

export type Release = {
  number: string;
  milestoneIds: string[];
  milestoneNames: string[];
  projectNames: string[];
  // The latest of its milestones' dates.
  targetDate: string | null;
  // Its milestones have different dates (those without one aside).
  datesDiffer: boolean;
  milestones: Pick<ReleaseMilestone, "id" | "name" | "projectName" | "targetDate">[];
  total: number;
  closed: number;
  done: number;
  status: ReleaseStatus;
};

// "2.1: MCP Auth" → "2.1"; null when the title doesn't start with a release
// number: two to four numbers with dots between them.
export function releaseNumber(title: string | null | undefined): string | null {
  return /^\s*(\d+(?:\.\d+){1,3})(?!\.?\w)/.exec(title ?? "")?.[1] ?? null;
}

export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const unique = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => !!v))];

// Soonest date first; undated last; the same date by number (2.9 before 2.10).
function byDate(a: { number: string; targetDate: string | null }, b: { number: string; targetDate: string | null }) {
  if (a.targetDate !== b.targetDate) {
    if (!a.targetDate || !b.targetDate) {
      return a.targetDate ? -1 : 1;
    }
    return a.targetDate.localeCompare(b.targetDate);
  }
  return a.number.localeCompare(b.number, undefined, { numeric: true });
}

// The roadmap's milestone rows within a project (SPA-753): soonest target
// date at the top, undated last, the same date by name ("2.9" before "2.10").
export function byMilestoneTargetDate(
  a: { name?: string | null; targetDate?: string | null },
  b: { name?: string | null; targetDate?: string | null },
): number {
  const dateA = a.targetDate || null;
  const dateB = b.targetDate || null;
  if (dateA !== dateB) {
    if (!dateA || !dateB) return dateA ? -1 : 1;
    return dateA.localeCompare(dateB);
  }
  return (a.name ?? "").localeCompare(b.name ?? "", undefined, { numeric: true });
}

// The ones to give a number to, by project. Not those of projects that are over.
export function unnumberedMilestones(milestones: UnnumberedMilestone[]): UnnumberedMilestone[] {
  return milestones
    .filter((m) => !m.finished && !releaseNumber(m.name))
    .sort((a, b) => (a.projectName ?? "").localeCompare(b.projectName ?? "") || a.name.localeCompare(b.name));
}

export function buildReleases(milestones: ReleaseMilestone[], today: string): Release[] {
  const groups = new Map<string, ReleaseMilestone[]>();
  for (const m of milestones) {
    const number = releaseNumber(m.name);
    if (number) {
      groups.set(number, [...(groups.get(number) ?? []), m]);
    }
  }

  const releases = [...groups].map(([number, group]) => ({
    number,
    milestoneIds: group.map((m) => m.id),
    milestoneNames: unique(group.map((m) => m.name)),
    projectNames: unique(group.map((m) => m.projectName)),
    // Different dates across projects: the latest one counts.
    targetDate: group.map((m) => m.targetDate?.slice(0, 10) ?? null).reduce((a, b) => ((b ?? "") > (a ?? "") ? b : a), null),
    datesDiffer: unique(group.map((m) => m.targetDate?.slice(0, 10) ?? null)).length > 1,
    milestones: group.map(({ id, name, projectName, targetDate }) => ({ id, name, projectName, targetDate: targetDate?.slice(0, 10) ?? null })),
    total: group.reduce((sum, m) => sum + m.total, 0),
    closed: group.reduce((sum, m) => sum + m.closed, 0),
    done: group.reduce((sum, m) => sum + (m.done ?? 0), 0),
  }));
  releases.sort(byDate);

  // Deployed ones aren't the next one, whatever their date.
  const deployed = (r: { total: number; done: number }) => r.total > 0 && r.done === r.total;
  const nextDate = releases.find((r) => r.targetDate && r.targetDate >= today && !deployed(r))?.targetDate ?? null;
  return releases.map((r) => {
    const allClosed = r.closed === r.total;
    let status: ReleaseStatus = "planned";
    if (deployed(r)) {
      status = "released";
    } else if (r.targetDate && r.targetDate < today) {
      status = allClosed ? "released" : "past-due";
    } else if (r.targetDate && r.targetDate === nextDate) {
      // Without tickets there's nothing ready to deploy.
      status = allClosed && r.total > 0 ? "ready" : "in-progress";
    }
    return { ...r, status };
  });
}
