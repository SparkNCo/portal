"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ChevronRight, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { Label } from "@/components/ui/label";
import type { QueryConnection } from "@/lib/data-sources-api";
import {
  type ConnectionAnswer,
  type QueryAnswer,
  type QueryHistoryEntry,
  type QueryResultTable,
  type SqlEdits,
  askQuestion,
  rerunQuery,
} from "@/lib/query-api";
import { smoothScrollTo } from "@/lib/smooth-scroll";
import { QueryHistory, queryHistoryKey } from "./query-history";
import { SqlUsed } from "./sql-used";

// "Ask a question" (SPA-492): ask in plain text and it's asked of every good
// connection at once — one whose structure was read and whose last read
// didn't fail, since the structure is what the AI writes from. The answers
// come back as one response: a single table with every connection's rows,
// each tagged with the database it came from.

const EXAMPLE = "Which 5 products sold the most units this year?";

function formatCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "—";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return value.toString();
  }
  // Objects/arrays (json columns, dates as objects…) as JSON, not "[object Object]".
  return JSON.stringify(value);
}

function rowCountLabel(count: number, truncated: boolean | undefined): string {
  if (truncated) {
    return `Showing the first ${count} rows; more matched.`;
  }
  return `${count} ${count === 1 ? "row" : "rows"}`;
}

function cellClass(value: unknown): string {
  const empty = value === null || value === undefined ? "text-muted-foreground" : "";
  const numeric = typeof value === "number" ? "text-right" : "";
  return `px-3 py-1.5 align-top ${empty} ${numeric}`;
}

// Result rows have no id of their own (and column names can repeat, e.g. two
// "count"), so each answer's columns and rows get one when it arrives.
function withIds<T>(items: T[]): { id: string; item: T }[] {
  return items.map((item) => ({ id: crypto.randomUUID(), item }));
}

function ResultTable({ table }: Readonly<{ table: QueryResultTable }>) {
  const columns = useMemo(() => withIds(table.columns ?? []), [table]);
  const rows = useMemo(() => withIds(table.rows ?? []), [table]);

  if (rows.length === 0) {
    return <p className="smalltext text-muted-foreground">The query ran and returned no rows.</p>;
  }

  return (
    <div className="space-y-2">
      <p className="smalltext text-muted-foreground">{rowCountLabel(rows.length, table.truncated)}</p>
      <div className="max-h-[28rem] overflow-auto rounded-md border border-border/60">
        <table className="w-full smalltext tabular-nums">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {columns.map((column) => (
                <th key={column.id} scope="col" className="px-3 py-2 text-left font-medium whitespace-nowrap">
                  {column.item}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border/60 hover:bg-muted/30">
                {columns.map((column, c) => (
                  <td key={column.id} className={cellClass(row.item[c])}>
                    {formatCell(row.item[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ErrorLine({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p role="alert" className="flex items-start gap-2 smalltext text-destructive">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

// One connection's answer: explanation, SQL, and its rows or why there are none.
type RunEditedSql = (dataSourceId: string, sql: string) => Promise<boolean>;

function AnswerBlock({
  answer,
  showTable = true,
  onRunSql,
}: Readonly<{
  answer: ConnectionAnswer;
  showTable?: boolean;
  /** Runs its SQL as edited; without it, the SQL is only shown. */
  onRunSql?: RunEditedSql;
}>) {
  const failed = !!answer.error;
  return (
    <div className="space-y-3">
      {answer.explanation && !failed && <p className="smalltext">{answer.explanation}</p>}
      {failed && <ErrorLine>{answer.error}</ErrorLine>}
      {answer.sql && (
        <SqlUsed
          sql={answer.sql}
          name={answer.dataSourceName}
          onRun={onRunSql && ((sql) => onRunSql(answer.dataSourceId, sql))}
        />
      )}
      {!failed && showTable && (
        <ResultTable table={{ columns: answer.columns ?? [], rows: answer.rows ?? [], truncated: answer.truncated }} />
      )}
    </div>
  );
}

// The single response for 2+ connections.
function CombinedResponse({
  answers,
  combined,
  onRunSql,
}: Readonly<{ answers: ConnectionAnswer[]; combined: QueryResultTable | null; onRunSql?: RunEditedSql }>) {
  const answered = answers.filter((a) => !a.error);
  const unanswerable = answers.filter((a) => a.unanswerable);
  const failed = answers.filter((a) => a.error && !a.unanswerable);

  return (
    <div className="space-y-4">
      {answered.length === 0 && failed.length === 0 && (
        <p className="smalltext text-muted-foreground">None of the connections hold what this question asks about.</p>
      )}

      {combined && (
        <div className="space-y-3">
          <p className="smalltext">
            Answered from {answered.length} connections: {answered.map((a) => a.dataSourceName).join(", ")}.
          </p>
          <ResultTable table={combined} />
          <details className="group">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 smalltext font-medium text-primary [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
              How each connection answered
            </summary>
            <div className="mt-2 space-y-3">
              {answered.map((a) => (
                <div key={a.dataSourceId} className="space-y-1.5">
                  <p className="smalltext font-medium">{a.dataSourceName}</p>
                  <AnswerBlock answer={a} showTable={false} onRunSql={onRunSql} />
                </div>
              ))}
            </div>
          </details>
        </div>
      )}

      {!combined &&
        answered.map((a) => (
          <section key={a.dataSourceId} aria-label={a.dataSourceName} className="space-y-2">
            <h3 className="smalltext font-semibold">{a.dataSourceName}</h3>
            <AnswerBlock answer={a} onRunSql={onRunSql} />
          </section>
        ))}

      {failed.map((a) => (
        <section key={a.dataSourceId} aria-label={a.dataSourceName} className="space-y-2">
          <h3 className="smalltext font-semibold">{a.dataSourceName || "Unknown connection"}</h3>
          <AnswerBlock answer={a} onRunSql={onRunSql} />
        </section>
      ))}

      {unanswerable.length > 0 && (
        <div className="space-y-1">
          <p className="smalltext text-muted-foreground">Couldn&apos;t be answered from:</p>
          <ul className="space-y-1">
            {unanswerable.map((a) => (
              <li key={a.dataSourceId} className="smalltext text-muted-foreground">
                <span className="font-medium text-foreground">{a.dataSourceName}</span> — {a.explanation}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function QueryRunner({
  slug,
  connections,
  isAdmin,
}: Readonly<{ slug: string; connections: QueryConnection[]; isAdmin: boolean }>) {
  const queryClient = useQueryClient();
  const askable = connections.filter((c) => c.askable);
  const [question, setQuestion] = useState("");
  // The last thing that ran: a question, or a past query again.
  const [response, setResponse] = useState<QueryAnswer | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const stopScrollRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopScrollRef.current?.(), []);

  const show = (answer: QueryAnswer) => {
    setResponse(answer);
    void queryClient.invalidateQueries({ queryKey: queryHistoryKey(slug) });
  };

  const ask = useMutation({
    mutationFn: () =>
      askQuestion(
        askable.map((d) => d.id),
        question.trim(),
      ),
    onSuccess: show,
  });

  const rerun = useMutation({
    mutationFn: ({ id, sql }: { id: string; sql?: SqlEdits }) => rerunQuery(id, sql),
    onSuccess: show,
  });

  const submit = () => {
    if (askable.length > 0 && question.trim() && !ask.isPending && !rerun.isPending) {
      rerun.reset();
      ask.mutate();
    }
  };

  // Whether it ran (with edited SQL, whether that connection's did).
  const runAgain = async (id: string, sql?: SqlEdits): Promise<boolean> => {
    ask.reset();
    try {
      const answer = await rerun.mutateAsync({ id, sql });
      const edited = Object.keys(sql ?? {});
      return answer.answers.every((a) => !edited.includes(a.dataSourceId) || !a.error);
    } catch {
      return false;
    }
  };

  // From the list below: up to the answer.
  const runFromHistory = (entry: QueryHistoryEntry, sql?: SqlEdits) => {
    if (panelRef.current) {
      stopScrollRef.current?.();
      // 80px: under the sticky header.
      stopScrollRef.current = smoothScrollTo(panelRef.current, 80);
    }
    return runAgain(entry.id, sql);
  };

  const responseId = response?.id;
  const onRunSql: RunEditedSql | undefined = responseId
    ? (dataSourceId, sql) => runAgain(responseId, { [dataSourceId]: sql })
    : undefined;
  const failure = ask.error ?? rerun.error;

  const askedOf = askable.map((d) => d.name).join(", ");

  return (
    <>
      <section
        ref={panelRef}
        aria-labelledby="ask-heading"
        className="rounded-lg border border-border/60 bg-muted/30 p-4 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 id="ask-heading" className="body font-semibold">
            Ask a question
          </h2>
        </div>

        {askable.length === 0 ? (
          <p className="smalltext text-muted-foreground">
            {isAdmin
              ? "Questions are answered from a connection's structure. Read the structure of one of the connections below (Refresh structure) to start asking."
              : "None of this project's databases can be asked yet."}
          </p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="query-question">
                Question <span className="font-normal text-muted-foreground">· {askedOf}</span>
              </Label>
              <textarea
                id="query-question"
                rows={3}
                maxLength={2000}
                // Locked while the question is being answered (good or error).
                readOnly={ask.isPending}
                aria-busy={ask.isPending}
                placeholder={EXAMPLE}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  // Enter asks; Shift+Enter adds a line.
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                className="w-full rounded-lg border border-border bg-background smalltext text-foreground placeholder:text-muted-foreground p-2.5 resize-y focus:outline-none focus:ring-1 focus:ring-ring read-only:cursor-not-allowed read-only:opacity-60"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="smalltext text-muted-foreground">
                Read-only · at most 500 rows per connection · stops after 15 seconds
              </p>
              <Button type="submit" disabled={!question.trim() || ask.isPending || rerun.isPending}>
                {ask.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {ask.isPending ? "Asking…" : "Ask"}
              </Button>
            </div>
          </form>
        )}

        <div aria-live="polite" className="space-y-3">
          {failure && <ErrorLine>{failure.message}</ErrorLine>}
          {rerun.isPending && (
            <p className="flex items-center gap-2 smalltext text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Running the query…
            </p>
          )}

          {/* Stays while edited SQL runs, with its editor. */}
          {response && !ask.isPending && !ask.isError && (
            <div className="space-y-3 border-t border-border/60 pt-3">
              <p className="smalltext text-muted-foreground break-words">{response.question}</p>
              {response.answers.length === 1 && response.answers[0] ? (
                <AnswerBlock answer={response.answers[0]} onRunSql={onRunSql} />
              ) : (
                <CombinedResponse answers={response.answers} combined={response.combined} onRunSql={onRunSql} />
              )}
            </div>
          )}
        </div>
      </section>

      <QueryHistory
        slug={slug}
        showUser={isAdmin}
        runningId={rerun.isPending ? (rerun.variables?.id ?? null) : null}
        onRun={runFromHistory}
      />
    </>
  );
}
