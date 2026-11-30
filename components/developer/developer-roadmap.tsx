"use client";

import { ChevronDown, ChevronUp, Loader2, Map } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { RoadmapTimeline } from "@/components/roadmap/roadmap-timeline";
import type { CycleSelection } from "@/components/roadmap/ProjectRow";
import { useRoadmapData } from "@/hooks/use-roadmap-data";
import { usePanelExpanded } from "@/hooks/use-user-layout";

type Props = {
  readonly slug: string;
  readonly selection: CycleSelection | null;
  readonly onSelectionChange: (selection: CycleSelection | null, label: string) => void;
};

// The roadmap on the Developer page (developers have no Monitor): what's
// clicked on it (a project, a release, a cycle of either) filters the tickets
// below. Minimized until opened, and only then fetched; open or closed is
// kept per user (portal.user_layout).
export function DeveloperRoadmap(props: Props) {
  const { expanded: open, toggle } = usePanelExpanded("developer", "roadmap");

  if (!open) {
    return (
      <Card className="bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
        <CardHeader className="py-4">
          <CardTitle level={2} className="body font-semibold">
            <button type="button" onClick={toggle} aria-expanded={false} className="flex w-full items-center gap-2 text-left">
              <Map className="h-4 w-4 text-primary" aria-hidden="true" />
              Projects Timeline
              <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">Show</span>
            </button>
          </CardTitle>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="relative">
      {/* In the timeline card's corner, right of its cycle arrows. */}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={true}
        aria-label="Minimize roadmap"
        title="Minimize"
        className="absolute top-[37px] right-6 z-10 rounded-md p-1.5 text-muted-foreground hover:text-foreground transition-colors"
      >
        <ChevronUp className="h-4 w-4" />
      </button>
      <OpenRoadmap {...props} />
    </div>
  );
}

function OpenRoadmap({ slug, selection, onSelectionChange }: Props) {
  const { isLoading, error, milestones, projectNames, onLoadMoreProjects, ...roadmap } = useRoadmapData(slug);

  if (isLoading) {
    return (
      <Card className="flex min-h-24 items-center justify-center bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl px-6">
        <p className="flex items-center smalltext text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />
          Loading roadmap…
        </p>
      </Card>
    );
  }
  if (error) {
    return (
      <Card className="flex min-h-24 items-center justify-center bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl px-6">
        <p className="smalltext text-destructive">Failed to load roadmap</p>
      </Card>
    );
  }

  return (
    <RoadmapTimeline
      {...roadmap}
      projectMilestones={milestones}
      allProjectNames={projectNames}
      onLoadMoreProjects={onLoadMoreProjects}
      slug={slug}
      headerClassName="pr-16"
      selection={selection}
      onSelectionChange={onSelectionChange}
    />
  );
}
