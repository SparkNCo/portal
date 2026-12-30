import { useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import type { CycleSelection } from "@/components/roadmap/ProjectRow";
import type { Issue } from "@/components/client/issues.types";

function toIssue(issue: any): Issue {
  return {
    id: issue.id,
    branchName: issue.identifier ?? issue.id,
    title: issue.title ?? "Untitled",
    priorityLabel: issue.priorityLabel ?? "Low",
    state: issue.state,
    description: issue.description ?? null,
    // The roadmap's queries don't ask for label ids; cards tell them apart by it.
    labels: issue.labels && {
      nodes: (issue.labels.nodes ?? []).map((l: any) => ({ ...l, id: l.id ?? l.name })),
    },
    estimate: issue.estimate ?? null,
    createdAt: issue.createdAt,
    dueDate: issue.dueDate ?? null,
    completedAt: issue.completedAt ?? null,
    // The detail modal's cycle picker shows it (null: in no cycle).
    cycle: issue.cycle ?? null,
    ...(issue.project && { project: issue.project }),
  };
}

// GET /roadmap's query for what was clicked on the timeline: a specific cycle,
// or, when a project/milestone was clicked directly, every issue under it with
// no cycle restriction (the edge function branches on cycleId's absence, and
// milestoneId takes priority over projectId there since a milestone already
// implies one project). The milestone always goes to the network: filtering
// the project's own (paginated, first: 25) list here would silently miss the
// ones that aren't on its first page.
// A whole cycle (its column header clicked: no project or milestone) also
// sends the slug, so the backend lists only this customer's tickets in it.
// A release card's milestones can be narrowed by a cycle and a project too.
function buildIssuesParams(sel: CycleSelection, slug: string, after?: string | null) {
  const params = new URLSearchParams();
  if (sel.milestoneIds?.length) {
    params.set("milestoneIds", sel.milestoneIds.join(","));
    if (sel.cycleKey) params.set("cycleId", sel.cycleKey);
    if (sel.projectId) params.set("projectId", sel.projectId);
    if (after) params.set("after", after);
    return params;
  }
  if (sel.cycleKey) params.set("cycleId", sel.cycleKey);
  if (sel.cycleKey && !sel.projectId && !sel.milestoneId) params.set("slug", slug);
  if (sel.milestoneId) params.set("milestoneId", sel.milestoneId);
  if (sel.projectId) params.set("projectId", sel.projectId);
  if (after) params.set("after", after);
  return params;
}

// The real, complete set of issues of what's selected on the roadmap (a
// project, a release or a cycle of either), straight from the ticket system.
// Under the "roadmap" key on purpose: a status or priority change in the
// ticket modals refreshes every query under it, so the cards show the change
// without reloading the page. `fetchAll` loads every page by itself (to filter
// another list by them) instead of waiting for "Load more".
export function useRoadmapIssues(slug: string, selection: CycleSelection | null, fetchAll = false) {
  const query = useInfiniteQuery({
    queryKey: [
      "roadmap",
      slug,
      "issues",
      selection?.cycleKey ?? null,
      selection?.projectId ?? null,
      selection?.milestoneId ?? null,
      selection?.milestoneIds ?? null,
    ],
    queryFn: async ({ pageParam }) => {
      const params = buildIssuesParams(selection!, slug, pageParam);
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`,
        { headers: API_JSON_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch cycle issues");
      return res.json();
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: any) =>
      lastPage?.pageInfo?.hasNextPage ? (lastPage.pageInfo.endCursor ?? null) : null,
    enabled: !!selection,
  });

  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (fetchAll && hasNextPage && !isFetching && !isError) {
      fetchNextPage();
    }
  }, [fetchAll, hasNextPage, isFetching, isError, fetchNextPage]);

  const issues: Issue[] = useMemo(
    () => (query.data?.pages ?? []).flatMap((page: any) => (page?.nodes ?? []).map(toIssue)),
    [query.data],
  );

  return {
    issues,
    query,
    // Still loading what's needed: the first page, or all of them.
    loading: query.isLoading || (fetchAll && !!hasNextPage && !isError),
  };
}
