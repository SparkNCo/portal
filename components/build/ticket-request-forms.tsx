"use client";

import { useId, useRef, useState } from "react";
import { Bug, ClipboardList, Lightbulb, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { FeatureRequestPanel } from "@/components/build/feature-request-panel";
import { BugReportPanel } from "@/components/bugs/bug-report-panel";
import { cn } from "@/lib/utils";

type FormKind = "feature" | "bug";

const FORMS: { kind: FormKind; label: string; Icon: LucideIcon; iconClassName: string }[] = [
  { kind: "feature", label: "Request a Feature", Icon: Lightbulb, iconClassName: "text-primary" },
  { kind: "bug", label: "Report a Bug", Icon: Bug, iconClassName: "text-red-400" },
];

// Build's forms, one at a time: Request a Feature or Report a Bug, picked with
// the tabs on top. Both stay mounted (the other one hidden), so what's written
// in each, files included, is still there when coming back to it.
// Tabs follow the ARIA pattern: one tab stop, arrows / Home / End to switch.
export function TicketRequestForms({ slug }: Readonly<{ slug: string }>) {
  const [active, setActive] = useState<FormKind>("feature");
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const tabRefs = useRef<Partial<Record<FormKind, HTMLButtonElement | null>>>({});
  const id = useId();
  const tabId = (kind: FormKind) => `${id}-tab-${kind}`;
  const panelId = (kind: FormKind) => `${id}-panel-${kind}`;

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = FORMS.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = FORMS[targets[e.key] ?? -1];
    if (!next) {
      return;
    }
    e.preventDefault();
    setActive(next.kind);
    tabRefs.current[next.kind]?.focus();
  };

  return (
    <Card className="min-w-0 bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
      <CardHeader className="flex flex-col gap-3 space-y-0 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div
          role="tablist"
          aria-label="What do you want to send?"
          className="grid w-full grid-cols-2 gap-1 rounded-lg border border-surface-line bg-background p-1 sm:w-auto"
        >
          {FORMS.map(({ kind, label, Icon, iconClassName }, index) => {
            const selected = active === kind;
            return (
              <button
                key={kind}
                ref={(el) => {
                  tabRefs.current[kind] = el;
                }}
                type="button"
                role="tab"
                id={tabId(kind)}
                aria-selected={selected}
                aria-controls={panelId(kind)}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActive(kind)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={cn(
                  "flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-md border px-2 py-1.5 smalltext font-semibold leading-tight transition-colors sm:min-h-9 sm:px-4",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  selected
                    ? "border-surface-line bg-surface-raised text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", selected && iconClassName)} aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
        {/* With either form: it creates features and bugs alike. */}
        <Button type="button" variant="outline" size="sm" onClick={() => setBulkImportOpen(true)}>
          <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
          Bulk Import
        </Button>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        <div role="tabpanel" id={panelId("feature")} aria-labelledby={tabId("feature")} hidden={active !== "feature"}>
          <FeatureRequestPanel
            slug={slug}
            bulkImportOpen={bulkImportOpen}
            onBulkImportOpenChange={setBulkImportOpen}
          />
        </div>
        <div role="tabpanel" id={panelId("bug")} aria-labelledby={tabId("bug")} hidden={active !== "bug"}>
          <BugReportPanel slug={slug} />
        </div>
      </CardContent>
    </Card>
  );
}
