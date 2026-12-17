"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Film, Image as ImageIcon, Loader2, Upload, Link as LinkIcon, Plus, RefreshCw, Search, Video, X } from "lucide-react";
import { Header } from "@/components/headerDashboard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { DemoDescription } from "@/components/client/demo-description";
import { Checkbox } from "@/components/ui/checkbox";
import { PreviewLinksBanner } from "@/components/client/preview-links-banner";
import { IssueDetailModal } from "@/components/client/issue-detail-modal";
import { useParams } from "next/navigation";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { API_HEADERS, API_JSON_HEADERS } from "@/lib/api-headers";
import { deriveIssueKind, getIssueCode, safeDecodeURIComponent } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  type Demo,
  type DemoGroup,
  attachDemoToIssue,
  demoLabel,
  displayName,
  fetchProjectDemos,
  groupDemosByContent,
} from "@/lib/demo-video-utils";
import type { Issue } from "@/components/client/issues.types";
import { ALL_STATUS_OPTIONS } from "@/components/client/issues.types";

// Moves a ticket to another status, same call as the ticket modals' status
// badge (PATCH /issues), which also notifies the initiative of the change.
async function setIssueStatus(issue: Issue, stateName: string, slug: string, actorEmail: string) {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues`, {
    method: "PATCH",
    headers: API_JSON_HEADERS,
    body: JSON.stringify({
      issueId: issue.id,
      stateName,
      actorEmail,
      slug,
      issueCode: getIssueCode(issue.branchName),
      issueType: deriveIssueKind(issue.labels?.nodes),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(`Failed to move ${getIssueCode(issue.branchName)}`);
}

// The status dropdown's "leave them as they are" choice (the default).
const KEEP_STATUS = "__keep__";

async function createDemoFromUpload(issueId: string, email: string, file: File, title: string, description: string) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("issue_id", issueId);
  formData.append("email", email);
  formData.append("title", title);
  if (description) formData.append("description", description);

  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/demo-videos`,
    { method: "POST", headers: API_HEADERS, body: formData },
  );
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "Demo upload failed");
  }
  return (await res.json()) as Demo;
}

async function createDemoFromEmbed(issueId: string, email: string, embedUrl: string, title: string, description: string) {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/demo-videos`,
    {
      method: "POST",
      headers: API_JSON_HEADERS,
      body: JSON.stringify({ issue_id: issueId, email, embed_url: embedUrl, title, description: description || undefined }),
    },
  );
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "Failed to add video link");
  }
  return (await res.json()) as Demo;
}

// "48.2 MB" for the chosen file's chip.
function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function UploadDemoForm({
  slug,
  issues,
  onDone,
}: {
  readonly slug: string;
  readonly issues: Issue[];
  readonly onDone: () => void;
}) {
  const { profile } = useUser();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"upload" | "embed" | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [embedUrl, setEmbedUrl] = useState("");
  const [selectedIssueIds, setSelectedIssueIds] = useState<Set<string>>(new Set());
  const [issueFilter, setIssueFilter] = useState("");
  // Optionally move every selected ticket to another status once the demo is up.
  const [targetStatus, setTargetStatus] = useState<string>(KEEP_STATUS);

  const toggleIssue = (id: string) =>
    setSelectedIssueIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submitMutation = useMutation({
    mutationFn: async () => {
      const email = profile?.email;
      if (!email) throw new Error("Could not identify the current user");
      const ids = Array.from(selectedIssueIds);
      if (ids.length === 0) throw new Error("Select at least one feature or bug");

      // Upload/link once, on the first selected ticket, then attach that
      // same demo to every other selected ticket as a new version each —
      // no re-uploading the file per ticket.
      // Attached copies take the first one's title and description too.
      const trimmedTitle = title.trim();
      const trimmedDescription = description.trim();
      const first =
        mode === "upload"
          ? await createDemoFromUpload(ids[0]!, email, file!, trimmedTitle, trimmedDescription)
          : await createDemoFromEmbed(ids[0]!, email, embedUrl.trim(), trimmedTitle, trimmedDescription);

      for (const issueId of ids.slice(1)) {
        await attachDemoToIssue(issueId, email, first.id);
      }

      // After the demo is in, so a failed status change never loses the
      // upload: each ticket on its own, skipping the ones already there.
      let moved = 0;
      const failedCodes: string[] = [];
      if (targetStatus !== KEEP_STATUS) {
        const toMove = issues.filter((i) => selectedIssueIds.has(i.id) && i.state?.name !== targetStatus);
        const results = await Promise.allSettled(
          toMove.map((i) => setIssueStatus(i, targetStatus, slug, email)),
        );
        results.forEach((r, idx) => {
          if (r.status === "fulfilled") moved++;
          else failedCodes.push(getIssueCode(toMove[idx]!.branchName));
        });
      }

      return { first, count: ids.length, moved, failedCodes };
    },
    onSuccess: ({ count, moved, failedCodes }) => {
      queryClient.invalidateQueries({ queryKey: ["project-demos", slug] });
      toast.success(
        count > 1 ? `Demo uploaded and linked to ${count} tickets` : "Demo uploaded",
        moved > 0
          ? { description: `${moved} ticket${moved > 1 ? "s" : ""} moved to ${targetStatus}` }
          : undefined,
      );
      if (moved > 0) {
        // Every list these tickets show up in, as the ticket modals do.
        queryClient.invalidateQueries({
          predicate: (query) =>
            ["linear-issues", "linear-issues-developer", "roadmap"].includes(query.queryKey[0] as string),
        });
      }
      if (failedCodes.length > 0) {
        toast.error(`Couldn't move ${failedCodes.join(", ")} to ${targetStatus}`, {
          description: "The demo was uploaded. Change the status from the ticket.",
        });
      }
      onDone();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const filteredIssues = issues.filter((i) =>
    `${i.title} ${getIssueCode(i.branchName)}`
      .toLowerCase()
      .includes(issueFilter.toLowerCase()),
  );

  const selectedIssues = issues.filter((i) => selectedIssueIds.has(i.id));

  const canSubmit =
    !submitMutation.isPending &&
    !!mode &&
    !!title.trim() &&
    selectedIssueIds.size > 0 &&
    (mode === "upload" ? !!file : !!embedUrl.trim());

  return (
    <Card className="bg-surface border-surface-line text-foreground">
      <CardHeader>
        <CardTitle className="body font-semibold flex items-center gap-2">
          <Upload className="h-4 w-4 text-primary" />
          Upload Demo
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <label className="smalltext font-medium text-muted-foreground">Title</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Login flow walkthrough"
            className="bg-secondary/30 border-border smalltext"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="upload-demo-description" className="smalltext font-medium text-muted-foreground">
            Description <span className="font-normal">(optional)</span>
          </label>
          {/* Rich text (bold, italics, lists, links), saved as markdown. */}
          <RichTextEditor
            id="upload-demo-description"
            ariaLabel="Description"
            value={description}
            onChange={setDescription}
            placeholder="What this demo shows, what to look for…"
            allowImages={false}
            resizable
            minHeight="72px"
            className="bg-secondary/30 border-border"
            onDark
          />
        </div>

        <div className="flex gap-2">
          <Button
            size="sm"
            variant={mode === "upload" ? "default" : "outline"}
            className="gap-1.5 smalltext"
            onClick={() => setMode("upload")}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload file
          </Button>
          <Button
            size="sm"
            variant={mode === "embed" ? "default" : "outline"}
            className="gap-1.5 smalltext"
            onClick={() => setMode("embed")}
          >
            <LinkIcon className="h-3.5 w-3.5" />
            Video link
          </Button>
        </div>

        {mode === "upload" && (
          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,image/*"
              className="hidden"
              onChange={(e) => {
                // Cancelling the picker keeps the file already chosen.
                const picked = e.target.files?.[0];
                if (picked) setFile(picked);
                // Cleared so picking the same file again (after removing it)
                // still counts as a change.
                e.target.value = "";
              }}
            />
            {/* With a file picked it becomes "Replace file…": the new pick
                replaces it. The chip's ✕ removes it instead. */}
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 smalltext"
              onClick={() => fileInputRef.current?.click()}
              disabled={submitMutation.isPending}
            >
              {file ? <RefreshCw className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />}
              {file ? "Replace file…" : "Choose video or image…"}
            </Button>
            {file && (
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 smalltext">
                {file.type.startsWith("image/") ? (
                  <ImageIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                ) : (
                  <Film className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium text-foreground" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{formatFileSize(file.size)}</span>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  disabled={submitMutation.isPending}
                  aria-label={`Remove ${file.name}`}
                  title="Remove this file"
                  className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {mode === "embed" && (
          <Input
            value={embedUrl}
            onChange={(e) => setEmbedUrl(e.target.value)}
            placeholder="https://www.loom.com/share/..."
            className="bg-secondary/30 border-border smalltext"
          />
        )}

        {mode && (
          <div className="space-y-1.5">
            <label className="smalltext font-medium text-muted-foreground">
              Related features & bugs
            </label>
            <Input
              value={issueFilter}
              onChange={(e) => setIssueFilter(e.target.value)}
              placeholder="Search tickets…"
              className="h-8 bg-background border-border smalltext"
            />
            <div className="max-h-56 overflow-y-auto custom-scrollbar rounded-lg border border-border divide-y divide-border">
              {filteredIssues.length === 0 && (
                <p className="smalltext text-muted-foreground italic p-3">
                  No tickets match.
                </p>
              )}
              {filteredIssues.map((i) => (
                <label
                  key={i.id}
                  className="flex items-center gap-2 px-3 py-2 smalltext cursor-pointer hover:bg-muted"
                >
                  <Checkbox
                    checked={selectedIssueIds.has(i.id)}
                    onCheckedChange={() => toggleIssue(i.id)}
                  />
                  <span className="font-mono text-muted-foreground shrink-0">
                    {getIssueCode(i.branchName)}
                  </span>
                  <span className="truncate">{i.title}</span>
                </label>
              ))}
            </div>
            <p className="smalltext text-muted-foreground">
              {selectedIssueIds.size} selected
            </p>
            {selectedIssues.length > 0 && (
              // Same rows as the ticket list above (code, then title), with
              // a remove button instead of the checkbox.
              <div className="rounded-lg border border-border divide-y divide-border">
                {selectedIssues.map((i) => (
                  <div key={i.id} className="flex items-center gap-2 px-3 py-2 smalltext">
                    <span className="font-mono text-muted-foreground shrink-0">
                      {getIssueCode(i.branchName)}
                    </span>
                    <span className="flex-1 truncate" title={i.title}>
                      {i.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleIssue(i.id)}
                      aria-label={`Remove ${getIssueCode(i.branchName)}`}
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Optional: move the selected tickets on once the demo is up. */}
            <div className="space-y-1.5 pt-2">
              <label htmlFor="demo-ticket-status" className="smalltext font-medium text-muted-foreground">
                Ticket status after upload
              </label>
              <Select
                value={targetStatus}
                onValueChange={setTargetStatus}
                disabled={submitMutation.isPending}
              >
                <SelectTrigger
                  id="demo-ticket-status"
                  className="h-8 w-full sm:w-64 bg-secondary/30 border-border smalltext"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP_STATUS} className="smalltext">
                    Keep current status
                  </SelectItem>
                  {ALL_STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s} className="smalltext">
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        <div className="flex gap-2 justify-end">
          <Button
            size="sm"
            variant="ghost"
            className="smalltext"
            onClick={onDone}
            disabled={submitMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="gap-1.5 smalltext"
            disabled={!canSubmit}
            onClick={() => submitMutation.mutate()}
          >
            {submitMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Upload
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// One card per uploaded demo video (not per ticket) — several demo_videos
// rows sharing the same content (see groupDemosByContent) collapse into one
// card here, listing every ticket that content is attached to instead of
// showing up once per ticket.
// Placeholder for the Demos card while it loads: its heading (with Upload
// Demo in the top right, for those who can upload), the search just below it
// on the right, and a grid of demo cards (rounded icon and demo id, title,
// ticket chips) — the same shape that's about to appear.
function DemosSkeleton({ withUpload }: { withUpload: boolean }) {
  const bar = "rounded bg-muted-foreground/20";
  return (
    <Card role="status" aria-live="polite" className="bg-surface border-surface-line text-foreground">
      <span className="sr-only">Loading demos…</span>
      <CardHeader className="flex flex-col gap-2 space-y-0 animate-pulse">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className={`${bar} h-10 w-10 shrink-0 rounded-lg`} />
            <div className="min-w-0 space-y-2">
              <div className={`${bar} h-5 w-28`} />
              <div className={`${bar} h-4 w-48 sm:w-72`} />
            </div>
          </div>
          {withUpload && <div className={`${bar} h-10 w-36 shrink-0 rounded-md`} />}
        </div>
        <div className="flex justify-end">
          <div className={`${bar} h-7 w-full sm:w-80`} />
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="relative rounded-lg border border-border p-5 pl-6 space-y-4">
              <span className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-primary/40" aria-hidden="true" />
              <div className="flex items-start justify-between">
                <div className={`${bar} h-[50px] w-[50px] shrink-0 rounded-2xl`} />
                <div className={`${bar} h-4 w-16`} />
              </div>
              <div className="space-y-2">
                <div className={`${bar} h-4 w-4/5`} />
                <div className={`${bar} h-3 w-2/3`} />
              </div>
              <div className="flex gap-1.5">
                <div className={`${bar} h-5 w-16 rounded-full`} />
                <div className={`${bar} h-5 w-20 rounded-full`} />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function DemoCard({
  group,
  onOpen,
}: {
  readonly group: DemoGroup;
  readonly onOpen: () => void;
}) {
  const demo = group.representative;
  return (
    // Same dark card + left accent stripe language as IssueCard
    // (components/client/issue-cards.tsx) — bg-background/text-foreground
    // rather than the light bg-card surface, so this grid reads as the same
    // "issues" visual family instead of a one-off style.
    <div className="group relative rounded-lg border border-surface-line bg-surface-raised text-foreground transition-all duration-150 hover:-translate-y-px hover:bg-muted hover:shadow-md">
      <span
        className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-primary"
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full w-full flex-col gap-4 rounded-lg p-5 pl-6 text-left"
      >
        {/* Icon on the left, the demo number on the right. */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            {demo.source_type === "upload" ? (
              <Film className="h-6 w-6" aria-hidden="true" />
            ) : (
              <LinkIcon className="h-6 w-6" aria-hidden="true" />
            )}
          </div>
          <p className="smalltext text-muted-foreground font-mono">{demoLabel(demo)}</p>
        </div>

        <div className="min-w-0 space-y-1">
          <p className="body font-semibold text-foreground truncate" title={demo.title}>
            {demo.title}
          </p>
          {demo.description && <DemoDescription markdown={demo.description} clamp className="smalltext" />}
        </div>

        {group.issues.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {group.issues.map((i) => (
              <Badge
                key={i.id}
                variant="outline"
                className="smalltext font-mono border-primary/40 bg-transparent text-primary"
              >
                {i.code || i.title}
              </Badge>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3">
          <p className="smalltext text-muted-foreground truncate">
            Uploaded by: <span className="text-foreground">{displayName(demo.uploader)}</span>
          </p>
          {demo.created_at && (
            <p className="smalltext text-muted-foreground/70 shrink-0">
              {new Date(demo.created_at).toLocaleDateString()}
            </p>
          )}
        </div>
      </button>
    </div>
  );
}

// Every role sees an initiative's demos and can comment on them (from the
// ticket's Demo tab); only developers and admins add or change them. The
// demo-videos function enforces the same rule.
// The demos: placeholders while they load, the error, an empty state (with
// Upload Demo when allowed), or the panel with its search and cards.
function DemosList({
  isLoading,
  isError,
  total,
  visibleGroups,
  demoFilter,
  onDemoFilterChange,
  uploadButton,
  onOpen,
}: Readonly<{
  isLoading: boolean;
  isError: boolean;
  total: number;
  visibleGroups: DemoGroup[];
  demoFilter: string;
  onDemoFilterChange: (value: string) => void;
  uploadButton: ReactNode;
  onOpen: (group: DemoGroup) => void;
}>) {
  if (isLoading) {
    return <DemosSkeleton withUpload={Boolean(uploadButton)} />;
  }
  if (isError) {
    return <p className="smalltext text-destructive">Failed to load demos.</p>;
  }
  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/40 p-10 text-center">
        <Video className="h-8 w-8 text-muted-foreground/40" />
        <p className="smalltext text-muted-foreground">
          No demos uploaded yet for this project.
        </p>
        {uploadButton && <div className="pt-1">{uploadButton}</div>}
      </div>
    );
  }
  return (
    <Card className="bg-surface border-surface-line text-foreground">
      <CardHeader className="flex flex-col gap-2 space-y-0">
        {/* Same header as the Test Environments panel above, with Upload Demo
            in its top right (SPA-755). */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
              aria-hidden="true"
            >
              <Video className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              {/* An h2 like Test Environments' title, and its line height and
                  letter spacing — not CardTitle's tighter defaults. */}
              <CardTitle level={2} className="body font-semibold leading-relaxed tracking-normal flex items-center gap-2">
                Demos
                <span className="smalltext font-normal text-muted-foreground tabular-nums">
                  {total}
                </span>
              </CardTitle>
              <p className="smalltext text-muted-foreground">Demo videos for this initiative&apos;s features and bugs</p>
            </div>
          </div>
          {uploadButton}
        </div>
        {/* The search, just below Upload Demo: on the right, the whole width
            on phones. */}
        <div className="flex justify-end">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-2.5 top-1/2 z-10 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              type="text"
              aria-label="Search demos by title, demo id, or ticket code"
              placeholder="Search by title, demo id, or ticket code..."
              value={demoFilter}
              onChange={(e) => onDemoFilterChange(e.target.value)}
              // Same as the ticket lists' search (PriorityTasks):
              // darker than the panel in dark mode, white in light mode,
              // edged in the cards' color.
              className="h-7 pl-8 bg-secondary text-secondary-foreground dark:bg-background dark:text-foreground border-surface-raised smalltext shadow-none"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {visibleGroups.length === 0 ? (
          <p className="smalltext text-muted-foreground italic px-1">
            No demos match "{demoFilter}".
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleGroups.map((group) => (
              <DemoCard key={group.key} group={group} onOpen={() => onOpen(group)} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function canManageDemos(role: string | undefined): boolean {
  return role === "developer" || role === "admin";
}

export default function DemosPage() {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : null;
  const slug = customerSlug ?? urlSlug;
  const canUpload = canManageDemos(profile?.role);
  const [showUpload, setShowUpload] = useState(false);
  const [viewingIssue, setViewingIssue] = useState<Issue | null>(null);
  const [demoFilter, setDemoFilter] = useState("");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["project-demos", slug],
    queryFn: () => fetchProjectDemos(slug!),
    enabled: !!slug,
  });

  const issueById = useMemo(
    () => new Map((data?.issues ?? []).map((i) => [i.id, i])),
    [data],
  );

  // Collapses every demo_videos row down to one entry per distinct piece of
  // content (see groupDemosByContent) — this is what turns "one row per
  // ticket it's attached to" into "one card per actual demo".
  const demoGroups: DemoGroup[] = useMemo(() => {
    if (!data) return [];
    const issueInfoById = new Map(
      data.issues.map((i) => [i.id, { title: i.title, code: getIssueCode(i.branchName) }]),
    );
    return groupDemosByContent(data.demos, issueInfoById);
  }, [data]);

  const visibleGroups = useMemo(() => {
    const query = demoFilter.trim().toLowerCase();
    if (!query) return demoGroups;
    return demoGroups.filter((g) => {
      const demo = g.representative;
      // Defensive fallback: `title` is only guaranteed once both the
      // add_demo_title_and_number migration has run *and* `demo-videos` has
      // been redeployed — before that, older rows genuinely come back with
      // no title at all rather than an empty string.
      return (
        (demo.title ?? "").toLowerCase().includes(query) ||
        demoLabel(demo).toLowerCase().includes(query) ||
        g.issues.some((i) => i.code.toLowerCase().includes(query))
      );
    });
  }, [demoGroups, demoFilter]);

  function openDemo(group: DemoGroup) {
    const firstIssue = issueById.get(group.issues[0]?.id ?? "");
    if (firstIssue) setViewingIssue(firstIssue);
  }

  // Reachable both from the panel's own header toolbar and from the empty
  // state (there's no panel at all to hold it in until the first demo
  // exists), same as before.
  const uploadButton = canUpload && !showUpload && (
    <Button className="gap-1.5 shrink-0" onClick={() => setShowUpload(true)}>
      <Plus className="h-4 w-4" />
      Upload Demo
    </Button>
  );

  return (
    <div className="min-h-screen">
      <Header
        title="Demos"
        subtitle="Demo videos for this initiative's features and bugs"
        subtitleClassName="smalltext"
      />

      <div className="p-4 md:p-6 space-y-6">
        {!slug ? (
          <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/40 p-10 text-center">
            <p className="smalltext font-medium text-foreground">
              No initiative selected
            </p>
            <p className="smalltext text-muted-foreground">
              Pick an initiative to see its demos.
            </p>
          </div>
        ) : (
          <>
            <PreviewLinksBanner slug={slug} />

            {canUpload && showUpload && (
              <UploadDemoForm
                slug={slug}
                issues={data?.issues ?? []}
                onDone={() => setShowUpload(false)}
              />
            )}

            <DemosList
              isLoading={isLoading}
              isError={isError}
              total={demoGroups.length}
              visibleGroups={visibleGroups}
              demoFilter={demoFilter}
              onDemoFilterChange={setDemoFilter}
              uploadButton={uploadButton}
              onOpen={openDemo}
            />
          </>
        )}
      </div>

      {viewingIssue && (
        <IssueDetailModal
          issue={viewingIssue}
          slug={slug ?? (viewingIssue as any)._project}
          onClose={() => setViewingIssue(null)}
          initialTab="demo"
        />
      )}

    </div>
  );
}
