"use client";

import { useId, useState } from "react";
import { ChevronRight, Loader2, Pencil, Play } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { FIELD_CLASSES } from "@/components/ui/field-classes";

type RunSql = (sql: string) => Promise<boolean>;

// What the query is called: SQL, or a Firestore query (JSON — SQL never
// starts with "{").
function wordsFor(query: string) {
  const firestore = query.trim().startsWith("{");
  return firestore
    ? { noun: "query", label: "Query", used: "Query used", run: "Run query", hint: "One Firestore query (JSON), read-only." }
    : { noun: "SQL", label: "SQL", used: "SQL used", run: "Run SQL", hint: "Only one SELECT, read-only." };
}

// Editing and running SQL: `onRun` resolves to whether it ran, and the editor
// stays open with the draft if it didn't.
function useSqlDraft(onRun: RunSql | undefined, disabled: boolean) {
  const [draft, setDraft] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const run = async (sql: string) => {
    if (!onRun || !sql.trim() || running || disabled) {
      return;
    }
    setRunning(true);
    const ran = await onRun(sql);
    setRunning(false);
    if (ran) {
      setDraft(null);
    }
  };

  return { draft, setDraft, running, run };
}

function SqlEditor({
  name,
  draft,
  running,
  disabled,
  onChange,
  onRun,
  onCancel,
}: Readonly<{
  name?: string;
  draft: string;
  running: boolean;
  disabled: boolean;
  onChange: (sql: string) => void;
  onRun: () => void;
  onCancel: () => void;
}>) {
  const editorId = useId();
  const words = wordsFor(draft);
  return (
    <div className="mt-2 space-y-2">
      <label htmlFor={editorId} className="sr-only">
        {name ? `${words.label} for ${name}` : words.label}
      </label>
      <textarea
        id={editorId}
        rows={Math.min(16, Math.max(5, draft.split("\n").length + 1))}
        maxLength={20_000}
        spellCheck={false}
        readOnly={running}
        value={draft}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter adds a line here; Ctrl/Cmd+Enter runs it.
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onRun();
          }
        }}
        className={`w-full rounded-md border border-border bg-background p-3 smalltext font-mono text-foreground resize-y focus:outline-none focus:ring-1 focus:ring-ring read-only:opacity-60 ${FIELD_CLASSES}`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" className="smalltext" onClick={onRun} disabled={running || disabled || !draft.trim()}>
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {running ? "Running…" : words.run}
        </Button>
        <Button type="button" size="sm" variant="outline" className="smalltext" onClick={onCancel} disabled={running}>
          Cancel
        </Button>
        <span className="smalltext text-muted-foreground">{words.hint}</span>
      </div>
    </div>
  );
}

const sqlClass =
  "overflow-x-auto rounded-md bg-background/60 p-3 smalltext font-mono whitespace-pre-wrap break-words";

// The SQL behind an answer, collapsed. With `onRun` it can be edited and run,
// with "Edit SQL" in sight next to the label (it opens the editor right away).
export function SqlUsed({
  sql,
  label,
  name,
  onRun,
  disabled = false,
}: Readonly<{
  sql: string;
  label?: string;
  /** The connection, for the editor's accessible name. */
  name?: string;
  onRun?: RunSql;
  /** Something else is running. */
  disabled?: boolean;
}>) {
  const { draft, setDraft, running, run } = useSqlDraft(onRun, disabled);
  const [open, setOpen] = useState(false);
  const editing = draft !== null;
  const words = wordsFor(sql);

  const startEditing = () => {
    setDraft(sql);
    setOpen(true);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 smalltext font-medium text-primary hover:underline"
        >
          <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
          {label ?? words.used}
        </button>
        {onRun && !editing && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="smalltext"
            onClick={startEditing}
            disabled={disabled}
            aria-label={name ? `Edit the ${words.noun} for ${name}` : `Edit the ${words.noun}`}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit {words.noun}
          </Button>
        )}
      </div>
      {open &&
        (editing ? (
          <SqlEditor
            name={name}
            draft={draft}
            running={running}
            disabled={disabled}
            onChange={setDraft}
            onRun={() => void run(draft)}
            onCancel={() => setDraft(null)}
          />
        ) : (
          <pre className={`mt-2 ${sqlClass}`}>{sql}</pre>
        ))}
    </div>
  );
}

// A past query's SQL, shown open, with Edit and Use under it. Use runs it as
// it is; Edit opens it in the editor to change it first.
export function SqlBlock({
  sql,
  label,
  name,
  onRun,
  disabled = false,
}: Readonly<{
  sql: string;
  /** Shown above the SQL (the connection, when there are several). */
  label?: string;
  /** The connection, for the buttons' and editor's accessible names. */
  name?: string;
  onRun: RunSql;
  /** Something else is running. */
  disabled?: boolean;
}>) {
  const { draft, setDraft, running, run } = useSqlDraft(onRun, disabled);
  const forName = name ? ` for ${name}` : "";

  return (
    <div className="space-y-2">
      {label && <p className="smalltext font-medium text-muted-foreground">{label}</p>}
      {draft === null ? (
        <>
          <pre className={sqlClass}>{sql}</pre>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="smalltext"
              onClick={() => setDraft(sql)}
              disabled={disabled || running}
              aria-label={`Edit the SQL${forName}`}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </Button>
            <Button
              type="button"
              size="sm"
              className="smalltext"
              onClick={() => void run(sql)}
              disabled={disabled || running}
              title="Run this SQL as it is"
              aria-label={`Use the SQL${forName}`}
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {running ? "Running…" : "Use"}
            </Button>
          </div>
        </>
      ) : (
        <SqlEditor
          name={name}
          draft={draft}
          running={running}
          disabled={disabled}
          onChange={setDraft}
          onRun={() => void run(draft)}
          onCancel={() => setDraft(null)}
        />
      )}
    </div>
  );
}
