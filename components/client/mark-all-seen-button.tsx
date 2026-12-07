"use client";

import { useState } from "react";
import { CheckCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/components/ui/button";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { useUser } from "context/UserContext";
import type { Issue } from "./issues.types";
import { useIssueUpdateBadge } from "./use-issue-update-badge";

type IssueView = { issue_id: string; viewed_at: string };

// Page header button: clears every "Recently updated" badge on the page's
// tickets at once (marks them seen for this user, as opening each would).
// Only the page's tickets: portal.issue_updates spans every customer. Hidden
// while none of them has a badge.
export function MarkAllSeenButton({ issues }: { readonly issues: readonly Issue[] }) {
  const { profile } = useUser();
  const { unseenUpdate } = useIssueUpdateBadge();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const unseenIds = [...new Set(issues.filter((i) => unseenUpdate(i, profile?.email)).map((i) => i.id))];
  if (!profile?.id || unseenIds.length === 0) {
    return null;
  }
  const userId = profile.id;

  const markAllSeen = async () => {
    setSaving(true);
    const viewsKey = ["issue-views", userId];
    // Badges go right away; the refetch below confirms it.
    const viewedAt = new Date().toISOString();
    queryClient.setQueryData<IssueView[]>(viewsKey, (views = []) => [
      ...views.filter((v) => !unseenIds.includes(v.issue_id)),
      ...unseenIds.map((id) => ({ issue_id: id, viewed_at: viewedAt })),
    ]);
    try {
      await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/seen`, {
        method: "POST",
        headers: API_JSON_HEADERS,
        body: JSON.stringify({ issueIds: unseenIds, userId }),
      });
    } finally {
      setSaving(false);
      await queryClient.invalidateQueries({ queryKey: viewsKey });
    }
  };

  const label = `Mark ${unseenIds.length} updated ticket${unseenIds.length === 1 ? "" : "s"} as seen`;
  return (
    <Button
      size="sm"
      variant="outline"
      className="smalltext"
      onClick={() => void markAllSeen()}
      disabled={saving}
      title={label}
      aria-label={label}
    >
      <CheckCheck className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">Mark all as seen</span>
    </Button>
  );
}
