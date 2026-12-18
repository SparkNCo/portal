"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase-client";
import { useUser } from "context/UserContext";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { deriveIssueKind } from "@/lib/utils";
import type { Issue, IssueDetailTab } from "./issues.types";

// The modal's tabs, in its order. The description's changes are any edit of
// the ticket: title, description, priority, cycle or release.
const DOT_TABS: IssueDetailTab[] = ["description", "chat", "tests", "decisions", "design", "demo"];

type TabUpdate = { tab: string; updated_at: string; updated_by: string | null };

// Changed by someone else after this user last opened the tab.
function isUnseenUpdate(update: TabUpdate | undefined, viewedAt: string | undefined, email: string | undefined): boolean {
  if (!update || update.updated_by === email) {
    return false;
  }
  return !viewedAt || viewedAt < update.updated_at;
}

// The same dots for the ticket cards: every ticket's tabs at once. Returns the
// unseen tabs of a ticket.
export function useUnseenTabs(): (issue: Issue) => IssueDetailTab[] {
  const { profile } = useUser();
  const userId = profile?.id;
  const email = profile?.email;

  const { data: updates } = useQuery({
    queryKey: ["issue-tab-updates", "all"],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_tab_updates")
        .select("issue_id, tab, updated_at, updated_by")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: views } = useQuery({
    queryKey: ["issue-tab-views", "all", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .schema("portal")
        .from("issue_tab_views")
        .select("issue_id, tab, viewed_at")
        .eq("user_id", userId!)
        .order("viewed_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!userId,
  });

  const unseenByIssue = useMemo(() => {
    const unseen = new Map<string, Set<string>>();
    // Nothing until both have loaded, so no dot flashes in.
    if (!updates || !views) {
      return unseen;
    }
    const viewedAt = new Map(views.map((v) => [`${v.issue_id}|${v.tab}`, v.viewed_at as string]));
    for (const update of updates) {
      if (isUnseenUpdate(update, viewedAt.get(`${update.issue_id}|${update.tab}`), email)) {
        unseen.set(update.issue_id, (unseen.get(update.issue_id) ?? new Set()).add(update.tab));
      }
    }
    return unseen;
  }, [updates, views, email]);

  return useCallback(
    (issue) => {
      const unseen = unseenByIssue.get(issue.id);
      if (!unseen) {
        return [];
      }
      // Bugs have no Design tab.
      const isBug = deriveIssueKind(issue.labels?.nodes) === "bug";
      return DOT_TABS.filter((tab) => unseen.has(tab) && !(isBug && tab === "design"));
    },
    [unseenByIssue],
  );
}

// SPA-766: which tabs of the ticket modal have a change this user hasn't seen
// (the orange dot on the tab). portal.issue_tab_updates holds the last change
// in each tab of a ticket and who made it (markIssueUpdated); portal.
// issue_tab_views, when each user last opened each tab. A tab is unseen when
// someone else changed it after this user last opened it.
//
// The tab on screen is marked seen as soon as it has something unseen, so
// its dot never shows, and a change that arrives while it's open is marked
// seen too. Except the description: it's where the ticket usually opens, so
// its dot stays until the user leaves the tab, or it would never be seen.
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

  // Nothing until both have loaded, so no dot flashes in.
  const isUnseen = (tab: IssueDetailTab): boolean => {
    if (!updates || !views) {
      return false;
    }
    return isUnseenUpdate(
      updates.find((u) => u.tab === tab),
      views.find((v) => v.tab === tab)?.viewed_at,
      email,
    );
  };

  // The ticket whose description had something new when it was opened.
  const [newDescriptionOf, setNewDescriptionOf] = useState<string | null>(null);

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
      .then(() => queryClient.invalidateQueries({ queryKey: ["issue-tab-views"] }))
      .catch(() => {});
    // Once per tab opened and per new change in it. The cards' dots too.
  }, [issueId, userId, activeTab, activeTabUnseen, activeTabUpdatedAt, queryClient]);

  useEffect(() => {
    if (activeTab !== "description") {
      setNewDescriptionOf(null);
    } else if (activeTabUnseen) {
      setNewDescriptionOf(issueId);
    }
  }, [issueId, activeTab, activeTabUnseen]);

  // The tab on screen shows no dot, it's being seen (but the description).
  return (tab: IssueDetailTab) => {
    if (tab !== activeTab) {
      return isUnseen(tab);
    }
    return tab === "description" && newDescriptionOf === issueId;
  };
}
