import { cn, formatDay, localDay, titleCase } from "@/lib/utils";
import { Badge } from "../ui/badge";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Milestone, type MilestoneStatus } from "@/components/roadmap/roadmap-timeline";
import { formatDate, type TimeBucket } from "./TimelineHeader";

// Only the very first character gets capitalized — the rest of the name is
// left exactly as stored (e.g. acronyms), unlike CSS `capitalize` which
// would title-case every word.
function capitalizeFirst(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function CycleTooltipHeader({ bucket, projectName }: { bucket: TimeBucket; projectName: string }) {
  return (
    <div className="mb-1 pb-1 border-b border-popover-foreground/10">
      <div className="font-medium">
        {bucket.label}
        <span className="ml-1.5 font-normal text-popover-foreground/60">
          {formatDate(bucket.start)} – {formatDate(bucket.end)}
        </span>
      </div>
      <div className="smalltext text-popover-foreground/60">{projectName}</div>
    </div>
  );
}

// Keyed on Linear's own milestone `status`, not a progress/date heuristic —
// "unstarted", "next", "planned", and "in-progress" all used to collapse
// into the same default color since only completion% + due date were
// checked. Each status now gets its own color, matched to the exact same
// hex the equivalent concept uses in CHART_STATUS_COLORS (issues.types.ts) —
// which is itself matched to (and lightened/split from) the Bugs list's
// status plates (`statusColors`) — so the same concept reads as the same
// color across the timeline, the issue badges, and the "Issues by Status"
// chart: next ~ UAT's teal, planned ~ QA's blue, unstarted ~ Planning's
// yellow, in-progress ~ Development's orange. `in-progress`/`planned`/
// `completed` are currently unreachable for a milestone's own status field
// (Linear's real ProjectMilestoneStatus enum is only unstarted/next/
// overdue/done — see @linear/sdk's generated types), but are kept mapped
// for consistency if that ever changes.
const MILESTONE_STATUS_COLOR: Record<MilestoneStatus, string> = {
  completed: "bg-success",
  done: "bg-success",
  "in-progress": "bg-[#fb923c]/50", // orange-400, matches Development
  overdue: "bg-destructive/50",
  next: "bg-[#2dd4bf]/50", // teal-400, matches UAT
  planned: "bg-[#60a5fa]/50", // blue-400, matches QA
  unstarted: "bg-[#fde047]/50", // yellow-300, matches Planning
};

function getMilestoneBarColor(m: Milestone): string {
  return MILESTONE_STATUS_COLOR[m.status] ?? "bg-card/50";
}

// Shorter than the cycle's column; a release's is 15% shorter than its
// project's.
const PROJECT_BAR_WIDTH = "w-3/5";
const RELEASE_BAR_WIDTH = "w-[51%]";

type ProjectCycleBarsProps = {
  projectName: string;
  // The cycles the project has tickets in.
  cycleIds: Set<string>;
  buckets: TimeBucket[];
  selectedCycleKey: string | null;
  onCycleClick: (cycleKey: string) => void;
};

// A project row's bars: one per cycle with tickets of the project, with or
// without releases. Gray (a project has no status per cycle), lighter for the
// current one, and a bit taller and wider than its releases' bars. They sit over the row's own button, so only
// the bars take clicks; elsewhere it's still the row.
export function ProjectCycleBars({
  projectName,
  cycleIds,
  buckets,
  selectedCycleKey,
  onCycleClick,
}: Readonly<ProjectCycleBarsProps>) {
  if (cycleIds.size === 0) return null;
  return (
    <div
      className="pointer-events-none relative z-10 grid gap-px sm:flex-1 sm:gap-0.5"
      style={{ gridTemplateColumns: `repeat(${buckets.length || 1}, minmax(0, 1fr))` }}
    >
      {buckets.map((bucket) => {
        if (!cycleIds.has(bucket.key)) {
          return <div key={bucket.key} />;
        }
        const isSelected = selectedCycleKey === bucket.key;
        return (
          <Tooltip.Provider key={bucket.key} delayDuration={150}>
            <Tooltip.Root>
              <Tooltip.Trigger asChild>
                <button
                  type="button"
                  onClick={() => onCycleClick(bucket.key)}
                  aria-pressed={isSelected}
                  aria-label={`View ${projectName} issues in ${bucket.label}`}
                  className="pointer-events-auto group/bar flex h-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span
                    className={cn(
                      "h-5 rounded-md transition-colors",
                      PROJECT_BAR_WIDTH,
                      bucket.isActive ? "bg-neutral-400 group-hover/bar:bg-neutral-300" : "bg-neutral-600 group-hover/bar:bg-neutral-500",
                      isSelected && "ring-2 ring-primary",
                    )}
                  />
                </button>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content
                  side="top"
                  align="center"
                  className="z-50 max-w-xs rounded-md bg-popover text-popover-foreground px-3 py-2 smalltext shadow-md"
                >
                  <CycleTooltipHeader bucket={bucket} projectName={projectName} />
                  <span>Has tickets in this cycle</span>
                  <Tooltip.Arrow className="fill-popover" />
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          </Tooltip.Provider>
        );
      })}
    </div>
  );
}

type MilestoneRowProps = {
  data: Milestone;
  cycleIds: Set<string>;
  buckets: TimeBucket[];
  selectedCycleKey?: string | null;
  isWholeMilestoneSelected?: boolean;
  onCycleClick: (cycleKey: string) => void;
  // Undefined for the placeholder milestone used by projects with none yet
  // (no real name/id to select by), so the name isn't rendered as clickable.
  onMilestoneClick?: () => void;
};

// A milestone with no issues in any cycle: the cycle its target date falls
// in, drawn dashed (a date, not planned work). Null when it has issues in a
// cycle, no date, or the date is outside the cycles shown.
function targetDateCycle(data: Milestone, cycleIds: Set<string>, buckets: TimeBucket[]): string | null {
  if (cycleIds.size > 0 || !data.targetDate) {
    return null;
  }
  const target = localDay(data.targetDate).getTime();
  return buckets.find((b) => b.start.getTime() <= target && target <= b.end.getTime())?.key ?? null;
}

export function MilestoneRow({
  data,
  cycleIds,
  buckets,
  selectedCycleKey,
  isWholeMilestoneSelected,
  onCycleClick,
  onMilestoneClick,
}: MilestoneRowProps) {
  const targetCycle = targetDateCycle(data, cycleIds, buckets);
  return (
    <div className="flex flex-col rounded-md transition-colors sm:flex-row sm:items-center">
      <div className="w-[25ch] max-w-full shrink-0">
        {data.name && (
          <button
            type="button"
            onClick={onMilestoneClick}
            title={data.name}
            aria-label={`View all issues in ${data.name}`}
            // The whole cell takes the click, not just the name's box.
            className="group/release flex min-h-10 w-full min-w-0 cursor-pointer items-center rounded-md pl-6 pr-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Badge
              variant="outline"
              className={cn(
                "w-full min-w-0 justify-start rounded-md bg-transparent px-2 py-0.5 smalltext font-medium text-foreground transition-colors group-hover/release:bg-foreground/10",
                isWholeMilestoneSelected ? "border-primary" : "border-border group-hover/release:border-foreground/40",
              )}
            >
              <span className="block min-w-0 truncate">{capitalizeFirst(data.name)}</span>
            </Badge>
          </button>
        )}
      </div>

      <div
        className="grid gap-px sm:flex-1 sm:gap-0.5"
        style={{ gridTemplateColumns: `repeat(${buckets.length || 1}, minmax(0, 1fr))` }}
      >
        {buckets.map((bucket) => {
          const isInRange = cycleIds.has(bucket.key);
          const isTarget = targetCycle === bucket.key;
          const isSelected = selectedCycleKey === bucket.key;
          let bar = "bg-transparent";
          if (isInRange) {
            bar = getMilestoneBarColor(data);
          } else if (isTarget) {
            bar = "border-2 border-dashed border-muted-foreground";
          }

          return (
            <Tooltip.Provider key={bucket.key} delayDuration={150}>
              <Tooltip.Root>
                <Tooltip.Trigger asChild>
                  <button
                    type="button"
                    onClick={() => onCycleClick(bucket.key)}
                    className="flex h-8 cursor-pointer items-center justify-center"
                    aria-label={`View ${data.name || "release"} issues in ${bucket.label}`}
                  >
                    <span
                      className={cn(
                        "h-3.5 rounded-full",
                        RELEASE_BAR_WIDTH,
                        bar,
                        isSelected && "ring-2 ring-accent",
                      )}
                    />
                  </button>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side="top"
                    align="center"
                    className="z-50 max-w-xs rounded-md bg-popover text-popover-foreground px-3 py-2 smalltext shadow-md"
                  >
                    <CycleTooltipHeader bucket={bucket} projectName={data.projectName} />
                    {data.name && (
                      <div className="flex flex-col">
                        <span className="font-medium">{data.name}</span>
                        <span className="smalltext text-popover-foreground/60">{titleCase(data.status)}</span>
                        {isTarget && (
                          <span className="smalltext text-popover-foreground/60">
                            Target: {formatDay(data.targetDate)} · no tickets in a cycle yet
                          </span>
                        )}
                      </div>
                    )}
                    <Tooltip.Arrow className="fill-popover" />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </Tooltip.Provider>
          );
        })}
      </div>
    </div>
  );
}
