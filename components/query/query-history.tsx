"use client";

import { useId, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Code, History, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { fetchQueryHistory, type QueryHistoryEntry, type SqlEdits } from "@/lib/query-api";
import { SqlBlock } from "./sql-used";

export const queryHistoryKey = (slug: string) => ["query-history", slug.toLowerCase()];

function HistoryItem({
  entry,
  running,
  busy,
  onRun,
}: Readonly<{
  entry: QueryHistoryEntry;
  /** This one is running. */
  running: boolean;
  /** Any of them is. */
  busy: boolean;
  onRun: (entry: QueryHistoryEntry, sql?: SqlEdits) => Promise<boolean>;
}>) {
  const [showSql, setShowSql] = useState(false);
  const sqlId = useId();
  const withSql = entry.queries.filter((q) => q.sql);
  const hasSql = withSql.length > 0;
  const when = new Date(entry.last_run_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const details = [entry.user?.userName ?? entry.user?.email, when].filter(Boolean);

  return (
    <li className="space-y-3 rounded-lg border border-surface-line bg-surface-raised p-4 text-foreground">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="smalltext !font-medium break-words">{entry.question}</p>
          <p className="smalltext text-muted-foreground break-words">{details.join(" · ")}</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {hasSql && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="smalltext"
              aria-expanded={showSql}
              aria-controls={sqlId}
              aria-label={`${showSql ? "Hide" : "See"} the SQL: ${entry.question}`}
              onClick={() => setShowSql((s) => !s)}
            >
              <Code className="h-4 w-4" aria-hidden="true" />
              {showSql ? "Hide SQL" : "See SQL"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="smalltext"
            disabled={busy || !hasSql}
            title={hasSql ? "Run the same SQL again" : "No SQL was written for this one"}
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
      </div>
      {showSql && (
        <div id={sqlId} className="space-y-4">
          {withSql.map((q) => (
            <SqlBlock
              key={q.dataSourceId}
              sql={q.sql}
              label={entry.queries.length > 1 ? q.dataSourceName : undefined}
              name={q.dataSourceName}
              disabled={busy}
              // Unchanged, it's a plain rerun; changed, a new entry.
              onRun={(sql) => (sql === q.sql ? onRun(entry) : onRun(entry, { [q.dataSourceId]: sql }))}
            />
          ))}
        </div>
      )}
    </li>
  );
}

// The project's past questions, with who asked and when, a few at a time.
// "See SQL" opens each one's SQL, to run as it is (Use) or edited (Edit).
export function QueryHistory({
  slug,
  runningId,
  onRun,
}: Readonly<{
  slug: string;
  runningId: string | null;
  onRun: (entry: QueryHistoryEntry, sql?: SqlEdits) => Promise<boolean>;
}>) {
  const query = useInfiniteQuery({
    queryKey: queryHistoryKey(slug),
    queryFn: ({ pageParam }) => fetchQueryHistory(slug, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.last_run_at : undefined),
  });
  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section aria-labelledby="history-heading" className="space-y-3">
      <h2 id="history-heading" className="body font-semibold flex items-center gap-2">
        <History className="h-4 w-4 text-primary" aria-hidden="true" />
        Past queries
      </h2>

      {query.isLoading && (
        // <output>: a polite status for screen readers; spans inside, as it
        // only takes inline content.
        <output className="block space-y-2 animate-pulse">
          <span className="sr-only">Loading past queries…</span>
          {[0, 1].map((i) => (
            <span key={i} aria-hidden="true" className="block h-20 rounded-lg bg-muted-foreground/10" />
          ))}
        </output>
      )}
      {query.isError && (
        <p role="alert" className="flex flex-wrap items-center gap-x-2 smalltext text-red-400">
          {query.error?.message ?? "Couldn't load the past queries"}.
          <button type="button" onClick={() => void query.refetch()} className="font-medium text-primary hover:underline">
            Try again
          </button>
        </p>
      )}
      {query.isSuccess && entries.length === 0 && (
        <p className="smalltext text-muted-foreground">The questions asked about this project show here, to run them again.</p>
      )}

      {entries.length > 0 && (
        <ul className="space-y-2" aria-label="Past queries">
          {entries.map((entry) => (
            <HistoryItem
              key={entry.id}
              entry={entry}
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
