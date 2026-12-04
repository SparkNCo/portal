"use client";

import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/components/ui/button";

// Before creating a ticket in a release whose title doesn't start with a
// release number (lib/releases.ts → releaseNumber): it won't be in any of
// Monitor's release cards. They can go back and pick another, or create it
// anyway.
export function ReleaseNumberWarning({
  releaseNames,
  onCancel,
  onConfirm,
}: Readonly<{
  // The releases without a number; the modal is open while there's any.
  releaseNames: string[];
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  const several = releaseNames.length > 1;
  return (
    <Dialog open={releaseNames.length > 0} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent role="alertdialog" className="w-[95vw] sm:w-full sm:max-w-md">
        <DialogTitle className="flex items-center gap-2 pr-6 text-left text-base">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          {several ? "These releases have no number" : "This release has no number"}
        </DialogTitle>
        <DialogDescription asChild>
          <div className="space-y-2 smalltext text-muted-foreground">
            <ul className="space-y-1 break-words font-medium text-foreground">
              {releaseNames.map((name) => (
                <li key={name}>“{name}”</li>
              ))}
            </ul>
            <p>
              {several ? "Their titles don't" : "Its title doesn't"} start with a release number (like “2.1: …”), so{" "}
              {several ? "these tickets" : "this ticket"} won&apos;t show in any release card on Monitor.
            </p>
          </div>
        </DialogDescription>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel}>
            Go back
          </Button>
          <Button type="button" onClick={onConfirm}>
            Create anyway
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
