"use client";

import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/components/ui/button";
import { IssueDetailModal } from "@/components/client/issue-detail-modal";
import type { Issue } from "@/components/client/issues.types";
import { getIssueCode } from "@/lib/utils";
import { type SimilarTickets, fetchIssueById } from "@/components/shared/similar-issues-hint";

// Before creating a ticket that looks like one that already exists: they can
// open those, go back, or create it anyway. `found` has an entry per new ticket
// with similar ones (several only in Bulk Import); the modal is open while
// there's any.
export function SimilarTicketsWarning({
  slug,
  found,
  onCancel,
  onConfirm,
}: Readonly<{
  slug: string;
  found: SimilarTickets[];
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Issue | null>(null);
  const several = found.length > 1;

  const openTicket = async (id: string, issue: Issue | null) => {
    setLoadingId(id);
    try {
      setViewing(issue ?? (await fetchIssueById(id)));
    } catch {
      toast.error("Failed to load ticket. Please try again.");
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <>
      <Dialog open={found.length > 0} onOpenChange={(open) => !open && onCancel()}>
        <DialogContent role="alertdialog" className="w-[95vw] max-h-[90vh] overflow-y-auto sm:w-full sm:max-w-lg">
          <DialogTitle className="flex items-center gap-2 pr-6 text-left text-base">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            {several ? "Some of these may already exist" : "This may already exist"}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3 smalltext text-muted-foreground">
              <p>
                {several
                  ? `${found.length} of your tickets look like existing ones. Check them before creating.`
                  : "There are similar tickets. Check them before creating another one."}
              </p>
              {found.map((entry) => (
                <div key={entry.key} className="space-y-1">
                  {several && <p className="break-words font-medium text-foreground">{entry.title}</p>}
                  <ul className="space-y-1">
                    {entry.matches.map(({ id, title, issue }) => (
                      <li key={id}>
                        <button
                          type="button"
                          onClick={() => void openTicket(id, issue)}
                          disabled={loadingId === id}
                          title={`Open ${title}`}
                          className="flex w-full items-center gap-2 rounded-md border border-surface-line bg-surface-raised px-3 py-2 text-left transition-colors hover:bg-surface-hover disabled:opacity-60"
                        >
                          {issue?.branchName && (
                            <span className="shrink-0 font-mono">{getIssueCode(issue.branchName)}</span>
                          )}
                          <span className="min-w-0 flex-1 break-words font-medium text-foreground">{title}</span>
                          {issue?.state?.name && <span className="shrink-0">{issue.state.name}</span>}
                          {loadingId === id && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </DialogDescription>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="smalltext" onClick={onCancel}>
              Go back
            </Button>
            <Button type="button" className="smalltext" onClick={onConfirm}>
              Create anyway
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {viewing && <IssueDetailModal issue={viewing} slug={slug} onClose={() => setViewing(null)} />}
    </>
  );
}
