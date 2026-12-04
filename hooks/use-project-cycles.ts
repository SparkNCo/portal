import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { API_HEADERS } from "@/lib/api-headers";

// Which of the cycles on screen each project has tickets in (the project
// rows' bars): { projectId: cycle ids }. Asked for apart from the roadmap
// itself, so if it fails the timeline just shows without those bars. Under
// the "roadmap" key: a status change in the ticket modals refreshes it.
export function useProjectCycles(slug: string, projectIds: string[], cycleIds: string[]): Record<string, string[]> {
  const projects = [...new Set(projectIds)].sort((a, b) => a.localeCompare(b));
  const { data } = useQuery<Record<string, string[]>>({
    queryKey: ["roadmap", slug, "project-cycles", projects, cycleIds],
    queryFn: async () => {
      const params = new URLSearchParams({ projectCycles: projects.join(","), cycles: cycleIds.join(",") });
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/roadmap?${params.toString()}`, {
        headers: API_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch project cycles");
      return res.json();
    },
    enabled: projects.length > 0 && cycleIds.length > 0,
    // Moving along the cycles keeps the bars of the ones still on screen.
    placeholderData: keepPreviousData,
  });
  return data ?? {};
}
