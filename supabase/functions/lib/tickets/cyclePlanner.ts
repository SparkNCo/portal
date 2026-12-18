// SPA-760: which cycle a new ticket goes in, from its priority, its release,
// its effort in points and the hours of the initiative's developers.
// Pure logic, no Deno or network imports (autoPrioritize.ts does the calls).

export const EFFORT_POINTS = [1, 2, 3, 5, 8, 13] as const;

// What a ticket without an estimate counts for ("a few hours").
export const ASSUMED_POINTS = 3;

// Weekly hours on the initiative → points per cycle, highest first.
const POINTS_BY_HOURS = [
  { hours: 40, points: 21 },
  { hours: 20, points: 13 },
  { hours: 10, points: 8 },
  { hours: 5, points: 5 },
];

// The allocation is a free number: one between two steps counts as the lower
// one (30h → 13). Under 5h, a point per hour.
export function pointsForHours(hours: number | null | undefined): number {
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) return 0;
  return POINTS_BY_HOURS.find((step) => h >= step.hours)?.points ?? Math.floor(h);
}

// Points the initiative's developers can do in one cycle, all together.
export function cycleCapacity(weeklyHours: (number | null | undefined)[]): number {
  return weeklyHours.reduce((sum: number, hours) => sum + pointsForHours(hours), 0);
}

export type PlannedMilestone = { id: string; name?: string | null; targetDate?: string | null };

export type PlannedTicket = {
  id: string;
  // 1 urgent … 4 low, 0 none (Linear's numbers).
  priority: number;
  estimate: number | null;
  createdAt: string | null;
  cycleId: string | null;
  milestone: PlannedMilestone | null;
  // not-started: can still wait · started: being worked on · finished
  // (Approved, Done): only uses up points of the cycle it was done in.
  progress: "not-started" | "started" | "finished";
};

export type PlannedCycle = { id: string; number: number; startsAt?: string | null };

// "2.1: MCP Auth" → "2.1", the rule of lib/releases.ts.
function releaseNumber(title: string | null | undefined): string | null {
  return /^\s*(\d+(?:\.\d+){1,3})(?!\.?\w)/.exec(title ?? "")?.[1] ?? null;
}

// Milestones with the same number are one release, whatever their project.
const releaseKey = (m: PlannedMilestone) => releaseNumber(m.name) ?? `milestone:${m.id}`;

// The position of each release: soonest date first (the latest of its
// milestones' dates, like the release cards), then undated, by number.
function releaseOrder(tickets: PlannedTicket[]): Map<string, number> {
  const releases = new Map<string, { key: string; name: string; date: string }>();
  for (const { milestone } of tickets) {
    if (!milestone) continue;
    const key = releaseKey(milestone);
    const date = milestone.targetDate?.slice(0, 10) ?? "";
    const known = releases.get(key);
    if (!known || date > known.date) releases.set(key, { key, name: milestone.name ?? "", date });
  }
  const sorted = [...releases.values()].sort((a, b) => {
    if (a.date !== b.date) {
      if (!a.date || !b.date) return a.date ? -1 : 1;
      return a.date < b.date ? -1 : 1;
    }
    return a.name.localeCompare(b.name, "en", { numeric: true });
  });
  return new Map(sorted.map((release, index) => [release.key, index]));
}

// The order work is done in: the current release by descending priority, then
// the next release…, and last what isn't in any. Same spot: the oldest first.
export function sortByUrgency(tickets: PlannedTicket[]): PlannedTicket[] {
  const releases = releaseOrder(tickets);
  const releaseOf = (t: PlannedTicket) => (t.milestone ? releases.get(releaseKey(t.milestone))! : releases.size);
  const priorityOf = (t: PlannedTicket) => t.priority || 5;
  const createdOf = (t: PlannedTicket) => Date.parse(t.createdAt ?? "") || 0;
  return [...tickets].sort(
    (a, b) => releaseOf(a) - releaseOf(b) || priorityOf(a) - priorityOf(b) || createdOf(a) - createdOf(b),
  );
}

const pointsOf = (t: PlannedTicket) => (t.estimate && t.estimate > 0 ? t.estimate : ASSUMED_POINTS);

// Puts the points in the first cycle with room and returns its index, -1 when
// none has. A ticket bigger than a whole cycle starts in the first empty one
// and carries over into the next.
function takeRoom(used: number[], capacity: number, points: number): number {
  const index = used.findIndex((u) => u + points <= capacity || (points > capacity && u === 0));
  if (index === -1) return -1;
  let left = points;
  for (let i = index; i < used.length && left > 0; i++) {
    const taken = Math.min(left, Math.max(0, capacity - used[i]));
    used[i] += taken;
    left -= taken;
  }
  return index;
}

// The cycle for `ticket`, or null when there's no capacity or no cycle with
// room. Only `ticket` is placed. The points already taken are those of:
// - what's being worked on or finished in each cycle;
// - the tickets that go before it: in the cycle they're in or, without one,
//   in the first with room.
// Tickets that go after it and haven't been started don't hold it back, so an
// urgent ticket gets the current cycle even when low ones fill it.
export function planCycle(
  ticket: PlannedTicket,
  others: PlannedTicket[],
  cycles: PlannedCycle[],
  capacity: number,
): string | null {
  if (capacity <= 0 || cycles.length === 0) return null;

  // Jira sprints can be planned out of order: by date, undated ones last.
  const ordered = [...cycles].sort((a, b) => {
    const dateA = a.startsAt ? Date.parse(a.startsAt) : Infinity;
    const dateB = b.startsAt ? Date.parse(b.startsAt) : Infinity;
    return dateA === dateB ? a.number - b.number : dateA - dateB;
  });
  const indexOf = new Map(ordered.map((cycle, index) => [cycle.id, index]));
  const used = ordered.map(() => 0);

  const queue = sortByUrgency([...others.filter((t) => t.id !== ticket.id), ticket]);
  const position = queue.indexOf(ticket);
  const waiting: PlannedTicket[] = [];
  queue.forEach((other, i) => {
    if (other === ticket) return;
    const index = other.cycleId ? indexOf.get(other.cycleId) : undefined;
    const goesBefore = i < position;
    if (index !== undefined) {
      if (goesBefore || other.progress !== "not-started") used[index] += pointsOf(other);
    } else if (goesBefore && other.progress !== "finished") {
      waiting.push(other);
    }
  });
  for (const other of waiting) takeRoom(used, capacity, pointsOf(other));

  const index = takeRoom(used, capacity, pointsOf(ticket));
  return index === -1 ? null : ordered[index].id;
}
