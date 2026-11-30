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
};

// past-due: its date passed with tickets still open · released: passed, all
// finished · ready / in-progress: the next one · planned: any later one.
export type ReleaseStatus = "past-due" | "released" | "ready" | "in-progress" | "planned";

export type Release = {
  number: string;
  milestoneIds: string[];
  milestoneNames: string[];
  projectNames: string[];
  targetDate: string | null;
  total: number;
  closed: number;
  status: ReleaseStatus;
};

// "2.1: MCP Auth" → "2.1"; null when the title doesn't start with a number
// (up to three digits first, so a year isn't one).
export function releaseNumber(title: string | null | undefined): string | null {
  return /^\s*v?(\d{1,3}(?:\.\d+)*)(?![\w.])/i.exec(title ?? "")?.[1] ?? null;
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
    total: group.reduce((sum, m) => sum + m.total, 0),
    closed: group.reduce((sum, m) => sum + m.closed, 0),
  }));
  releases.sort(byDate);

  const nextDate = releases.find((r) => r.targetDate && r.targetDate >= today)?.targetDate ?? null;
  return releases.map((r) => {
    const allClosed = r.closed === r.total;
    let status: ReleaseStatus = "planned";
    if (r.targetDate && r.targetDate < today) {
      status = allClosed ? "released" : "past-due";
    } else if (r.targetDate && r.targetDate === nextDate) {
      // Without tickets there's nothing ready to deploy.
      status = allClosed && r.total > 0 ? "ready" : "in-progress";
    }
    return { ...r, status };
  });
}
