"use client";

// SPA-758: a ticket is edited where it's shown, instead of in an "Edit
// Ticket" modal. The pencil in its header turns the title and the description
// into fields, until Save or Cancel; cycle and release are badges with a
// picker, like priority and status, each saved on its own (PATCH /issues/edit).

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FIELD_CLASSES } from "@/components/ui/field-classes";
import { Button } from "@/components/components/ui/button";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { InlineSelect } from "@/components/shared/inline-select";
import { useUser } from "context/UserContext";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { fetchMilestones, isUpcomingRelease, localToday, releaseLabel } from "@/lib/issues-api";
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

// ── Title and description ────────────────────────────────────────────────────

// What's being edited: both at once, from the pencil in the ticket's header
// (IssueDetailModal), until Save or Cancel under the description.
export type TicketEditDraft = { title: string; description: string };

// The title while editing. Enter saves, Escape cancels, like the buttons.
export function IssueTitleField({
  value,
  onChange,
  onSave,
  onCancel,
  disabled,
  className,
}: {
  readonly value: string;
  readonly onChange: (title: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly disabled: boolean;
  readonly className?: string;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // Grows with the text, so a long title wraps like it does when shown.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={inputRef}
      value={value}
      rows={1}
      aria-label="Title"
      // Escape cancels the edit, not the ticket (see IssueDetailModal).
      data-inline-edit
      disabled={disabled}
      onChange={(e) => onChange(e.target.value.replaceAll("\n", " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onSave();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          onCancel();
        }
      }}
      className={cn(
        "block w-full resize-none overflow-hidden rounded-md bg-muted/40 px-2 py-1 -mx-2 -my-1 outline-none ring-1 ring-primary/50 focus:ring-primary",
        FIELD_CLASSES,
        className,
      )}
    />
  );
}

// The description while editing, with the Save and Cancel that end the edit
// of both fields.
export function IssueDescriptionEditor({
  value,
  onChange,
  onSave,
  onCancel,
  saving,
}: {
  readonly value: string;
  readonly onChange: (description: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly saving: boolean;
}) {
  return (
    <div
      className="space-y-2"
      // Escape cancels the edit, not the ticket (see IssueDetailModal).
      data-inline-edit
      onKeyDown={(e) => {
        if (e.key === "Escape" && !saving) {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <RichTextEditor
        value={value}
        onChange={onChange}
        className="border-0 bg-muted/40 [&_.ProseMirror]:text-foreground"
        minHeight="140px"
        ariaLabel="Description"
      />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" className="smalltext" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="smalltext bg-primary text-primary-foreground hover:bg-primary/90"
          disabled={saving}
          onClick={onSave}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

// Saves what changed of the two; an empty title isn't saved. True when the
// edit can end (saved, or nothing to save).
/** Whether the draft changed the title or the description (the title trimmed). */
export function ticketEditChanged(
  issue: Pick<Issue, "title" | "description">,
  draft: TicketEditDraft,
): boolean {
  return draft.title.trim() !== issue.title || draft.description !== (issue.description ?? "");
}

export async function saveTicketEdit(
  issue: Pick<Issue, "title" | "description">,
  draft: TicketEditDraft,
  save: SaveField,
): Promise<boolean> {
  const title = draft.title.trim();
  if (!title) {
    toast.error("The title can't be empty.");
    return false;
  }
  const fields: IssueFields = {};
  if (title !== issue.title) fields.title = title;
  if (draft.description !== (issue.description ?? "")) fields.description = draft.description;
  if (Object.keys(fields).length === 0) return true;
  return save(fields, fields, "Couldn't save the ticket.");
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
// version): a picker for every role (SPA-756), with "No release" to take it
// out of one. A ticket without a project has no releases to pick from.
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
  const allOptions = milestonesQuery.data ?? [];
  const currentOption = allOptions.find((m) => sameMilestone(current?.id, m.id));
  // Releases whose target date passed (released or past due) aren't offered;
  // the ticket's own release stays in the list, even if it's one of them.
  const today = localToday();
  const options = allOptions.filter((m) => m === currentOption || isUpcomingRelease(m, today));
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
      emptyText={milestonesQuery.isError ? "Couldn't load the releases." : "No upcoming releases in this project."}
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
