"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase-client";
import { useUser } from "context/UserContext";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import type { IssueDetailTab } from "./issues.types";

// SPA-766: which tabs of the ticket modal have a change this user hasn't seen
// (the orange dot on the tab). portal.issue_tab_updates holds the last change
// in each tab of a ticket and who made it (markIssueUpdated); portal.
// issue_tab_views, when each user last opened each tab. A tab is unseen when
// someone else changed it after this user last opened it.
//
// The tab on screen is marked seen as soon as it has something unseen, so
// its dot never shows, and a change that arrives while it's open is marked
// seen too.
export function useIssueTabUpdates(issueId: string, activeTab: IssueDetailTab) {
  const { profile } = useUser();
  const queryClient = useQueryClient();
  const userId = profile?.id;
  const email = profile?.email;

  const { data: updates } = useQuery({
    queryKey: ["issue-tab-updates", issueId],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_tab_updates")
        .select("tab, updated_at, updated_by")
        .eq("issue_id", issueId);
      if (error) throw error;
      return data ?? [];
    },
    // A change someone makes while the modal is open shows without reopening it.
    refetchInterval: 30_000,
  });

  const { data: views } = useQuery({
    queryKey: ["issue-tab-views", issueId, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_tab_views")
        .select("tab, viewed_at")
        .eq("issue_id", issueId)
        .eq("user_id", userId!);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!userId,
  });

  // Unseen: changed by someone else after this user last opened the tab.
  // Nothing until both have loaded, so no dot flashes in.
  const isUnseen = (tab: IssueDetailTab): boolean => {
    if (!updates || !views) {
      return false;
    }
    const update = updates.find((u) => u.tab === tab);
    if (!update || update.updated_by === email) {
      return false;
    }
    const viewedAt = views.find((v) => v.tab === tab)?.viewed_at;
    return !viewedAt || viewedAt < update.updated_at;
  };

  const activeTabUnseen = isUnseen(activeTab);
  const activeTabUpdatedAt = updates?.find((u) => u.tab === activeTab)?.updated_at ?? null;

  useEffect(() => {
    if (!userId || !activeTabUnseen) {
      return;
    }
    fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/seen`, {
      method: "POST",
      headers: API_JSON_HEADERS,
      body: JSON.stringify({ issueId, userId, tab: activeTab }),
    })
      .then(() => queryClient.invalidateQueries({ queryKey: ["issue-tab-views", issueId, userId] }))
      .catch(() => {});
    // Once per tab opened and per new change in it.
  }, [issueId, userId, activeTab, activeTabUnseen, activeTabUpdatedAt, queryClient]);

  // The tab on screen never shows a dot: it's being seen.
  return (tab: IssueDetailTab) => tab !== activeTab && isUnseen(tab);
}
