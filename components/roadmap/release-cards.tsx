"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, PackageCheck, Rocket } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCompleteReleaseMutation, useReleases, type ReleaseApproval } from "@/hooks/use-releases";
import { useUser } from "context/UserContext";
import type { Release, ReleaseStatus, UnnumberedMilestone } from "@/lib/releases";
import { cn, formatDay } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// The status colors the whole card, background and border; its text stays
// grey. Released and ready to deploy are both green (the label tells them
// apart); planned ones keep the plain card.
// Every card can be picked, released ones too, to see their tickets (SPA-757).
const STATUS: Record<ReleaseStatus, { label: string; card: string }> = {
  "past-due": { label: "Past due", card: "border-red-500/60 bg-red-500/15 hover:bg-red-500/25" },
  ready: { label: "Ready to deploy", card: "border-green-500/60 bg-green-500/15 hover:bg-green-500/25" },
  "in-progress": { label: "In progress", card: "border-yellow-400/60 bg-yellow-400/15 hover:bg-yellow-400/25" },
  planned: { label: "Planned", card: "border-surface-line bg-surface-raised hover:bg-surface-hover dark:hover:bg-[hsl(0_0%_18%)]" },
  released: { label: "Released", card: "border-green-500/60 bg-green-500/15 hover:bg-green-500/25" },
};

// Same size as the others, so the row lines up. About five fit the row
// (gap-3 between them); more scroll sideways. Never narrower than 12rem.
// relative: keeps its sr-only text inside the scrolling row.
const CARD_BOX = "relative flex min-w-48 shrink-0 basis-[calc((100%-3rem)/5)] flex-col gap-1 rounded-lg border p-3 text-left";

// SPA-771: the card's label for the client's release approval: "Approved"
// with the date to deploy on, or, for a ready release of a customer that
// approves releases, "Awaiting approval" so nobody deploys it yet.
type CardApproval = { deployDate: string | null } | "awaiting" | null;

function statusLabel(release: Release, approval: CardApproval): string {
  if (approval === "awaiting") {
    return "Awaiting approval";
  }
  if (approval) {
    return "Approved";
  }
  return STATUS[release.status].label;
}

function ReleaseCardBody({ release, approval = null }: Readonly<{ release: Release; approval?: CardApproval }>) {
  const label = statusLabel(release, approval);
  return (
    <>
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="text-lg font-semibold text-foreground">
          <span className="sr-only">Release </span>
          {release.number}
        </span>
        <span className="smalltext italic whitespace-nowrap text-muted-foreground">{label}</span>
      </span>
      <span className="flex items-center gap-1.5 smalltext text-muted-foreground">
        {release.targetDate ? formatDay(release.targetDate) : "No date"}
        {release.datesDiffer && (
          // The card's tooltip explains it.
          <span className="inline-flex">
            <AlertCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="sr-only">Dates differ, latest shown</span>
          </span>
        )}
      </span>
      <span className="smalltext text-muted-foreground tabular-nums">
        {release.total === 0 ? "No tickets" : `${release.closed} of ${release.total} done`}
      </span>
      {release.projectNames.length > 0 && (
        <span className="smalltext truncate text-muted-foreground">{release.projectNames.join(", ")}</span>
      )}
      {approval && approval !== "awaiting" && approval.deployDate && (
        <span className="flex items-center gap-1.5 smalltext font-medium text-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-green-500" aria-hidden="true" />
          Deploy on {formatDay(approval.deployDate)}
        </span>
      )}
    </>
  );
}

// The release narrowed to one of its milestones (one project's), picked from
// the card's list: the pages filter by milestoneIds, so it lists only those
// tickets, as a release row does on the roadmap.
function onlyMilestone(release: Release, m: Release["milestones"][number]): Release {
  return {
    ...release,
    milestoneIds: [m.id],
    milestoneNames: [m.name],
    projectNames: m.projectName ? [m.projectName] : [],
    milestones: [m],
  };
}

function ReleaseCard({
  release,
  selected,
  pickedMilestoneId,
  approval,
  onClick,
  onPickMilestone,
}: Readonly<{
  release: Release;
  selected: boolean;
  approval: CardApproval;
  // The one milestone it's narrowed to, when one was picked from its list.
  pickedMilestoneId: string | null;
  onClick: () => void;
  onPickMilestone: (m: Release["milestones"][number]) => void;
}>) {
  const status = STATUS[release.status];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-pressed={selected}
          className={cn(
            CARD_BOX,
            status.card,
            // Hover: a bit brighter and lifted.
            "transition duration-200 hover:shadow-lg hover:shadow-black/10 dark:hover:shadow-black/40 motion-safe:hover:-translate-y-1",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            selected && "ring-2 ring-primary",
          )}
        >
          <ReleaseCardBody release={release} approval={approval} />
        </button>
      </TooltipTrigger>
      {/* Its milestones, and why the dates may not match: the project's own
          colors, and 16px so it can be read. Picking one lists only its
          tickets; picking it again, the whole release's. */}
      <TooltipContent
        side="bottom"
        align="start"
        className="max-w-sm rounded-lg border border-surface-line bg-surface-raised px-3 py-2 smalltext text-foreground shadow-lg shadow-black/10 dark:shadow-black/40"
      >
        {release.datesDiffer && (
          <p className="mb-1.5 flex items-center gap-1.5 font-medium text-primary">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Dates differ, latest shown
          </p>
        )}
        <ul className="-mx-1.5 space-y-0.5">
          {release.milestones.map((m) => {
            const picked = selected && pickedMilestoneId === m.id;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => onPickMilestone(m)}
                  aria-pressed={picked}
                  className={cn(
                    "w-full rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-surface-hover",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    picked && "bg-primary/15 hover:bg-primary/20",
                  )}
                >
                  <span className={cn("font-medium", picked && "text-primary")}>{m.name}</span>
                  <span className="text-muted-foreground">
                    {[m.projectName, m.targetDate ? formatDay(m.targetDate) : "No date"]
                      .filter(Boolean)
                      .map((part) => ` · ${part}`)
                      .join("")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

// For admins: the milestones that aren't in any card because their title
// doesn't start with a release number. They're renamed in the ticket system.
function UnnumberedWarning({ milestones }: Readonly<{ milestones: UnnumberedMilestone[] }>) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const several = milestones.length > 1;
  return (
    <div className="mb-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 smalltext">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-[5px] h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0">
          {several
            ? `${milestones.length} releases have no number, so they don't show here.`
            : "1 release has no number, so it doesn't show here."}{" "}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={listId}
            className="font-medium text-primary hover:underline"
          >
            {open ? "Hide" : "View"}
          </button>
        </p>
      </div>
      <ul id={listId} hidden={!open} className="mt-2 max-h-60 space-y-1 overflow-y-auto custom-scrollbar">
        {milestones.map((m) => (
          <li key={m.id} className="flex flex-wrap items-baseline gap-x-2 break-words">
            <span className="min-w-0 font-medium text-foreground">{m.name}</span>
            {m.projectName && <span className="text-muted-foreground">{m.projectName}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// SPA-776: for developers and admins, once they've deployed the approved
// release: its Approved tickets go to Done, so the card shows Released.
// Asks first: it changes the tickets in the ticket system.
function MarkReleasedButton({ slug, release, email }: Readonly<{ slug: string; release: Release; email: string }>) {
  const [open, setOpen] = useState(false);
  const mutation = useCompleteReleaseMutation(slug);
  const confirm = () => {
    mutation.mutate(
      { email, release: release.number },
      {
        onSuccess: ({ moved, failed }) => {
          setOpen(false);
          if (failed.length > 0) {
            toast.error(`${failed.length} ${failed.length === 1 ? "ticket" : "tickets"} of release ${release.number} couldn't be moved to Done. Try again.`);
          } else {
            toast.success(`Release ${release.number} released: ${moved} ${moved === 1 ? "ticket" : "tickets"} moved to Done`);
          }
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };
  return (
    <>
      <Button size="sm" className="smalltext ml-auto shrink-0 font-semibold" onClick={() => setOpen(true)}>
        <PackageCheck className="h-4 w-4" aria-hidden="true" />
        Mark as Released
      </Button>
      {open && (
        <Dialog open onOpenChange={(next) => !next && !mutation.isPending && setOpen(false)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Mark release {release.number} as released?</DialogTitle>
              <DialogDescription className="smalltext">
                Every Approved ticket in this release moves to Done in the ticket system, and the release shows as Released.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" className="smalltext" onClick={() => setOpen(false)} disabled={mutation.isPending}>
                Cancel
              </Button>
              <Button size="sm" className="smalltext font-semibold" onClick={confirm} disabled={mutation.isPending}>
                <PackageCheck className="h-4 w-4" aria-hidden="true" />
                {mutation.isPending ? "Moving tickets…" : "Mark as Released"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

// SPA-771: the client approved a release; the developers deploy it on the
// date they picked. SPA-776: then mark it released from here.
function ApprovalNotice({
  release,
  approval,
  action,
}: Readonly<{ release: Release; approval: ReleaseApproval; action?: React.ReactNode }>) {
  const by = approval.approvedBy ? ` by ${approval.approvedBy}` : "";
  // A timestamp: the day in the viewer's time zone.
  const approvedDay = approval.approvedAt
    ? new Date(approval.approvedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : null;
  const on = approvedDay ? ` on ${approvedDay}` : "";
  return (
    <div className="mb-3 flex flex-wrap items-start gap-2 rounded-lg border border-green-500/40 bg-green-500/10 px-3 py-2 smalltext text-foreground">
      <CheckCircle2 className="mt-[5px] h-4 w-4 shrink-0 text-green-500" aria-hidden="true" />
      <p className="min-w-0">
        <span className="font-semibold">Release {release.number} approved</span>
        {by}
        {on}.
        {approval.deployDate && (
          <>
            {" "}Deploy it on <span className="font-semibold">{formatDay(approval.deployDate)}</span>.
          </>
        )}
      </p>
      {action}
    </div>
  );
}

// At the top of Monitor (and the developer's Dashboard): one card per release
// number, left to right by date. The row starts at the next upcoming one;
// past ones (released or past due) are to its left, newest first as it
// scrolls back.
// Picking one lists its tickets, whatever the project (again: closes them).
export function ReleaseCards({
  slug,
  selectedNumber,
  onSelect,
}: Readonly<{
  slug: string;
  selectedNumber: string | null;
  onSelect: (release: Release | null) => void;
}>) {
  const { profile } = useUser();
  const { releases, unnumbered, approval, query } = useReleases(slug);
  // SPA-771: the release the client approved, while it isn't deployed yet.
  const approvedRelease = approval?.release
    ? releases.find((r) => r.number === approval.release && r.status !== "released")
    : undefined;
  const cardApproval = (release: Release): CardApproval => {
    if (release === approvedRelease) {
      return { deployDate: approval?.deployDate ?? null };
    }
    return approval?.required && release.status === "ready" ? "awaiting" : null;
  };
  // Only Spark & Co can rename them: admins and our own developers, not the
  // ones a customer added ("internal", External to admins) nor clients.
  const canRename =
    profile?.role === "admin" || (profile?.role === "developer" && profile.developerType !== "internal");
  const toNumber = canRename ? unnumbered : [];
  // SPA-776: who deploys: admins and developers.
  const canMarkReleased = profile?.role === "admin" || profile?.role === "developer";
  // The milestone picked from a card's list. Only counts while that card is
  // still the one picked: the page can clear it (closing the tickets).
  const [pickedMilestone, setPickedMilestone] = useState<{ number: string; id: string } | null>(null);
  const pickedMilestoneId = pickedMilestone?.number === selectedNumber ? pickedMilestone.id : null;

  // Scrolled once, when they've loaded, so the first card in view is the next
  // upcoming one (undated ones count as upcoming: they're last). Instant: it's
  // where the row starts.
  const rowRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef(false);
  const firstPending = releases.findIndex((r) => r.status !== "released" && r.status !== "past-due");
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (scrolledRef.current || !row || releases.length === 0) return;
    scrolledRef.current = true;
    const cards = row.children;
    const anchor = cards[firstPending === -1 ? cards.length - 1 : firstPending] as HTMLElement | undefined;
    const first = cards[0] as HTMLElement | undefined;
    if (anchor && first) {
      row.scrollLeft = anchor.offsetLeft - first.offsetLeft;
    }
  }, [releases.length, firstPending]);

  // Nothing to show once we know there are none.
  if (!query.isLoading && !query.isError && releases.length === 0 && toNumber.length === 0) return null;

  return (
    <Card
      role="region"
      aria-labelledby="releases-heading"
      className="min-w-0 bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl"
    >
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
        <CardTitle id="releases-heading" level={2} className="body font-semibold flex min-h-9 items-center gap-2">
          <Rocket className="h-4 w-4 text-primary" aria-hidden="true" />
          Releases
        </CardTitle>
      </CardHeader>
      <CardContent>
        {query.isLoading && (
          <div role="status" className="flex gap-3 overflow-hidden">
            <span className="sr-only">Loading releases…</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} aria-hidden="true" className="h-32 w-48 shrink-0 animate-pulse rounded-lg bg-muted-foreground/10" />
            ))}
          </div>
        )}
        {query.isError && (
          // The flex gap spaces the message and the button.
          <p role="alert" className="flex flex-wrap items-center gap-x-2 smalltext text-red-400">
            <span>Couldn&apos;t load the releases.</span>
            <button type="button" onClick={() => void query.refetch()} className="font-medium text-primary hover:underline">
              Try again
            </button>
          </p>
        )}
        {!query.isLoading && !query.isError && toNumber.length > 0 && <UnnumberedWarning milestones={toNumber} />}
        {approvedRelease && approval && (
          <ApprovalNotice
            release={approvedRelease}
            approval={approval}
            action={
              canMarkReleased && profile?.email ? (
                <MarkReleasedButton slug={slug} release={approvedRelease} email={profile.email} />
              ) : undefined
            }
          />
        )}
        {!query.isLoading && !query.isError && releases.length === 0 && (
          <p className="smalltext text-muted-foreground">No releases yet.</p>
        )}
        {releases.length > 0 && (
          // Room around them for the focus and selection rings, and the hover lift.
          <TooltipProvider delayDuration={200}>
            <div ref={rowRef} className="-m-1 -mt-2 flex gap-3 overflow-x-auto p-1 pb-3 pt-2 custom-scrollbar">
              {releases.map((release) => {
                const selected = release.number === selectedNumber;
                const narrowed = selected && pickedMilestoneId !== null;
                return (
                  <ReleaseCard
                    key={release.number}
                    release={release}
                    selected={selected}
                    pickedMilestoneId={pickedMilestoneId}
                    approval={cardApproval(release)}
                    // Narrowed to one milestone: back to the whole release.
                    // Otherwise it toggles.
                    onClick={() => {
                      setPickedMilestone(null);
                      onSelect(selected && !narrowed ? null : release);
                    }}
                    onPickMilestone={(m) => {
                      if (narrowed && pickedMilestoneId === m.id) {
                        setPickedMilestone(null);
                        onSelect(release);
                      } else {
                        setPickedMilestone({ number: release.number, id: m.id });
                        onSelect(onlyMilestone(release, m));
                      }
                    }}
                  />
                );
              })}
            </div>
          </TooltipProvider>
        )}
      </CardContent>
    </Card>
  );
}
