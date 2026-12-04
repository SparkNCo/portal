import { Card, CardContent } from "@/components/ui/card";
import { TimelineHeader } from "./TimelineHeader";

const noop = () => {};

function Bar({ className }: Readonly<{ className: string }>) {
  return <div className={`rounded bg-muted-foreground/20 ${className}`} />;
}

// Shown while the roadmap loads: its own header (title and cycle arrows,
// disabled) over placeholders shaped like the timeline (cycle columns, project
// rows, the two collapsed groups and the legend), so nothing jumps when it
// arrives.
export function RoadmapSkeleton({ headerClassName }: Readonly<{ headerClassName?: string }>) {
  return (
    <Card
      aria-busy="true"
      className="overflow-hidden bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl"
    >
      <TimelineHeader onPrev={noop} onNext={noop} canGoBack={false} canGoForward={false} className={headerClassName} />
      <CardContent className="px-2 sm:px-6" role="status">
        <span className="sr-only">Loading roadmap…</span>
        <div className="animate-pulse" aria-hidden="true">
          {/* Same columns as TimelineBucketsHeader. */}
          <div className="flex border-b pb-2 mb-4">
            <div className="hidden w-[25ch] shrink-0 sm:block" />
            <div className="grid flex-1 grid-cols-5 gap-px sm:gap-0.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex h-[82px] flex-col items-center gap-2 pt-1">
                  <Bar className="h-4 w-14" />
                  <Bar className="h-3 w-16 max-w-full" />
                  {i === 2 && <Bar className="h-5 w-16 max-w-full" />}
                </div>
              ))}
            </div>
          </div>
          {[0, 1, 2].map((row) => (
            <div key={row} className="mb-1 flex h-[48px] items-center">
              <div className="w-[25ch] shrink-0 pr-3">
                <Bar className="h-9 rounded-lg" />
              </div>
              <div className="hidden flex-1 grid-cols-5 gap-0.5 sm:grid">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex justify-center">
                    {i === 2 && <Bar className="h-5 w-3/5 rounded-md" />}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="mt-3 flex h-[42px] items-center">
            <Bar className="h-4 w-28" />
          </div>
          <div className="mt-1 flex h-[42px] items-center">
            <Bar className="h-4 w-32" />
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border pt-3">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="flex h-[26px] items-center gap-1.5">
                <Bar className="h-2.5 w-2.5 rounded-full" />
                <Bar className="h-3.5 w-16" />
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
