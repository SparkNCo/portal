"use client";

import { useId, useState } from "react";
import { ChevronRight, Loader2, Pencil, Play } from "lucide-react";
import { Button } from "@/components/components/ui/button";

// The SQL behind an answer, collapsed. With `onRun` it can be edited and run:
// it resolves to whether it ran, and the editor stays open if it didn't.
export function SqlUsed({
  sql,
  label = "SQL used",
  name,
  onRun,
  disabled = false,
}: Readonly<{
  sql: string;
  label?: string;
  /** The connection, for the editor's accessible name. */
  name?: string;
  onRun?: (sql: string) => Promise<boolean>;
  /** Something else is running. */
  disabled?: boolean;
}>) {
  const editorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const editing = draft !== null;

  const run = async () => {
    if (!onRun || !draft?.trim() || running || disabled) {
      return;
    }
    setRunning(true);
    const ran = await onRun(draft);
    setRunning(false);
    if (ran) {
      setDraft(null);
    }
  };

  return (
    <details className="group">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 smalltext font-medium text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
        {label}
      </summary>
      {editing ? (
        <div className="mt-2 space-y-2">
          <label htmlFor={editorId} className="sr-only">
            {name ? `SQL for ${name}` : "SQL"}
          </label>
          <textarea
            id={editorId}
            rows={Math.min(16, Math.max(5, draft.split("\n").length + 1))}
            maxLength={20_000}
            spellCheck={false}
            readOnly={running}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter adds a line here; Ctrl/Cmd+Enter runs it.
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void run();
              }
            }}
            className="w-full rounded-md border border-border bg-background p-3 smalltext font-mono text-foreground resize-y focus:outline-none focus:ring-1 focus:ring-ring read-only:opacity-60"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" className="smalltext" onClick={() => void run()} disabled={running || disabled || !draft.trim()}>
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {running ? "Running…" : "Run SQL"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="smalltext" onClick={() => setDraft(null)} disabled={running}>
              Cancel
            </Button>
            <span className="smalltext text-muted-foreground">Only one SELECT, read-only.</span>
          </div>
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <pre className="overflow-x-auto rounded-md bg-background/60 p-3 smalltext font-mono whitespace-pre-wrap break-words">
            {sql}
          </pre>
          {onRun && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="smalltext"
              onClick={() => setDraft(sql)}
              aria-label={name ? `Edit the SQL for ${name}` : "Edit the SQL"}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit SQL
            </Button>
          )}
        </div>
      )}
    </details>
  );
}
