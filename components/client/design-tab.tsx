"use client";

import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import mermaid from "mermaid";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/components/ui/button";
import { Upload, Loader2, Plus, Link as LinkIcon } from "lucide-react";
import { useParams } from "next/navigation";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { API_HEADERS } from "@/lib/api-headers";
import { getIssueCode, deriveIssueKind } from "@/lib/utils";
import type { Issue } from "./issues.types";
import type { DesignResource } from "./design-resources.types";
import { DesignResourcePreview } from "./design-resource-preview";
import { validateDesignResourceUrl, extractFigmaFileName, getV0DisplayTitle } from "@/lib/design-resource-utils";
import { safeDecodeURIComponent } from "@/lib/utils";

mermaid.initialize({
  startOnLoad: false,
  theme: "dark",
  securityLevel: "strict",
});

type Service = {
  id: string;
  project_slug: string;
  name: string;
};

type Diagram = {
  id: string;
  service_id: string;
  issue_id: string;
  version: number;
  // Despite the name, holds the uploaded file's text — Mermaid or Markdown.
  mermaid_source: string | null;
  // Its extension says which (see supabase/functions/diagrams/diagramFormat.ts).
  storage_path: string;
  created_at: string;
};

const NEW_SERVICE = "__new__";

// What the Diagrams upload buttons take.
const DIAGRAM_FILE_TYPES = ".mmd,.mermaid,.md,.markdown,text/plain,text/markdown";

function isMarkdownDiagram(diagram: Diagram): boolean {
  return /\.md$/i.test(diagram.storage_path ?? "");
}

// A Markdown diagram file. ```mermaid code blocks in it are drawn as
// diagrams, like on GitHub.
function MarkdownDiagram({ source }: { readonly source: string }) {
  return (
    <div
      data-testid="markdown-diagram"
      className="p-4 smalltext prose prose-sm prose-invert max-w-none leading-relaxed
      [&_h1]:text-base [&_h1]:font-bold [&_h1]:mt-5 [&_h1]:mb-2 [&_h1:first-child]:mt-0
      [&_h2]:smalltext [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2:first-child]:mt-0
      [&_h3]:smalltext [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5
      [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:mb-2 [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:mb-2
      [&_a]:underline [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted/60 [&_pre]:p-3"
    >
      <ReactMarkdown
        remarkPlugins={[remarkBreaks]}
        components={{
          code: ({ className, children }) =>
            /language-mermaid/.test(className ?? "") ? (
              <MermaidDiagram source={String(children).trim()} />
            ) : (
              <code className={className}>{children}</code>
            ),
          // A mermaid block shouldn't sit inside the code-block styling.
          pre: ({ children, node }) => {
            const first = node?.children?.[0];
            const lang = first && "properties" in first ? String(first.properties?.className ?? "") : "";
            return lang.includes("language-mermaid") ? <>{children}</> : <pre>{children}</pre>;
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}

export function MermaidDiagram({ source }: { source: string }) {
  const renderId = useId().replace(/:/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSvg(null);
    setError(null);
    mermaid
      .render(`mermaid-${renderId}`, source)
      .then((result) => {
        if (!cancelled) setSvg(result.svg);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to render diagram",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, renderId]);

  if (error) {
    return (
      <p className="text-sm text-destructive p-4">
        Failed to render diagram: {error}
      </p>
    );
  }
  if (!svg) {
    return (
      <p className="text-sm text-muted-foreground p-4">
        Rendering diagram…
      </p>
    );
  }
  return (
    <div
      className="p-4 overflow-auto [&_svg]:mx-auto"
      // biome-ignore lint: mermaid.render output is trusted, rendered with securityLevel "strict"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function DesignTab({
  issue,
  slug,
}: {
  issue: Issue;
  // The already-resolved customer slug from IssueDetailModal (which itself
  // falls back to the issue's own `_project` tag — see DemoTab/TestTab,
  // which already use it). Takes priority over this component's own
  // route/profile-based guesses below, which have no assignment fallback
  // and leave `projectSlug` empty for a developer/admin viewing an issue
  // outside a customer-scoped route (e.g. "Could not identify the current
  // project" when uploading a diagram).
  slug?: string;
}) {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;
  const projectSlug = slug ?? customerSlug ?? urlSlug ?? profile?.linear_slug ?? "";
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const updateFileInputRef = useRef<HTMLInputElement>(null);

  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [newServiceName, setNewServiceName] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  
  // New state for design resources (Figma/v0)
  const [showAddLink, setShowAddLink] = useState(false);
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [newLinkTitle, setNewLinkTitle] = useState("");
  const [linkValidationError, setLinkValidationError] = useState<string | null>(null);

  const isCreatingNew = selectedServiceId === NEW_SERVICE;
  const activeServiceId = isCreatingNew ? "" : selectedServiceId;

  const servicesQuery = useQuery({
    queryKey: ["diagram-services", projectSlug],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/diagrams?type=services&project_slug=${encodeURIComponent(projectSlug)}`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to load services");
      return (await res.json()) as Service[];
    },
    enabled: !!projectSlug,
  });

  // Diagrams already uploaded from this issue (any service) — used only to
  // default the "Service" dropdown to the last one this issue uploaded to.
  const issueDiagramsQuery = useQuery({
    queryKey: ["diagram-issue", issue.id],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/diagrams?issue_id=${issue.id}`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to load issue diagrams");
      return (await res.json()) as Diagram[];
    },
  });

  // Query design resources (Figma/v0 links)
  const designResourcesQuery = useQuery({
    queryKey: ["design-resources", issue.id],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/design-resources?issue_id=${issue.id}`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to load design resources");
      return (await res.json()) as DesignResource[];
    },
  });

  useEffect(() => {
    const lastServiceId = issueDiagramsQuery.data?.[0]?.service_id;
    if (!selectedServiceId && lastServiceId) {
      setSelectedServiceId(lastServiceId);
    }
  }, [selectedServiceId, issueDiagramsQuery.data]);

  const versionsQuery = useQuery({
    queryKey: ["diagram-versions", activeServiceId],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/diagrams?service_id=${activeServiceId}`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to load versions");
      return (await res.json()) as Diagram[];
    },
    enabled: !!activeServiceId,
  });

  useEffect(() => {
    setSelectedVersion(versionsQuery.data?.[0]?.version ?? null);
  }, [versionsQuery.data]);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!projectSlug)
        throw new Error("Could not identify the current project");
      if (!profile?.email)
        throw new Error("Could not identify the current user");
      if (isCreatingNew && !newServiceName.trim()) {
        throw new Error("Enter a name for the new service");
      }
      if (!isCreatingNew && !selectedServiceId) {
        throw new Error("Select a service before uploading the diagram");
      }

      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_slug", projectSlug);
      formData.append("issue_id", issue.id);
      formData.append("email", profile.email);
      if (isCreatingNew) {
        formData.append("service_name", newServiceName.trim());
      } else {
        formData.append("service_id", selectedServiceId);
      }

      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/diagrams`, {
        method: "POST",
        headers: API_HEADERS,
        body: formData,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Diagram upload failed");
      }

      return (await res.json()) as { service: Service; diagram: Diagram };
    },
    onSuccess: ({ service, diagram }) => {
      queryClient.invalidateQueries({
        queryKey: ["diagram-services", projectSlug],
      });
      queryClient.invalidateQueries({
        queryKey: ["diagram-versions", service.id],
      });
      setSelectedServiceId(service.id);
      setNewServiceName("");
      setSelectedVersion(diagram.version);
      toast.success(`Diagram uploaded (v${diagram.version})`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateDiagramMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!profile?.email)
        throw new Error("Could not identify the current user");
      if (!currentDiagram)
        throw new Error("Select a version before updating it");

      const formData = new FormData();
      formData.append("file", file);
      formData.append("diagram_id", currentDiagram.id);
      formData.append("email", profile.email);

      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/diagrams`, {
        method: "PUT",
        headers: API_HEADERS,
        body: formData,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Diagram update failed");
      }

      return (await res.json()) as Diagram;
    },
    onSuccess: (diagram) => {
      queryClient.invalidateQueries({
        queryKey: ["diagram-versions", activeServiceId],
      });
      toast.success(`Version v${diagram.version} updated`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const addDesignResourceMutation = useMutation({
    mutationFn: async ({ url, title }: { url: string; title?: string }) => {
      if (!projectSlug) throw new Error("Could not identify the current project");
      if (!profile?.email) throw new Error("Could not identify the current user");

      const validation = validateDesignResourceUrl(url);
      if (!validation.valid) {
        throw new Error(validation.error || "Invalid URL");
      }

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/design-resources`,
        {
          method: "POST",
          headers: { ...API_HEADERS, "Content-Type": "application/json" },
          body: JSON.stringify({
            issue_id: issue.id,
            project_slug: projectSlug,
            resource_type: validation.type,
            url,
            title: title || null,
            email: profile.email,
            issue_code: getIssueCode(issue.branchName),
            issue_type: deriveIssueKind(issue.labels?.nodes),
          }),
        }
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to add design resource");
      }

      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["design-resources", issue.id] });
      setShowAddLink(false);
      setNewLinkUrl("");
      setNewLinkTitle("");
      setLinkValidationError(null);
      toast.success("Design resource added successfully");
    },
    onError: (err: Error) => {
      toast.error(err.message);
      setLinkValidationError(err.message);
    },
  });

  const deleteDesignResourceMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/design-resources`,
        {
          method: "DELETE",
          headers: { ...API_HEADERS, "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        }
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Failed to delete design resource");
      }

      return await res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["design-resources", issue.id] });
      toast.success("Design resource removed");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) uploadMutation.mutate(file);
  };

  const handleUpdateFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) updateDiagramMutation.mutate(file);
  };

  const handleAddLink = () => {
    if (!newLinkUrl.trim()) {
      setLinkValidationError("URL is required");
      return;
    }

    const validation = validateDesignResourceUrl(newLinkUrl);
    if (!validation.valid) {
      setLinkValidationError(validation.error || "Invalid URL");
      return;
    }

    // Auto-generate title if not provided
    let title = newLinkTitle.trim();
    if (!title) {
      if (validation.type === "figma") {
        title = extractFigmaFileName(newLinkUrl) || "Figma Design";
      } else if (validation.type === "v0") {
        title = getV0DisplayTitle(newLinkUrl);
      }
    }

    addDesignResourceMutation.mutate({ url: newLinkUrl, title });
  };

  const handleLinkUrlChange = (value: string) => {
    setNewLinkUrl(value);
    setLinkValidationError(null);
  };

  const canUpload = isCreatingNew
    ? !!newServiceName.trim()
    : !!selectedServiceId;
  const latestVersion = versionsQuery.data?.[0]?.version;
  const currentDiagram = versionsQuery.data?.find(
    (d) => d.version === selectedVersion,
  );

  const designResources = designResourcesQuery.data || [];
  const hasAnyDesignContent = designResources.length > 0 || !!currentDiagram;

  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-6 min-h-[320px]">
      {/* Design Resources (Figma/v0) Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Design Resources</h3>
            <p className="text-xs text-muted-foreground">
              Add Figma, v0 or other web page links to this issue
            </p>
          </div>
          {!showAddLink && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowAddLink(true)}
              className="gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Link
            </Button>
          )}
        </div>

        {/* Add Link Form */}
        {showAddLink && (
          <div className="p-4 border border-border rounded-lg bg-muted/30 space-y-3">
            <div className="space-y-2">
              <label htmlFor="design-link-url" className="text-xs font-medium text-muted-foreground">
                URL (Figma, v0 or any web page)
              </label>
              <Input
                id="design-link-url"
                value={newLinkUrl}
                onChange={(e) => handleLinkUrlChange(e.target.value)}
                placeholder="https://www.figma.com/file/..., https://v0.app/... or any https:// link"
                className="bg-background"
              />
              {linkValidationError && (
                <p className="text-xs text-destructive">{linkValidationError}</p>
              )}
            </div>
            <div className="space-y-2">
              <label htmlFor="design-link-title" className="text-xs font-medium text-muted-foreground">
                Title (optional)
              </label>
              <Input
                id="design-link-title"
                value={newLinkTitle}
                onChange={(e) => setNewLinkTitle(e.target.value)}
                placeholder="e.g., Dashboard Mockup"
                className="bg-background"
              />
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={handleAddLink}
                disabled={addDesignResourceMutation.isPending}
                className="gap-1.5"
              >
                {addDesignResourceMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LinkIcon className="h-3.5 w-3.5" />
                )}
                Add Resource
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowAddLink(false);
                  setNewLinkUrl("");
                  setNewLinkTitle("");
                  setLinkValidationError(null);
                }}
                disabled={addDesignResourceMutation.isPending}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Design Resources List */}
        {designResourcesQuery.isLoading ? (
          <div className="p-4 text-center text-sm text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
            Loading design resources...
          </div>
        ) : designResources.length > 0 ? (
          <div className="space-y-4">
            {designResources.map((resource) => (
              <DesignResourcePreview
                key={resource.id}
                resource={resource}
                onDelete={(id) => deleteDesignResourceMutation.mutate(id)}
              />
            ))}
          </div>
        ) : !showAddLink ? (
          <div className="p-6 text-center border border-dashed border-border rounded-lg bg-muted/20">
            <LinkIcon className="h-8 w-8 mx-auto mb-2 text-muted-foreground opacity-50" />
            <p className="text-sm text-muted-foreground">
              No design resources yet
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Add Figma, v0 or other web page links to share design assets
            </p>
          </div>
        ) : null}
      </div>

      {/* Divider */}
      <div className="border-t border-border" />

      {/* Mermaid Diagrams Section */}
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Diagrams</h3>
          <p className="text-xs text-muted-foreground">
            Upload and version Mermaid (.mmd) or Markdown (.md) files
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Service
            </span>
            <Select
              value={selectedServiceId}
              onValueChange={(value) => {
                setSelectedServiceId(value);
                setNewServiceName("");
              }}
            >
              <SelectTrigger className="w-56 bg-secondary border-0 text-card-foreground">
                <SelectValue placeholder="Choose a service" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW_SERVICE}>
                  + Create new service
                </SelectItem>
                {servicesQuery.data?.map((service) => (
                  <SelectItem key={service.id} value={service.id}>
                    {service.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isCreatingNew && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                Service Name
              </span>
              <Input
                value={newServiceName}
                onChange={(e) => setNewServiceName(e.target.value)}
                placeholder="e.g. Auth Service"
                className="w-56 bg-secondary border-0 text-card-foreground placeholder:text-card-foreground/40"
              />
            </div>
          )}

          {!isCreatingNew && selectedServiceId && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                Version
              </span>
              <Select
                value={selectedVersion ? String(selectedVersion) : ""}
                onValueChange={(value) => setSelectedVersion(Number(value))}
              >
                <SelectTrigger className="w-40 bg-secondary border-0 text-card-foreground">
                  <SelectValue placeholder="Version" />
                </SelectTrigger>
                <SelectContent>
                  {versionsQuery.data?.map((diagram) => (
                    <SelectItem key={diagram.id} value={String(diagram.version)}>
                      v{diagram.version}
                      {diagram.version === latestVersion ? " (latest)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={!canUpload || uploadMutation.isPending}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Upload new version
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept={DIAGRAM_FILE_TYPES}
            className="hidden"
            onChange={handleFileSelect}
          />

          {!isCreatingNew && currentDiagram && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={updateDiagramMutation.isPending}
              onClick={() => updateFileInputRef.current?.click()}
            >
              {updateDiagramMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Update v{currentDiagram.version}
            </Button>
          )}
          <input
            ref={updateFileInputRef}
            type="file"
            accept={DIAGRAM_FILE_TYPES}
            className="hidden"
            onChange={handleUpdateFileSelect}
          />
        </div>

        <div className="rounded-lg border border-border overflow-hidden min-h-[360px] bg-secondary/20">
          {!selectedServiceId && (
            <p className="text-sm text-muted-foreground italic p-4">
              Choose or create a service to see its diagrams.
            </p>
          )}
          {isCreatingNew && (
            <p className="text-sm text-muted-foreground italic p-4">
              Enter a name and upload a .mmd or .md file to create the service.
            </p>
          )}
          {!isCreatingNew && selectedServiceId && versionsQuery.isLoading && (
            <p className="text-sm text-muted-foreground italic p-4">
              Loading diagrams…
            </p>
          )}
          {!isCreatingNew &&
            selectedServiceId &&
            !versionsQuery.isLoading &&
            !currentDiagram && (
              <p className="text-sm text-muted-foreground italic p-4">
                This service doesn't have any diagrams uploaded yet.
              </p>
            )}
          {currentDiagram?.mermaid_source &&
            (isMarkdownDiagram(currentDiagram) ? (
              <MarkdownDiagram source={currentDiagram.mermaid_source} />
            ) : (
              <MermaidDiagram source={currentDiagram.mermaid_source} />
            ))}
        </div>
      </div>
    </div>
  );
}
