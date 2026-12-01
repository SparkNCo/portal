"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { History, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { fetchQueryHistory, type QueryHistoryEntry, type SqlEdits } from "@/lib/query-api";
import { SqlUsed } from "./sql-used";

export const queryHistoryKey = (slug: string) => ["query-history", slug.toLowerCase()];

function outcome(entry: QueryHistoryEntry): string {
  const ran = entry.queries.filter((q) => q.status === "ok");
  if (ran.length === 0) {
    return entry.queries.some((q) => q.status === "failed") ? "Failed" : "Couldn't be answered";
  }
  const rows = ran.reduce((sum, q) => sum + (q.rowCount ?? 0), 0);
  return `${rows} ${rows === 1 ? "row" : "rows"}`;
}

function HistoryItem({
  entry,
  showUser,
  running,
  busy,
  onRun,
}: Readonly<{
  entry: QueryHistoryEntry;
  showUser: boolean;
  /** This one is running. */
  running: boolean;
  /** Any of them is. */
  busy: boolean;
  onRun: (entry: QueryHistoryEntry, sql?: SqlEdits) => Promise<boolean>;
}>) {
  const withSql = entry.queries.filter((q) => q.sql);
  const when = new Date(entry.last_run_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const details = [
    showUser ? (entry.user?.userName ?? entry.user?.email) : null,
    when,
    entry.queries.map((q) => q.dataSourceName).filter(Boolean).join(", "),
    outcome(entry),
  ].filter(Boolean);

  return (
    <li className="space-y-2 rounded-lg border border-surface-line bg-surface-raised p-4 text-foreground">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="smalltext !font-medium break-words">{entry.question}</p>
          <p className="smalltext text-muted-foreground break-words">
            {details.join(" · ")}
            {entry.edited_from && <span className="text-primary"> · SQL edited</span>}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 smalltext"
          disabled={busy || withSql.length === 0}
          title={withSql.length === 0 ? "No SQL was written for this one" : "Run the same SQL again"}
          aria-label={`Rerun: ${entry.question}`}
          onClick={() => void onRun(entry)}
        >
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RotateCw className="h-4 w-4" aria-hidden="true" />
          )}
          {running ? "Running…" : "Rerun"}
        </Button>
      </div>
      {withSql.map((q) => (
        <SqlUsed
          key={q.dataSourceId}
          sql={q.sql}
          label={entry.queries.length > 1 ? `SQL · ${q.dataSourceName}` : "SQL"}
          name={q.dataSourceName}
          disabled={busy}
          onRun={(sql) => onRun(entry, { [q.dataSourceId]: sql })}
        />
      ))}
    </li>
  );
}

// Past questions and their SQL, to run again as they were or edited. Your own;
// admins see everyone's.
export function QueryHistory({
  slug,
  showUser,
  runningId,
  onRun,
}: Readonly<{
  slug: string;
  showUser: boolean;
  runningId: string | null;
  onRun: (entry: QueryHistoryEntry, sql?: SqlEdits) => Promise<boolean>;
}>) {
  const query = useInfiniteQuery({
    queryKey: queryHistoryKey(slug),
    queryFn: ({ pageParam }) => fetchQueryHistory(slug, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.created_at : undefined),
  });
  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section aria-labelledby="history-heading" className="space-y-3">
      <h2 id="history-heading" className="body font-semibold flex items-center gap-2">
        <History className="h-4 w-4 text-primary" aria-hidden="true" />
        Past queries
      </h2>

      {query.isLoading && (
        <div role="status" className="space-y-2 animate-pulse">
          <span className="sr-only">Loading past queries…</span>
          {[0, 1].map((i) => (
            <div key={i} aria-hidden="true" className="h-20 rounded-lg bg-muted-foreground/10" />
          ))}
        </div>
      )}
      {query.isError && (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 smalltext text-red-400">
          Couldn&apos;t load the past queries.
          <button type="button" onClick={() => void query.refetch()} className="font-medium text-primary hover:underline">
            Try again
          </button>
        </p>
      )}
      {query.isSuccess && entries.length === 0 && (
        <p className="smalltext text-muted-foreground">The questions you ask show here, with their SQL, to run them again.</p>
      )}

      {entries.length > 0 && (
        <ul className="space-y-2" aria-label="Past queries">
          {entries.map((entry) => (
            <HistoryItem
              key={entry.id}
              entry={entry}
              showUser={showUser}
              running={runningId === entry.id}
              busy={runningId !== null}
              onRun={onRun}
            />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="smalltext"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
        >
          {query.isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Show more
        </Button>
      )}
    </section>
  );
}
