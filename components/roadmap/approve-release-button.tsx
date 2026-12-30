"use client";

import { useState } from "react";
import { CheckCircle2, PackageCheck, Rocket, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { useParams } from "next/navigation";
import { useUser } from "context/UserContext";
import { useReleaseApprovalMutation, useReleases } from "@/hooks/use-releases";
import { useRoadmapIssues } from "@/hooks/use-roadmap-issues";
import { isClosedIssue } from "@/components/client/issues.types";
import { todayIso, type Release } from "@/lib/releases";
import { formatDay, safeDecodeURIComponent } from "@/lib/utils";

// SPA-771: in the header, left of the bell, on every page of an initiative.
// The client side (customer, stakeholders; admins previewing) gets an orange
// "Approve Release" button while a release is ready to deploy, then a quieter
// "Remove Approval" once it's approved. Only for customers with
// customers.release_approval_required (on by default). The developers see the
// approval on the release cards (release-cards.tsx) and get a notification.
const APPROVER_ROLES = new Set(["customer", "stakeholder", "admin"]);

export function ApproveReleaseButton() {
  // The initiative in the URL (/{slug}/…); none on /admin or /dev pages.
  const { slug: rawSlug } = useParams<{ slug?: string }>();
  const slug = rawSlug ? safeDecodeURIComponent(rawSlug) : null;
  const { profile } = useUser();
  const canApprove = !!slug && APPROVER_ROLES.has(profile?.role ?? "");
  const { releases, approval } = useReleases(slug ?? "", canApprove);
  const mutation = useReleaseApprovalMutation(slug ?? "");
  const [open, setOpen] = useState(false);

  if (!canApprove || !approval?.required) {
    return null;
  }

  // Approved and not deployed yet: it can be taken back.
  const approved = approval.release
    ? releases.find((r) => r.number === approval.release && r.status !== "released")
    : undefined;
  const ready = releases.find((r) => r.status === "ready");

  if (approved) {
    const deployNote = approval.deployDate ? `, to deploy on ${formatDay(approval.deployDate)}` : "";
    const approvedTitle = `Release ${approved.number} approved${deployNote}`;
    const removeApproval = () => {
      mutation.mutate(
        { action: "remove", email: profile!.email },
        {
          onSuccess: () => toast.success(`Approval of release ${approved.number} removed`),
          onError: (err) => toast.error(err.message),
        },
      );
    };
    return (
      <Button
        variant="ghost"
        size="sm"
        className="smalltext text-muted-foreground"
        onClick={removeApproval}
        disabled={mutation.isPending}
        title={approvedTitle}
      >
        <Undo2 className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{mutation.isPending ? "Removing…" : "Remove Approval"}</span>
        <span className="sr-only sm:hidden">Remove approval of release {approved.number}</span>
      </Button>
    );
  }

  if (!ready) {
    return null;
  }

  return (
    <>
      <Button size="sm" className="smalltext font-semibold" onClick={() => setOpen(true)}>
        <Rocket className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Approve Release</span>
        <span className="sr-only sm:hidden">Approve release {ready.number}</span>
      </Button>
      {open && (
        <ApproveReleaseDialog
          slug={slug!}
          release={ready}
          saving={mutation.isPending}
          onClose={() => setOpen(false)}
          onApprove={(deployDate) => {
            mutation.mutate(
              { action: "approve", email: profile!.email, release: ready.number, deployDate },
              {
                onSuccess: () => {
                  setOpen(false);
                  toast.success(`Release ${ready.number} approved for ${formatDay(deployDate)}`);
                },
                onError: (err) => toast.error(err.message),
              },
            );
          }}
        />
      )}
    </>
  );
}

function ApproveReleaseDialog({
  slug,
  release,
  saving,
  onClose,
  onApprove,
}: Readonly<{
  slug: string;
  release: Release;
  saving: boolean;
  onClose: () => void;
  onApprove: (deployDate: string) => void;
}>) {
  // Defaults to the milestone's target date (the latest one when the
  // release's milestones differ), never a past day.
  const today = todayIso();
  const [deployDate, setDeployDate] = useState(
    release.targetDate && release.targetDate >= today ? release.targetDate : today,
  );
  const { issues, loading } = useRoadmapIssues(
    slug,
    { projectName: "", projectId: null, milestoneName: null, milestoneId: null, cycleKey: null, milestoneIds: release.milestoneIds },
    true,
  );
  const shipping = issues.filter(isClosedIssue);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(deployDate) && deployDate >= today;

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15">
              <PackageCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <DialogTitle>Congratulations!</DialogTitle>
              <DialogDescription className="smalltext">
                Release {release.number} is ready to deploy: {release.closed} {release.closed === 1 ? "ticket" : "tickets"} done.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-5 border-t border-border pt-4">
          <section aria-labelledby="release-summary-heading" className="space-y-2">
            <h3 id="release-summary-heading" className="smalltext font-semibold text-foreground">
              What&apos;s being deployed
            </h3>
            <ul className="smalltext space-y-1 text-muted-foreground">
              {release.milestones.map((m) => (
                <li key={m.id}>
                  <span className="text-foreground">{m.name}</span>
                  {m.projectName && <span> · {m.projectName}</span>}
                </li>
              ))}
            </ul>
            {loading ? (
              <output className="block smalltext text-muted-foreground">Loading tickets…</output>
            ) : (
              shipping.length > 0 && (
                <ul className="custom-scrollbar max-h-48 space-y-1 overflow-y-auto rounded-md bg-surface-raised p-3">
                  {shipping.map((issue) => (
                    <li key={issue.id} className="smalltext flex gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="text-muted-foreground">{issue.branchName}</span>{" "}
                        <span className="text-foreground">{issue.title}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )
            )}
          </section>

          <div className="space-y-1">
            <label id="release-deploy-date-label" htmlFor="release-deploy-date" className="smalltext font-semibold text-foreground">
              Deployment date
            </label>
            <DatePicker
              id="release-deploy-date"
              value={deployDate}
              min={today}
              onChange={setDeployDate}
              className="smalltext w-48"
              aria-labelledby="release-deploy-date-label"
              aria-describedby="release-deploy-date-help"
            />
            <p id="release-deploy-date-help" className="smalltext text-muted-foreground">
              {release.targetDate
                ? `Your current target date is ${formatDay(release.targetDate)}. If you pick a different date, the team will be informed.`
                : "This release has no target date yet. The team will be informed of the date you pick."}
            </p>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" className="smalltext" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" className="smalltext font-semibold" onClick={() => onApprove(deployDate)} disabled={saving || !validDate}>
              <Rocket className="h-4 w-4" aria-hidden="true" />
              {saving ? "Approving…" : "Approve Release"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
