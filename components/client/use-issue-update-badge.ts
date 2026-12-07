"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase-client";
import { useUser } from "context/UserContext";
import type { Issue, IssueDetailTab, UnseenUpdate } from "./issues.types";

// portal.issue_updates holds the latest change per issue (who/when, and the
// tab it was made in), and apart from it the latest status change. Each
// user's own read state lives separately in portal.issue_views (issue_id,
// user_id, viewed_at), so a badge is "unseen" for a given user when their
// view row is missing or older than the issue's last update — independent
// of whether any other member has already opened the issue.
export function useIssueUpdateBadge() {
  const { profile } = useUser();

  const { data: updates } = useQuery({
    queryKey: ["issue-updates"],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_updates")
        .select("issue_id, updated_by, updated_at, tab, status_changed_by, status_changed_at");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: views } = useQuery({
    queryKey: ["issue-views", profile?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_views")
        .select("issue_id, viewed_at")
        .eq("user_id", profile!.id);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!profile?.id,
  });

  return useMemo(() => {
    const updateByIssueId = new Map(
      (updates ?? []).map((r) => [
        r.issue_id,
        {
          updatedBy: r.updated_by as string | null,
          updatedAt: r.updated_at as string | null,
          tab: (r.tab as IssueDetailTab | null) ?? null,
          statusChangedBy: r.status_changed_by as string | null,
          statusChangedAt: r.status_changed_at as string | null,
        },
      ]),
    );
    const viewedAtByIssueId = new Map(
      (views ?? []).map((r) => [r.issue_id, r.viewed_at as string]),
    );

    // Someone else's change at `at`, made after this user last opened the issue.
    function unseen(issueId: string, by: string | null, at: string | null, currentUserEmail?: string) {
      if (!at || by === currentUserEmail) {
        return false;
      }
      const viewedAt = viewedAtByIssueId.get(issueId);
      return !viewedAt || viewedAt < at;
    }

    function unseenUpdate(issue: Issue, currentUserEmail?: string): UnseenUpdate {
      const update = updateByIssueId.get(issue.id);
      if (!update) {
        return null;
      }
      if (unseen(issue.id, update.updatedBy, update.updatedAt, currentUserEmail)) {
        return "change";
      }
      if (unseen(issue.id, update.statusChangedBy, update.statusChangedAt, currentUserEmail)) {
        return "status";
      }
      return null;
    }
    function isOwnUnseenUpdate(issue: Issue, currentUserEmail?: string) {
      const update = updateByIssueId.get(issue.id);
      return !!update && update.updatedBy === currentUserEmail;
    }
    // The modal tab the unseen update was made in, so opening the ticket
    // from its badge lands there. A status change opens the description (the
    // status is there). Null when there's no unseen update, or it's from
    // before the tab was recorded (the modal opens on its default tab).
    function unseenUpdateTab(issue: Issue, currentUserEmail?: string): IssueDetailTab | null {
      const kind = unseenUpdate(issue, currentUserEmail);
      if (kind === "status") {
        return "description";
      }
      if (kind === "change") {
        return updateByIssueId.get(issue.id)?.tab ?? null;
      }
      return null;
    }
    return { unseenUpdate, isOwnUnseenUpdate, unseenUpdateTab };
  }, [updates, views]);
}
