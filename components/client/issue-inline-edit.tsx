"use client";

// SPA-758: a ticket is edited where it's shown, one field at a time, instead
// of in an "Edit Ticket" modal. The title and the description turn into a
// field when clicked; cycle and release are badges with a picker, like
// priority and status. Each saves on its own (PATCH /issues/edit).

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/components/ui/button";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { InlineSelect } from "@/components/shared/inline-select";
import { useUser } from "context/UserContext";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { fetchMilestones, releaseLabel } from "@/lib/issues-api";
import { cn } from "@/lib/utils";
import type { Issue } from "./issues.types";

type IssueFields = {
  title?: string;
  description?: string;
  /** null takes the ticket out of its cycle. */
  cycleId?: string | null;
  /** null takes the ticket out of its release. */
  projectMilestoneId?: string | null;
};

// Saves some of a ticket's fields, and refreshes every list it can be in
// (Build, Dashboard, Developer's list across customers, Roadmap, Demos).
// `onSaved` gets the ticket's new values, for the modal to show them at once.
export function useIssueFieldSave(issue: Issue, slug: string | undefined, onSaved: (changes: Partial<Issue>) => void) {
  const queryClient = useQueryClient();
  const { profile } = useUser();
  return async function save(fields: IssueFields, changes: Partial<Issue>, errorMessage: string): Promise<boolean> {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/edit`, {
        method: "PATCH",
        headers: API_JSON_HEADERS,
        body: JSON.stringify({
          issueId: issue.id,
          ...fields,
          slug,
          ...(profile?.email ? { actorEmail: profile.email } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error ?? errorMessage);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : errorMessage);
      return false;
    }
    onSaved(changes);
    void queryClient.invalidateQueries({
      predicate: (query) =>
        ["linear-issues", "linear-issues-developer", "roadmap", "project-demos"].includes(query.queryKey[0] as string),
    });
    void queryClient.invalidateQueries({ queryKey: ["issue-updates"] });
    return true;
  };
}

type SaveField = ReturnType<typeof useIssueFieldSave>;

// ── Title ────────────────────────────────────────────────────────────────────

// Click the title to edit it. Enter or clicking away saves, Escape cancels;
// an empty title isn't saved.
export function EditableIssueTitle({
  title,
  canEdit,
  save,
  className,
}: {
  readonly title: string;
  readonly canEdit: boolean;
  readonly save: SaveField;
  readonly className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Escape: blur fires right after, and must not save.
  const cancelled = useRef(false);

  useEffect(() => {
    if (draft !== null) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
    // Only when it starts editing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null]);

  // Grows with the text, so a long title wraps like it does when shown.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  if (!canEdit) return <span className={className}>{title}</span>;

  async function commit() {
    if (draft === null || saving) return;
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = draft.trim();
    if (!next || next === title) {
      setDraft(null);
      return;
    }
    setSaving(true);
    const ok = await save({ title: next }, { title: next }, "Couldn't save the title.");
    setSaving(false);
    // Kept open on failure, so what was typed isn't lost.
    if (ok) setDraft(null);
  }

  if (draft !== null) {
    return (
      <span className="relative block">
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          aria-label="Title"
          // Escape closes the field, not the ticket (see IssueDetailModal).
          data-inline-edit
          disabled={saving}
          onChange={(e) => setDraft(e.target.value.replaceAll("\n", " "))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            } else if (e.key === "Escape") {
              // Closes the field, not the ticket.
              e.stopPropagation();
              e.preventDefault();
              cancelled.current = true;
              setDraft(null);
            }
          }}
          className={cn(
            "block w-full resize-none overflow-hidden rounded-md bg-muted/40 px-2 py-1 -mx-2 -my-1 outline-none ring-1 ring-primary/50 focus:ring-primary",
            className,
          )}
        />
        {saving && <Loader2 className="absolute right-0 top-1.5 h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setDraft(title)}
      title="Edit title"
      className={cn(
        "group block w-full rounded-md px-2 py-1 -mx-2 -my-1 text-left transition-colors hover:bg-muted/40",
        className,
      )}
    >
      {title}
      <Pencil className="ml-1.5 inline h-3 w-3 align-baseline text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
      <span className="sr-only">, edit title</span>
    </button>
  );
}

// ── Description ──────────────────────────────────────────────────────────────

// The description as it's shown, and, for whoever can edit it, a pencil (or
// a click on the text, away from its links and images) that turns it into the
// editor in place, with its own Save and Cancel.
export function EditableIssueDescription({
  description,
  canEdit,
  save,
  children,
}: {
  readonly description: string | null | undefined;
  readonly canEdit: boolean;
  readonly save: SaveField;
  /** The description as shown (rendered markdown, or the empty state). */
  readonly children: React.ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!canEdit) return <>{children}</>;

  if (draft !== null) {
    const cancel = () => setDraft(null);
    return (
      <div
        className="space-y-2"
        // Escape closes the editor, not the ticket (see IssueDetailModal).
        data-inline-edit
        onKeyDown={(e) => {
          // Closes the editor, not the ticket.
          if (e.key === "Escape" && !saving) {
            e.stopPropagation();
            cancel();
          }
        }}
      >
        <RichTextEditor
          value={draft}
          onChange={setDraft}
          className="border-0 bg-muted/40 [&_.ProseMirror]:text-foreground"
          minHeight="140px"
          ariaLabel="Description"
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" className="smalltext" onClick={cancel} disabled={saving}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="smalltext bg-primary text-primary-foreground hover:bg-primary/90"
            disabled={saving}
            onClick={async () => {
              if (draft === (description ?? "")) {
                cancel();
                return;
              }
              setSaving(true);
              const ok = await save({ description: draft }, { description: draft }, "Couldn't save the description.");
              setSaving(false);
              if (ok) cancel();
            }}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
          </Button>
        </div>
      </div>
    );
  }

  const startEditing = () => setDraft(description ?? "");
  return (
    <div className="group relative">
      {/* A click on the text edits it; links, buttons and images keep theirs. */}
      <div
        className="cursor-text"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a, button, img")) return;
          if (window.getSelection()?.toString()) return; // selecting text to copy
          startEditing();
        }}
      >
        {children}
      </div>
      <button
        type="button"
        onClick={startEditing}
        aria-label="Edit description"
        title="Edit description"
        className="absolute right-2 top-2 rounded-md bg-background/80 p-1.5 text-muted-foreground opacity-0 transition-opacity hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100"
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ── Cycle and release ────────────────────────────────────────────────────────

type CycleOption = { id: string; number: number; name: string | null; startsAt: string; endsAt: string; isActive: boolean };

// The ticket's team's current and upcoming cycles, and the one it's in.
async function fetchIssueCycles(issueId: string): Promise<{ currentCycleId: string | null; cycles: CycleOption[] }> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/cycles?issueId=${encodeURIComponent(issueId)}`,
    { headers: API_JSON_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to load cycles");
  return res.json();
}

export function cycleLabel(cycle: { number: number; name?: string | null }) {
  return cycle.name ? `Cycle ${cycle.number} · ${cycle.name}` : `Cycle ${cycle.number}`;
}

function formatCycleDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const META_BADGE = "smalltext font-normal text-muted-foreground border-border";

// Cycle badge: a picker for developers and admins (putting a ticket in a cycle
// is planning work), plain text for everyone else. Nothing when it's in none
// and can't be changed.
export function IssueCyclePicker({
  issue,
  canEdit,
  save,
}: {
  readonly issue: Issue;
  readonly canEdit: boolean;
  readonly save: SaveField;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();
  // Loaded when the picker is first opened.
  const cyclesQuery = useQuery({
    queryKey: ["issue-cycles", issue.id],
    queryFn: () => fetchIssueCycles(issue.id),
    enabled: canEdit && open,
  });
  const current = issue.cycle ?? null;

  if (!canEdit) {
    return current ? <Badge variant="outline" className={META_BADGE}>{cycleLabel(current)}</Badge> : null;
  }

  async function pick(cycleId: string | null) {
    if (cycleId === (current?.id ?? null)) return;
    const option = cyclesQuery.data?.cycles.find((c) => c.id === cycleId);
    setSaving(true);
    const ok = await save(
      { cycleId },
      { cycle: option ? { id: option.id, number: option.number, name: option.name, isActive: option.isActive } : null },
      "Couldn't change the cycle.",
    );
    setSaving(false);
    if (ok) void queryClient.invalidateQueries({ queryKey: ["issue-cycles", issue.id] });
  }

  const cycles = cyclesQuery.data?.cycles ?? [];
  // A ticket in a past cycle keeps it listed, so the picker still shows where it is.
  const pastCurrent = current?.id && !cycles.some((c) => c.id === current.id) ? current : null;
  return (
    <InlineSelect
      label={current ? cycleLabel(current) : "No cycle"}
      value={current?.id ?? null}
      saving={saving}
      loading={cyclesQuery.isLoading}
      emptyText={cyclesQuery.isError ? "Couldn't load the cycles." : "No upcoming cycles."}
      clearLabel="No cycle"
      onClear={() => void pick(null)}
      onOpenChange={setOpen}
      onSelect={(id) => void pick(id)}
      options={[
        ...(pastCurrent ? [{ value: pastCurrent.id!, label: `${cycleLabel(pastCurrent)} (past)` }] : []),
        ...cycles.map((c) => ({
          value: c.id,
          label: `${cycleLabel(c)} · ${formatCycleDate(c.startsAt)} – ${formatCycleDate(c.endsAt)}${c.isActive ? " (current)" : ""}`,
        })),
      ]}
      badgeClassName={META_BADGE}
      contentClassName="w-72"
    />
  );
}

// Jira roadmap tickets carry their release as `version:{id}:{epic}`; the
// picker lists `version:{id}`.
function sameMilestone(ticketMilestoneId: string | undefined, optionId: string) {
  return !!ticketMilestoneId && (ticketMilestoneId === optionId || ticketMilestoneId.startsWith(`${optionId}:`));
}

// Release badge (a Linear milestone of the ticket's project, or a Jira fix
// version): a picker for developers and admins, like the cycle; plain text
// for everyone else. A ticket without a project has no releases to pick from.
export function IssueMilestonePicker({
  issue,
  canEdit,
  save,
}: {
  readonly issue: Issue;
  readonly canEdit: boolean;
  readonly save: SaveField;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const projectId = issue.project?.id;
  const milestonesQuery = useQuery({
    queryKey: ["milestones", projectId],
    queryFn: () => fetchMilestones(projectId!),
    enabled: canEdit && open && !!projectId,
  });
  const current = issue.projectMilestone ?? null;
  const options = milestonesQuery.data ?? [];
  const currentOption = options.find((m) => sameMilestone(current?.id, m.id));
  const currentName = current?.name ?? currentOption?.name;

  if (!canEdit || !projectId) {
    return currentName ? <Badge variant="outline" className={META_BADGE}>{currentName}</Badge> : null;
  }

  async function pick(milestoneId: string | null) {
    if (milestoneId ? sameMilestone(current?.id, milestoneId) : !current) return;
    const option = options.find((m) => m.id === milestoneId);
    setSaving(true);
    await save(
      { projectMilestoneId: milestoneId },
      { projectMilestone: option ? { id: option.id, name: option.name, targetDate: option.targetDate } : null },
      "Couldn't change the release.",
    );
    setSaving(false);
  }

  return (
    <InlineSelect
      label={currentName ?? "No release"}
      value={currentOption?.id ?? null}
      saving={saving}
      loading={milestonesQuery.isLoading}
      emptyText={milestonesQuery.isError ? "Couldn't load the releases." : "No releases in this project."}
      clearLabel="No release"
      onClear={() => void pick(null)}
      onOpenChange={setOpen}
      onSelect={(id) => void pick(id)}
      options={options.map((m) => ({ value: m.id, label: releaseLabel(m) }))}
      badgeClassName={META_BADGE}
      contentClassName="w-72"
    />
  );
}
