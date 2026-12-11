"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, ExternalLink, Plus, X, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUser } from "context/UserContext";
import { supabase } from "@/lib/supabase-client";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { fetchPreviewLinks, type PreviewLink } from "@/lib/demo-video-utils";

// Mirrors the backend's own validation (supabase/functions/users/updateCustomer.ts
// resolvePreviewLinks) so a bad entry never reaches Save in the first place —
// null means "fine to submit" (a fully blank row is silently dropped, not an error).
function getLinkError(link: PreviewLink): string | null {
  const text = link.text.trim();
  const url = link.url.trim();
  if (!text && !url) return null;
  if (!text || !url) return "Needs both a description and a URL";
  try {
    if (!["http:", "https:"].includes(new URL(url).protocol)) {
      return "URL must start with http:// or https://";
    }
  } catch {
    return "Not a valid URL";
  }
  return null;
}

// The Demos page's "Test Environments" panel, for every role: direct links
// to the customer's test environments, one click away from the demos.
// Admins/developers can also edit them here (Settings → Edit Customer →
// "Preview Links" still works too); customers/stakeholders only ever see the
// read-only list, and nothing at all when there are none.
// Placeholder while the links load: the panel's header (icon, title,
// subtitle) and a few link plates, the same shape that's about to appear.
function TestEnvironmentsSkeleton() {
  const bar = "rounded bg-muted-foreground/20";
  return (
    <Card role="status" aria-live="polite" className="bg-surface border-surface-line text-foreground">
      <span className="sr-only">Loading test environments…</span>
      <CardHeader className="animate-pulse">
        <div className="flex items-center gap-3">
          <div className={`${bar} h-10 w-10 shrink-0 rounded-lg`} />
          <div className="space-y-2">
            <div className={`${bar} h-5 w-40`} />
            <div className={`${bar} h-4 w-72 max-w-full`} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="animate-pulse">
        <div className="flex flex-wrap gap-2">
          {["w-40", "w-52", "w-44"].map((width) => (
            <div key={width} className={`${bar} h-9 ${width} rounded-md`} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// The editor's inputs: darker than the panel, so they stand out.
// Label and URL inputs: white in light mode (as every input), the page's dark
// background in dark mode, as before.
const INPUT_CLASS =
  "smalltext bg-secondary text-secondary-foreground dark:bg-background dark:text-foreground border-border placeholder:text-muted-foreground";

export function PreviewLinksBanner({ slug }: { readonly slug?: string }) {
  const { profile } = useUser();
  const queryClient = useQueryClient();
  const canManage = profile?.role === "admin" || profile?.role === "developer";

  const { data, isLoading } = useQuery({
    queryKey: ["preview-links", slug],
    queryFn: () => fetchPreviewLinks(slug!),
    enabled: !!slug,
  });

  const links = data?.links ?? [];
  const customerId = data?.customerId ?? null;

  const [isEditing, setIsEditing] = useState(false);
  const [draftLinks, setDraftLinks] = useState<PreviewLink[]>([]);

  function startEditing() {
    setDraftLinks(links.length > 0 ? links : [{ text: "", url: "" }]);
    setIsEditing(true);
  }

  function addLink() {
    setDraftLinks((prev) => [...prev, { text: "", url: "" }]);
  }

  function updateLink(index: number, field: keyof PreviewLink, value: string) {
    setDraftLinks((prev) =>
      prev.map((link, i) => (i === index ? { ...link, [field]: value } : link)),
    );
  }

  function removeLink(index: number) {
    setDraftLinks((prev) => prev.filter((_, i) => i !== index));
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!customerId) throw new Error("Could not resolve this customer");

      // Same session-token requirement as EditClientModal's save — the
      // backend resolves "is this caller actually admin/developer?" from
      // the token itself, never from a client-supplied role.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const authHeaders = {
        ...API_JSON_HEADERS,
        Authorization: `Bearer ${session?.access_token ?? ""}`,
      };

      const cleanedLinks = draftLinks.filter((l) => l.text.trim() || l.url.trim());

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customer`,
        {
          method: "PATCH",
          headers: authHeaders,
          body: JSON.stringify({ customer_id: customerId, preview_links: cleanedLinks }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to save test environments");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preview-links", slug] });
      setIsEditing(false);
      toast.success("Test environments updated");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return <TestEnvironmentsSkeleton />;
  }
  if (!canManage && links.length === 0) {
    return null;
  }

  return (
    <Card className="bg-surface border-surface-line text-foreground">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
            aria-hidden="true"
          >
            <ExternalLink className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="body font-semibold">Test Environments</h2>
            <p className="smalltext text-muted-foreground">Jump into the latest build and explore what&apos;s ready.</p>
          </div>
        </div>
        {canManage && !isEditing && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="shrink-0 smalltext text-muted-foreground hover:text-foreground"
            onClick={startEditing}
          >
            {links.length === 0 ? "Add test environment" : "Edit test environments"}
          </Button>
        )}
      </CardHeader>
      <CardContent>{isEditing ? renderEditor() : renderLinks()}</CardContent>
    </Card>
  );

  function renderLinks() {
    if (links.length === 0) {
      return <p className="smalltext text-muted-foreground italic">No test environments yet.</p>;
    }
    return (
      // As wide as their text, side by side, wrapping to more lines.
      <ul className="flex flex-wrap gap-2" aria-label="Test environments">
        {links.map((link, i) => (
          <li key={`${link.url}-${i}`} className="min-w-0 max-w-full">
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              title={link.url}
              className="group flex min-w-0 items-center gap-2 rounded-md border border-surface-line bg-surface-raised px-3 py-1.5 smalltext font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary focus-visible:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="truncate">{link.text}</span>
              <ArrowRight
                className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </a>
          </li>
        ))}
      </ul>
    );
  }

  function renderEditor() {
    const linkErrors = draftLinks.map(getLinkError);
    const hasInvalidLinks = linkErrors.some(Boolean);

    return (
      <div className="space-y-3">
        {/* One row per environment: its label and URL, and X to remove it. */}
        <ul className="space-y-2" aria-label="Test environments">
          {draftLinks.map((link, i) => {
            const error = linkErrors[i];
            const errorId = `test-environment-${i}-error`;
            return (
              <li key={i} className="space-y-1">
                <div className="flex items-end gap-2">
                  <div className="grid flex-1 gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label htmlFor={`test-environment-${i}-label`} className="smalltext font-medium text-muted-foreground">
                        Label
                      </label>
                      <Input
                        id={`test-environment-${i}-label`}
                        value={link.text}
                        onChange={(e) => updateLink(i, "text", e.target.value)}
                        aria-invalid={!!error}
                        aria-describedby={error ? errorId : undefined}
                        className={INPUT_CLASS}
                        placeholder="e.g. Cycle 19 Environment"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`test-environment-${i}-url`} className="smalltext font-medium text-muted-foreground">
                        URL
                      </label>
                      <Input
                        id={`test-environment-${i}-url`}
                        value={link.url}
                        onChange={(e) => updateLink(i, "url", e.target.value)}
                        aria-invalid={!!error}
                        aria-describedby={error ? errorId : undefined}
                        className={INPUT_CLASS}
                        placeholder="https://..."
                      />
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => removeLink(i)}
                    aria-label={`Remove test environment ${i + 1}`}
                    title="Remove"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
                {error && (
                  <p id={errorId} className="smalltext text-destructive">
                    {error}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5 smalltext"
            disabled={hasInvalidLinks}
            title={hasInvalidLinks ? "Fix the highlighted entry before adding another" : undefined}
            onClick={addLink}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add test environment
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="smalltext"
            disabled={saveMutation.isPending}
            onClick={() => setIsEditing(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="gap-1.5 smalltext"
            disabled={saveMutation.isPending || hasInvalidLinks}
            title={hasInvalidLinks ? "Fix the highlighted entry before saving" : undefined}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : "Save"}
          </Button>
        </div>
      </div>
    );
  }
}
