// The release cards' data, shared by the ticket-system adapters. No Deno
// imports: unit-tested from Node (tests/unit/releases.spec.ts). Which
// milestones make a release, and its color, are the portal's (lib/releases.ts).

export type ReleaseMilestone = {
  id: string;
  name: string;
  targetDate: string | null;
  projectName: string | null;
  // Canceled tickets left out.
  total: number;
  // Approved or Done.
  closed: number;
  // Done only: deployed (SPA-776). All of them done: the release is out.
  done: number;
  // Where it's renamed in the ticket system.
  url: string | null;
  // Its project is over (in production, completed or canceled).
  finished: boolean;
};

// A milestone that isn't a release, with nothing to count.
export type OtherMilestone = Pick<ReleaseMilestone, "id" | "name" | "projectName" | "url" | "finished">;

// "2.1: MCP Auth" → "2.1"; null when the title doesn't start with a release
// number. The same rule as the portal's lib/releases.ts.
export function releaseNumber(title: string | null | undefined): string | null {
  return /^\s*(\d+(?:\.\d+){1,3})(?!\.?\w)/.exec(title ?? "")?.[1] ?? null;
}

const CLOSED_STATES = new Set(["Approved", "Done"]);

// Starts with a number: worth counting its tickets.
export function mayBeRelease(name: string | null | undefined): boolean {
  return /^\s*\d/.test(name ?? "");
}

export function countReleaseTickets(
  milestones: Omit<ReleaseMilestone, "total" | "closed" | "done">[],
  tickets: { milestoneId: string; state: string; canceled: boolean }[],
): ReleaseMilestone[] {
  const counts = new Map(milestones.map((m) => [m.id, { total: 0, closed: 0, done: 0 }]));
  for (const ticket of tickets) {
    const count = counts.get(ticket.milestoneId);
    if (!count || ticket.canceled) continue;
    count.total++;
    if (CLOSED_STATES.has(ticket.state)) count.closed++;
    if (ticket.state === "Done") count.done++;
  }
  return milestones.map((m) => ({ ...m, ...counts.get(m.id)! }));
}
