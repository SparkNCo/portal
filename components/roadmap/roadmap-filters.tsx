"use client";

import { X } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import type { Release } from "@/lib/releases";
import type { CycleSelection } from "./ProjectRow";

// What's picked on the roadmap adds up: a release card, plus what's picked on
// the timeline (a project, one of its releases, a cycle). The helpers and the
// chips Monitor and the Developer page share.

const NOTHING: CycleSelection = {
  projectName: "",
  projectId: null,
  milestoneName: null,
  milestoneId: null,
  cycleKey: null,
};

// The selection with its cycle changed, or taken out (null). Null when
// nothing is left.
export function withCycle(
  selection: CycleSelection | null,
  cycle: { key: string; label: string } | null,
): CycleSelection | null {
  const next = { ...(selection ?? NOTHING), cycleKey: cycle?.key ?? null, cycleLabel: cycle?.label };
  return next.cycleKey || next.projectName || next.milestoneName ? next : null;
}

// Only its cycle: what stays when a release card is picked, since the card
// replaces the project or release picked on the timeline.
export function cycleOnly(selection: CycleSelection | null): CycleSelection | null {
  return selection?.cycleKey
    ? { ...NOTHING, cycleKey: selection.cycleKey, cycleLabel: selection.cycleLabel }
    : null;
}

// Both together: what the tickets are fetched by.
export function withRelease(selection: CycleSelection | null, release: Release | null): CycleSelection | null {
  return release ? { ...(selection ?? NOTHING), milestoneIds: release.milestoneIds } : selection;
}

// "Release 2.1", with its project when it's narrowed to one's milestone.
export function releaseFilterLabel(release: Release): string {
  const project = release.milestoneIds.length === 1 ? release.projectNames[0] : null;
  return [`Release ${release.number}`, project].filter(Boolean).join(" · ");
}

// "Release 2.1 · Portal · Cycle 25"
export function roadmapFilterLabel(selection: CycleSelection | null, release: Release | null): string {
  return [
    release && releaseFilterLabel(release),
    selection?.projectName,
    selection?.milestoneName,
    selection?.cycleLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}

// On the ticket panel: a chip per thing picked, each taking out only itself,
// and "Clear filters" for all of them.
export function RoadmapFilterChips({
  selection,
  release,
  onSelectionChange,
  onReleaseClear,
  onClearAll,
}: Readonly<{
  selection: CycleSelection | null;
  release: Release | null;
  onSelectionChange: (selection: CycleSelection | null) => void;
  onReleaseClear: () => void;
  onClearAll: () => void;
}>) {
  const chips: { key: string; label: string; onRemove: () => void }[] = [];
  if (release) {
    chips.push({ key: "release", label: releaseFilterLabel(release), onRemove: onReleaseClear });
  }
  // A project and one of its releases are one pick, so one chip.
  if (selection?.projectName) {
    chips.push({
      key: "project",
      label: [selection.projectName, selection.milestoneName].filter(Boolean).join(" · "),
      onRemove: () => onSelectionChange(cycleOnly(selection)),
    });
  }
  if (selection?.cycleKey) {
    chips.push({
      key: "cycle",
      label: selection.cycleLabel ?? "Cycle",
      onRemove: () => onSelectionChange(withCycle(selection, null)),
    });
  }
  if (chips.length === 0) return null;

  return (
    <>
      {chips.map(({ key, label, onRemove }) => (
        <Button
          key={key}
          size="sm"
          variant="outline"
          className="h-7 min-w-0 max-w-full smalltext gap-1.5 border-primary/40 text-primary"
          onClick={onRemove}
          title={`Remove ${label}`}
          aria-label={`Clear roadmap filter: ${label}`}
        >
          <span className="truncate">{label}</span>
          <X className="h-3 w-3 shrink-0" aria-hidden="true" />
        </Button>
      ))}
      <Button size="sm" variant="ghost" className="h-7 smalltext text-muted-foreground" onClick={onClearAll}>
        Clear filters
      </Button>
    </>
  );
}
