import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_HEADERS } from "@/lib/api-headers";
import { buildReleases, todayIso, type ReleaseMilestone } from "@/lib/releases";

// The initiative's releases, soonest first. Under the "roadmap" key: a status
// change in the ticket modals refreshes their colors.
export function useReleases(slug: string) {
  const query = useQuery<ReleaseMilestone[]>({
    queryKey: ["roadmap", slug, "releases"],
    queryFn: async () => {
      const params = new URLSearchParams({ slug, releases: "1" });
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        headers: API_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch releases");
      return (await res.json()).releases ?? [];
    },
    enabled: !!slug,
  });
  const releases = useMemo(() => buildReleases(query.data ?? [], todayIso()), [query.data]);
  return { releases, query };
}
