import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_HEADERS } from "@/lib/api-headers";
import { buildReleases, todayIso, unnumberedMilestones, type ReleaseMilestone, type UnnumberedMilestone } from "@/lib/releases";

// The initiative's releases, soonest first. Under the "roadmap" key: a status
// change in the ticket modals refreshes their colors. And the milestones that
// aren't in any of them, for lack of a number.
export function useReleases(slug: string) {
  const query = useQuery<{ releases: ReleaseMilestone[]; others: UnnumberedMilestone[] }>({
    queryKey: ["roadmap", slug, "releases"],
    queryFn: async () => {
      const params = new URLSearchParams({ slug, releases: "1" });
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        headers: API_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch releases");
      const { releases, others } = await res.json();
      return { releases: releases ?? [], others: others ?? [] };
    },
    enabled: !!slug,
  });
  const releases = useMemo(() => buildReleases(query.data?.releases ?? [], todayIso()), [query.data]);
  const unnumbered = useMemo(
    () => unnumberedMilestones([...(query.data?.releases ?? []), ...(query.data?.others ?? [])]),
    [query.data],
  );
  return { releases, unnumbered, query };
}
