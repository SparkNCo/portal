"use client";

import { Badge } from "@/components/ui/badge";
import {
  FileEdit,
  FlaskConical,
  Gauge,
  Bug,
  HelpCircle,
  Lightbulb,
  Mail,
  MessageCircle,
  Palette,
  RefreshCw,
  Video,
  type LucideIcon,
} from "lucide-react";
import { cn, getIssueCode } from "@/lib/utils";
import { type Issue, type IssueDetailTab, type UnseenUpdate, priorityColors, statusColors } from "./issues.types";

function EstimateBadge({ estimate }: { readonly estimate: number }) {
  return (
    <Badge
      variant="outline"
      className="gap-1 smalltext border-chart-1/30 bg-chart-1/10 text-chart-1"
    >
      <Gauge className="h-3 w-3" />
      {estimate}
    </Badge>
  );
}

// Orange "Recently updated" badge, right of the ticket's code. An envelope for
// an unseen change (comment, test, decision, design, demo, edit); a plain dot
// when the only unseen thing is a status change. Opens the ticket like the
// card does, but on the tab the update was made in (updateTab); above the
// card's own click area. Not shown for a change its tab's own dot already
// tells (UnseenTabs).
function UpdateBadge({
  update,
  title,
  onOpen,
  className,
  iconClassName,
}: {
  readonly update: UnseenUpdate;
  readonly title: string;
  readonly onOpen: () => void;
  readonly className: string;
  readonly iconClassName: string;
}) {
  if (!update) {
    return null;
  }
  const what = update === "status" ? "status changed" : "recently updated";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "relative z-10 flex items-center justify-center rounded-full bg-orange-500 hover:scale-110 transition-transform",
        className,
      )}
      title={update === "status" ? "Status changed: open to see it" : "Recently updated: open to see what changed"}
      aria-label={`${title}: ${what}, open to see it`}
    >
      {update === "change" && <Mail className={cn("text-white", iconClassName)} aria-hidden="true" />}
    </button>
  );
}

const TAB_ICONS: Record<IssueDetailTab, { label: string; Icon: LucideIcon }> = {
  description: { label: "Description", Icon: FileEdit },
  chat: { label: "Chat", Icon: MessageCircle },
  tests: { label: "Tests", Icon: FlaskConical },
  decisions: { label: "Clarifications", Icon: HelpCircle },
  design: { label: "Design", Icon: Palette },
  demo: { label: "Demo", Icon: Video },
};

// SPA-766: the modal's tabs with a change this user hasn't seen, each with the
// same orange dot as its tab there. Opens the ticket on that tab; above the
// card's own click area, like UpdateBadge.
function UnseenTabs({
  tabs,
  title,
  onOpen,
  className,
}: {
  readonly tabs: IssueDetailTab[];
  readonly title: string;
  readonly onOpen: (tab: IssueDetailTab) => void;
  readonly className?: string;
}) {
  if (tabs.length === 0) {
    return null;
  }
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", className)}>
      {tabs.map((tab) => {
        const { label, Icon } = TAB_ICONS[tab];
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onOpen(tab)}
            className="relative z-10 flex h-6 w-6 items-center justify-center rounded-md bg-primary/15 text-foreground transition-colors hover:bg-primary/30"
            title={`${label}: new updates`}
            aria-label={`${title}: new updates in ${label}, open to see them`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-orange-500" aria-hidden="true" />
          </button>
        );
      })}
    </span>
  );
}

// What a card or row shows as new, and how it opens the ticket.
export type IssueUpdateProps = {
  /** On that tab of the modal; without one, on its usual first tab. */
  readonly onOpen: (tab?: IssueDetailTab | null) => void;
  /** The "Recently updated" badge (see UpdateBadge). */
  readonly update?: UnseenUpdate;
  /** The tab the badge opens. */
  readonly updateTab?: IssueDetailTab | null;
  /** The tabs with something new (see UnseenTabs). */
  readonly unseenTabs?: IssueDetailTab[];
};

// Which cycle (sprint) the ticket is in — "C20", highlighted when it's the
// current one. Nothing when the ticket isn't in a cycle.
export function CycleChip({ cycle, lightCard = false }: { readonly cycle: Issue["cycle"]; readonly lightCard?: boolean }) {
  if (cycle?.number == null) return null;
  const title = `Cycle ${cycle.number}${cycle.name ? ` · ${cycle.name}` : ""}${cycle.isActive ? " (current)" : ""}`;
  return (
    <Badge
      variant="outline"
      title={title}
      aria-label={title}
      className={cn(
        "gap-1 smalltext shrink-0 whitespace-nowrap",
        cycle.isActive
          ? "border-primary/40 bg-primary/15 text-primary"
          : lightCard
            ? "border light-card-muted"
            : "border-border text-muted-foreground",
      )}
    >
      <RefreshCw className="h-3 w-3" aria-hidden="true" />
      {cycle.isActive ? "Current" : `C${cycle.number}`}
    </Badge>
  );
}

// statusColors (issues.types.ts) gives these three a flat bg-muted/text-muted-foreground
// pairing that assumes the app's dark background — it blends into a light-card surface
// (see the `lightCard`-gated branches below), so those get a theme-aware outline badge
// instead of the flat statusColors classes.
export const NEUTRAL_STATUS_NAMES = new Set(["Backlog", "Not Started", "waiting"]);

const LABEL_COLOR_CLASSES: Record<string, string> = {
  bug: "bg-destructive text-white",
  improvement: "bg-[hsl(210,70%,35%)] text-white",
  feature: "bg-success text-white",
};

export const LABEL_ICONS: Record<
  string,
  { Icon: LucideIcon; className: string }
> = {
  bug: { Icon: Bug, className: "text-destructive" },
  feature: { Icon: Lightbulb, className: "text-success" },
};

export function LabelPill({
  label,
  iconOnly = false,
  lightCard = false,
}: {
  readonly label: { id: string; name: string; color: string };
  readonly iconOnly?: boolean;
  readonly lightCard?: boolean;
}) {
  const key = label.name.toLowerCase();

  if (iconOnly) {
    if (!LABEL_ICONS[key]) return null;
    const { Icon, className } = LABEL_ICONS[key];
    return (
      <span title={label.name} aria-label={label.name} className="shrink-0">
        <Icon className={`h-3.5 w-3.5 ${className}`} aria-hidden="true" />
      </span>
    );
  }

  const knownClass = LABEL_COLOR_CLASSES[key];

  if (knownClass) {
    return (
      <Badge
        variant="secondary"
        className={`smalltext border-transparent ${knownClass}`}
      >
        {label.name}
      </Badge>
    );
  }

  // Any other label: an outline plate like the cycle chip, with a dot in the
  // label's own Linear color (it used to be a fixed dark red plate).
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 smalltext whitespace-nowrap",
        lightCard ? "border light-card-muted" : "border-border text-muted-foreground",
      )}
    >
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: label.color || "currentColor" }}
        aria-hidden="true"
      />
      {label.name}
    </Badge>
  );
}

// Left-edge accent stripe so priority reads at a glance without having to
// parse the badge text — same hue family as `priorityColors` above, just the
// solid fill instead of the translucent badge treatment.
const PRIORITY_STRIPE_COLORS: Record<Issue["priorityLabel"], string> = {
  Urgent: "bg-destructive",
  High: "bg-chart-1",
  Medium: "bg-primary",
  Low: "bg-chart-5",
  "No priority": "bg-muted-foreground/25",
};

// Text-only counterpart, for the priority label once it's just a plain word
// next to the stripe rather than its own filled badge.
const PRIORITY_TEXT_COLORS: Record<Issue["priorityLabel"], string> = {
  Urgent: "text-destructive",
  High: "text-chart-1",
  Medium: "text-primary",
  Low: "text-chart-5",
  "No priority": "text-muted-foreground",
};

export function IssueCard({
  issue,
  onOpen,
  dueDate,
  completedAt,
  update = null,
  updateTab = null,
  unseenTabs = [],
  lightCard = false,
  statusAndCycleOnly = false,
  showProject = false,
}: IssueUpdateProps & {
  readonly issue: Issue;
  /** Only the status and cycle plates — no estimate or label pills (e.g. the board view). */
  readonly statusAndCycleOnly?: boolean;
  readonly dueDate?: string | null;
  readonly completedAt?: string | null;
  readonly lightCard?: boolean;
  /** Show the ticket's Linear project next to its code. */
  readonly showProject?: boolean;
}) {
  const typeLabel = issue.labels?.nodes?.find(
    (l) => LABEL_ICONS[l.name.toLowerCase()],
  );
  const typeIcon = typeLabel
    ? LABEL_ICONS[typeLabel.name.toLowerCase()]
    : undefined;
  const otherLabels = issue.labels?.nodes?.filter(
    (l) => l.id !== typeLabel?.id,
  );

  return (
    <div
      className={cn(
        // A column filling its slot's height: in a row or grid every card is
        // as tall as the tallest one, with the plates along the bottom.
        "group relative flex h-full min-h-36 flex-col rounded-lg border border-border hover:shadow-md hover:-translate-y-px transition-all duration-150",
        lightCard
          ? "light-card"
          : "bg-surface-raised border-surface-line hover:bg-surface-hover text-foreground",
      )}
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 w-1 rounded-l-lg",
          PRIORITY_STRIPE_COLORS[issue.priorityLabel],
        )}
        aria-hidden="true"
      />
      <button
        type="button"
        className="absolute inset-0 rounded-lg cursor-pointer"
        onClick={() => onOpen()}
        aria-label={issue.title}
      />

      <div className="flex flex-1 flex-col p-4 pl-5">
        <div className="flex items-center gap-1.5 mb-2">
          {typeIcon && (
            <typeIcon.Icon
              className={`h-3.5 w-3.5 shrink-0 ${typeIcon.className}`}
              aria-label={typeLabel!.name}
            />
          )}
          <span
            className={cn(
              "smalltext font-mono shrink-0",
              lightCard ? "light-card-muted" : "text-muted-foreground",
            )}
          >
            {getIssueCode(issue.branchName)}
          </span>
          {/* A status change is a plain dot: smaller than the envelope's circle. */}
          <UpdateBadge
            update={update}
            title={issue.title}
            onOpen={() => onOpen(updateTab)}
            className={cn("shrink-0", update === "status" ? "h-2.5 w-2.5" : "h-4 w-4")}
            iconClassName="h-2.5 w-2.5"
          />
          {showProject && issue.project?.name && (
            <span
              className={cn(
                "smalltext truncate",
                lightCard ? "light-card-muted" : "text-muted-foreground",
              )}
              title={`Project: ${issue.project.name}`}
            >
              · {issue.project.name}
            </span>
          )}
          <span
            className={cn(
              "smalltext ml-auto shrink-0 font-semibold",
              PRIORITY_TEXT_COLORS[issue.priorityLabel],
            )}
          >
            {issue.priorityLabel}
          </span>
        </div>
        <p
          className={cn(
            "text-base font-semibold leading-snug mb-2.5 line-clamp-2",
            lightCard ? "light-card-text" : "text-foreground",
          )}
        >
          {issue.title}
        </p>
        {/* Status, cycle, points and labels sit on the bottom edge. */}
        <div className="mt-auto flex items-center gap-1 flex-wrap">
          {issue?.state?.name &&
            (lightCard && NEUTRAL_STATUS_NAMES.has(issue.state.name) ? (
              <Badge variant="outline" className="smalltext border light-card-text">
                {issue.state.name}
              </Badge>
            ) : (
              <Badge
                variant="secondary"
                className={`smalltext ${
                  statusColors[issue.state.name as keyof typeof statusColors]
                }`}
              >
                {issue.state.name}
              </Badge>
            ))}
          <CycleChip cycle={issue.cycle} lightCard={lightCard} />
          {!statusAndCycleOnly && issue.estimate != null && (
            <EstimateBadge estimate={issue.estimate} />
          )}
          {!statusAndCycleOnly &&
            otherLabels?.map((l) => (
              <LabelPill key={l.id} label={l} lightCard={lightCard} />
            ))}
          <UnseenTabs tabs={unseenTabs} title={issue.title} onOpen={onOpen} className="ml-auto" />
        </div>
        {(dueDate || completedAt) && (
          <div className="mt-1.5 space-y-0.5">
            {dueDate && (
              <p className={cn("smalltext", lightCard ? "light-card-muted" : "text-muted-foreground")}>
                Due: <span className={lightCard ? "light-card-text" : "text-foreground"}>{new Date(dueDate).toLocaleDateString()}</span>
              </p>
            )}
            {completedAt && (
              <p className={cn("smalltext", lightCard ? "light-card-muted" : "text-muted-foreground")}>
                Completed: <span className="text-success">{new Date(completedAt).toLocaleDateString()}</span>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function IssueListRow({
  issue,
  onOpen,
  update = null,
  updateTab = null,
  unseenTabs = [],
  lightCard = false,
  showProject = false,
}: IssueUpdateProps & {
  readonly issue: Issue;
  readonly lightCard?: boolean;
  /** Show the ticket's Linear project after its title. */
  readonly showProject?: boolean;
}) {
  return (
    <div
      className={cn(
        "group relative flex flex-wrap items-center gap-1.5 px-3 py-2.5 rounded-lg transition-all border border-transparent hover:border-border sm:flex-nowrap",
        lightCard
          ? "light-card"
          : "bg-surface-raised border-surface-line hover:bg-surface-hover text-foreground",
      )}
    >
      <button
        type="button"
        className="absolute inset-0 rounded-lg cursor-pointer "
        onClick={() => onOpen()}
        aria-label={issue.title}
      />
      {/* Small screens: the row wraps into two lines — 1) label icon, code,
          title  2) priority, status — since a single squeezed-together line
          left almost no room for the title. `order` re-sequences visually
          without moving anything in the DOM, so sm+ (order-none) falls back
          to plain source order, unchanged. The basis-full spacer below is
          what forces the wrap between the two lines. */}
      <span
        className={cn(
          "order-2 sm:order-none smalltext font-mono flex-shrink-0 whitespace-nowrap",
          lightCard ? "light-card-muted" : "text-muted-foreground",
        )}
      >
        {getIssueCode(issue.branchName)}
      </span>
      <Badge
        variant="outline"
        className={`order-6 sm:order-none smalltext flex-shrink-0 w-24 justify-center px-1 whitespace-nowrap mr-2 ${priorityColors[issue.priorityLabel]}`}
      >
        {issue.priorityLabel}
      </Badge>

      <p
        className={cn(
          "order-3 sm:order-none smalltext font-medium  flex-1 truncate",
          lightCard ? "light-card-text" : "text-foreground",
        )}
      >
        {issue.title}
      </p>
      {showProject && issue.project?.name && (
        <span
          className={cn(
            "order-9 sm:order-none smalltext flex-shrink-0 max-w-[10rem] truncate",
            lightCard ? "light-card-muted" : "text-muted-foreground",
          )}
          title={`Project: ${issue.project.name}`}
        >
          {issue.project.name}
        </span>
      )}
      <UpdateBadge
        update={update}
        title={issue.title}
        onOpen={() => onOpen(updateTab)}
        className="order-4 sm:order-none h-3.5 w-3.5 flex-shrink-0"
        iconClassName="h-2 w-2"
      />
      <UnseenTabs tabs={unseenTabs} title={issue.title} onOpen={onOpen} className="order-4 sm:order-none" />
      <div className="order-5 basis-full sm:hidden" aria-hidden="true" />
      {issue.state?.name &&
        (lightCard && NEUTRAL_STATUS_NAMES.has(issue.state.name) ? (
          <Badge
            variant="outline"
            className="order-7 sm:order-none smalltext flex-shrink-0 whitespace-nowrap border light-card-text"
          >
            {issue.state.name}
          </Badge>
        ) : (
          <Badge
            variant="secondary"
            className={`order-7 sm:order-none smalltext flex-shrink-0 whitespace-nowrap ${
              statusColors[issue.state.name as keyof typeof statusColors]
            }`}
          >
            {issue.state.name}
          </Badge>
        ))}
      <span className="order-8 sm:order-none flex-shrink-0">
        <CycleChip cycle={issue.cycle} lightCard={lightCard} />
      </span>
      <span className="order-1 sm:order-none flex items-center gap-1 flex-shrink-0">
        {issue.labels?.nodes?.map((l) => (
          <LabelPill key={l.id} label={l} iconOnly />
        ))}
      </span>
    </div>
  );
}
