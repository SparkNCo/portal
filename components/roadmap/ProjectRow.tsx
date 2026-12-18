import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MilestoneRow, ProjectCycleBars } from "./ProjectSummaryBar";
import { Milestone } from "./roadmap-timeline";
import type { TimeBucket } from "./TimelineHeader";

export interface ChainedMilestone extends Milestone {
  // Which cycles this milestone actually has issues in — used to highlight
  // cycle columns directly by membership. Milestones frequently have no
  // targetDate at all, so date-range logic can't be relied on; cycle
  // membership comes straight from each issue's own `cycle` field instead.
  cycleIds: Set<string>;
}

export type CycleSelection = {
  projectName: string;
  projectId: string | null;
  // null means "the whole project" (collapsed summary row); a milestone
  // name/id scopes the selection to just that milestone's issues instead.
  milestoneName: string | null;
  milestoneId: string | null;
  // A specific cycle column, or null for "every cycle" — set when the
  // project/milestone itself was clicked directly rather than one of its
  // cycle cells.
  cycleKey: string | null;
  // Its name ("Cycle 25"), for the filter chips.
  cycleLabel?: string;
  // A release card's milestones, on top of all the above.
  milestoneIds?: string[];
};

interface ProjectRowProps {
  projectName: string;
  projectId: string | null;
  // Hex color of the project's current Linear status (Project.status.color)
  // — colors the circle in the header instead of a generic icon.
  projectColor?: string;
  milestones: Milestone[];
  // Cycles the project has tickets in, releases or not (its row's bars).
  cycleIds: string[];
  buckets: TimeBucket[];
  expanded: boolean;
  onToggle: () => void;
  selection: CycleSelection | null;
  onCycleSelect: (selection: CycleSelection) => void;
  // Closes the issue panel entirely (selection -> null) — called when this
  // project's header is clicked to collapse it while its own issues are the
  // ones currently showing.
  onCloseIssues: () => void;
}

interface ProjectHeaderProps {
  projectName: string;
  projectColor?: string;
  isExpandable: boolean;
  cycleIds: Set<string>;
  buckets: TimeBucket[];
  selectedCycleKey: string | null;
  onCycleClick: (cycleKey: string) => void;
  expanded: boolean;
  selected: boolean;
  onToggle: () => void;
  onOpenAllIssues: () => void;
  onCloseIssues: () => void;
}

function getCycleIds(milestone: Milestone): Set<string> {
  const ids = new Set<string>();
  for (const issue of milestone.issues?.nodes ?? []) {
    const cycleId = issue?.cycle?.id;
    if (cycleId) ids.add(cycleId);
  }
  return ids;
}

// A project with zero milestones is treated as having a single, nameless
// one — so it still renders a row instead of an empty state.
function withPlaceholder(
  milestones: Milestone[],
  projectName: string,
): Milestone[] {
  if (milestones.length > 0) return milestones;

  return [
    {
      id: `placeholder-${projectName}`,
      createdAt: new Date().toISOString(),
      currentProgress: {
        scopeCount: 0,
        scopeEstimate: 0,
        unstartedEstimate: 0,
        unstartedIssueCount: 0,
      },
      description: null,
      issues: { nodes: [] },
      name: "",
      progress: 0,
      progressHistory: [],
      projectName,
      status: "unstarted",
      targetDate: "",
    },
  ];
}

function withCycleIds(milestones: Milestone[]): ChainedMilestone[] {
  return milestones.map((m) => ({ ...m, cycleIds: getCycleIds(m) }));
}

/* =========================
   Components
========================= */

export function ProjectRow({
  projectName,
  projectId,
  projectColor,
  milestones,
  cycleIds,
  buckets,
  expanded,
  onToggle,
  selection,
  onCycleSelect,
  onCloseIssues,
}: ProjectRowProps) {
  const chainedMilestones = withCycleIds(
    withPlaceholder(milestones, projectName),
  );

  // The project stays highlighted as the active selection even while a
  // milestone/cycle under it is what's actually filtering the issue panel —
  // it's still the project whose issues are loaded, milestone/cycle just
  // narrows the view.
  const isThisProjectSelected = selection?.projectName === projectName;

  return (
    <div className={cn(expanded ? "space-y-1 mb-4" : "mb-1")}>
      <ProjectHeader
        projectName={projectName}
        projectColor={projectColor}
        isExpandable={milestones.length > 0}
        cycleIds={new Set(cycleIds)}
        buckets={buckets}
        selectedCycleKey={isThisProjectSelected && !selection?.milestoneName ? (selection?.cycleKey ?? null) : null}
        onCycleClick={(cycleKey) =>
          onCycleSelect({ projectName, projectId, milestoneName: null, milestoneId: null, cycleKey })
        }
        expanded={expanded}
        selected={isThisProjectSelected}
        onToggle={onToggle}
        onOpenAllIssues={() =>
          onCycleSelect({
            projectName,
            projectId,
            milestoneName: null,
            milestoneId: null,
            cycleKey: null,
          })
        }
        onCloseIssues={isThisProjectSelected ? onCloseIssues : () => {}}
      />

      {expanded &&
        chainedMilestones.map((m) => (
          <MilestoneRow
            key={m.projectName + m.name}
            data={m}
            cycleIds={m.cycleIds}
            buckets={buckets}
            selectedCycleKey={
              isThisProjectSelected && selection?.milestoneName === m.name
                ? selection.cycleKey
                : null
            }
            // The whole-milestone view (no cycle) is a distinct selection
            // from any single cycle cell within it — highlighted separately
            // so clicking the name doesn't look identical to clicking a bar.
            isWholeMilestoneSelected={
              isThisProjectSelected &&
              selection?.milestoneName === m.name &&
              !selection?.cycleKey
            }
            onCycleClick={(cycleKey) =>
              onCycleSelect({
                projectName,
                projectId,
                // The placeholder milestone used for projects with none yet
                // has an empty name and no real Linear id — treat it as "no
                // milestone" so it only filters by project.
                milestoneName: m.name || null,
                milestoneId: m.name ? m.id : null,
                cycleKey,
              })
            }
            onMilestoneClick={
              m.name
                ? () =>
                    onCycleSelect({
                      projectName,
                      projectId,
                      milestoneName: m.name,
                      milestoneId: m.id,
                      cycleKey: null,
                    })
                : undefined
            }
          />
        ))}
    </div>
  );
}

function ProjectHeader({
  projectName,
  projectColor,
  isExpandable,
  cycleIds,
  buckets,
  selectedCycleKey,
  onCycleClick,
  expanded,
  selected,
  onToggle,
  onOpenAllIssues,
  onCloseIssues,
}: ProjectHeaderProps) {
  // A project with zero (real, cycle-having) milestones has nothing to
  // expand into — no rows would render below it either way — so the row
  // never shows a chevron or toggles open. It's still fully clickable
  // though: clicking it selects the project so its tickets populate the
  // filter/issue panel, same as clicking an expandable project's header.
  let ariaLabel: string;
  if (isExpandable) {
    const verb = expanded ? "Collapse" : "Expand";
    ariaLabel = `${verb} ${projectName}`;
  } else {
    const verb = selected ? "Hide" : "Show";
    ariaLabel = `${verb} ${projectName} tickets`;
  }

  return (
    <div className="group/row relative flex w-full flex-col rounded-lg transition-colors hover:bg-foreground/5 sm:flex-row sm:items-center">
      {/* As wide as the column left of the cycles (TimelineBucketsHeader); its
          click area (after:) is the whole row, under the bars' own buttons. */}
      <button
        type="button"
        onClick={() => {
          if (isExpandable) {
            onToggle();
            // Opening the row selects the project (fetch + show all its
            // issues). Collapsing it back closes the issue panel too, but only
            // when it's this project's own issues on screen — collapsing
            // shouldn't touch an unrelated panel left open from elsewhere.
            if (!expanded) {
              onOpenAllIssues();
            } else {
              onCloseIssues();
            }
          } else if (selected) {
            // No expand/collapse state to touch — just toggle whether this
            // project's issues are the ones showing in the panel.
            onCloseIssues();
          } else {
            onOpenAllIssues();
          }
        }}
        className="flex w-[25ch] min-w-0 max-w-full shrink-0 py-1.5 pr-3 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary"
        aria-expanded={isExpandable ? expanded : undefined}
        aria-label={ariaLabel}
        title={projectName}
      >
        {/* Only the title has the light background, the same size in every
            project: the whole column, longer names cut on one line. */}
        <span
          className={cn(
            "flex w-full min-w-0 items-center gap-2.5 rounded-lg border bg-card/90 px-3 py-1 transition-colors group-hover/row:bg-card",
            selected ? "border-primary" : "border-transparent",
          )}
        >
          <span
            className="h-3.5 w-3.5 shrink-0 rounded-full bg-muted"
            style={projectColor ? { backgroundColor: projectColor } : undefined}
            aria-hidden="true"
          />
          <h3 className="min-w-0 truncate smalltext font-semibold text-card-foreground">{projectName}</h3>
          {/* The arrow in the title's own color in light mode (the title
              is on the dark card there); the dark look keeps it grey. */}
          {isExpandable &&
            (expanded ? (
              <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-card-foreground dark:text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-card-foreground dark:text-muted-foreground" aria-hidden="true" />
            ))}
        </span>
      </button>
      <ProjectCycleBars
        projectName={projectName}
        cycleIds={cycleIds}
        buckets={buckets}
        selectedCycleKey={selectedCycleKey}
        onCycleClick={onCycleClick}
      />
    </div>
  );
}
