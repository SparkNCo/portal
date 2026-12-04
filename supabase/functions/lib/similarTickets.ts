// Similar tickets come from the stored copies (portal.embeddings), which learn
// of a deletion up to a day later (linear-vector-sync), or never. This checks
// the matches against the ticket system before they're shown.
// No imports: unit-tested from Node (tests/unit/similar-tickets.spec.ts).

// `trashed`: the ticket system says it's deleted. `missing`: it doesn't return
// it (purged; in Jira also one the portal's account can't see).
export type GoneTickets = { trashed: string[]; missing: string[] };

type Options<T> = {
  matches: T[];
  limit: number;
  // Which of these ids are gone.
  check: (ids: string[]) => Promise<GoneTickets>;
  // Drops their stored copies. Only called for `trashed`: "missing" can be a
  // permissions problem, and shouldn't cost the search data.
  forget: (ids: string[]) => Promise<unknown>;
  timeoutMs?: number;
};

const CHECK_TIMEOUT_MS = 3_000;

// The first `limit` matches that still exist. If the check fails or takes too
// long, the matches as they are: a possibly deleted ticket beats no hint.
export async function withoutDeletedTickets<T extends { id: string }>({
  matches,
  limit,
  check,
  forget,
  timeoutMs = CHECK_TIMEOUT_MS,
}: Options<T>): Promise<T[]> {
  if (matches.length === 0) return [];

  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone: GoneTickets;
  try {
    gone = await Promise.race([
      check(matches.map((m) => m.id)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } catch (err) {
    console.error("[similar tickets] couldn't check for deleted ones:", err);
    return matches.slice(0, limit);
  } finally {
    clearTimeout(timer);
  }

  if (gone.trashed.length > 0) {
    try {
      await forget(gone.trashed);
    } catch (err) {
      console.error("[similar tickets] couldn't drop deleted ones:", err);
    }
  }

  const hidden = new Set([...gone.trashed, ...gone.missing]);
  return matches.filter((m) => !hidden.has(m.id)).slice(0, limit);
}
