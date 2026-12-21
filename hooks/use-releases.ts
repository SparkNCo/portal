import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_HEADERS, API_JSON_HEADERS } from "@/lib/api-headers";
import { buildReleases, todayIso, unnumberedMilestones, type ReleaseMilestone, type UnnumberedMilestone } from "@/lib/releases";

// SPA-771: the client's approval of a release ready to deploy, stored on the
// customer (supabase/functions/roadmap/releaseApproval.ts).
export type ReleaseApproval = {
  // The customer has the "Approve Release" button at all
  // (customers.release_approval_required).
  required: boolean;
  // The approved release's number, null when none is approved.
  release: string | null;
  // YYYY-MM-DD
  deployDate: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
};

type ReleasesResponse = {
  releases: ReleaseMilestone[];
  others: UnnumberedMilestone[];
  approval: ReleaseApproval | null;
};

const releasesKey = (slug: string) => ["roadmap", slug, "releases"];

// The initiative's releases, soonest first. Under the "roadmap" key: a status
// change in the ticket modals refreshes their colors. And the milestones that
// aren't in any of them, for lack of a number, and the release approval.
// Also used by the header's "Approve Release" button on every page, so a
// minute's staleTime keeps page changes from refetching it each time (an
// invalidation still refetches right away).
export function useReleases(slug: string, enabled = true) {
  const query = useQuery<ReleasesResponse>({
    queryKey: releasesKey(slug),
    queryFn: async () => {
      const params = new URLSearchParams({ slug, releases: "1" });
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        headers: API_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch releases");
      const { releases, others, approval } = await res.json();
      return { releases: releases ?? [], others: others ?? [], approval: approval ?? null };
    },
    enabled: !!slug && enabled,
    staleTime: 60_000,
  });
  const releases = useMemo(() => buildReleases(query.data?.releases ?? [], todayIso()), [query.data]);
  const unnumbered = useMemo(
    () => unnumberedMilestones([...(query.data?.releases ?? []), ...(query.data?.others ?? [])]),
    [query.data],
  );
  return { releases, unnumbered, approval: query.data?.approval ?? null, query };
}

// Approves a release (with its deployment date) or removes the approval.
// The answer is the new approval, written straight into the releases query.
export function useReleaseApprovalMutation(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: { action: "approve"; email: string; release: string; deployDate: string } | { action: "remove"; email: string },
    ): Promise<ReleaseApproval> => {
      const params = new URLSearchParams({ slug, approval: "1" });
      const { action, ...body } = input;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        method: action === "approve" ? "POST" : "DELETE",
        headers: API_JSON_HEADERS,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error ?? "Couldn't save the approval");
      }
      return data as ReleaseApproval;
    },
    onSuccess: (approval) => {
      queryClient.setQueryData<ReleasesResponse>(releasesKey(slug), (old) => (old ? { ...old, approval } : old));
    },
  });
}

export type CompleteReleaseResult = {
  release: string;
  // Tickets moved from Approved to Done.
  moved: number;
  // Those the ticket system refused.
  failed: { id: string; error: string }[];
};

// SPA-776: developers and admins mark the approved release as deployed: its
// Approved tickets go to Done, so its card shows Released. Refreshes the
// whole roadmap (the cards and the ticket lists).
export function useCompleteReleaseMutation(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { email: string; release: string }): Promise<CompleteReleaseResult> => {
      const params = new URLSearchParams({ slug, complete: "1" });
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        method: "POST",
        headers: API_JSON_HEADERS,
        body: JSON.stringify(input),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error ?? "Couldn't mark the release as deployed");
      }
      return data as CompleteReleaseResult;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["roadmap", slug] }),
  });
}
