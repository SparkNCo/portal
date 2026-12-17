"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IssuePriorityPicker, IssueStatusPicker } from "@/components/client/issue-meta-pickers";
import {
  Check,
  RotateCcw,
  MessageSquare,
  X,
  GripVertical,
  Pencil,
  Paperclip,
  Trash2,
  Loader2,
  ChevronRight,
  ExternalLink,
  Eye,
  Download,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, titleCase, getIssueCode, deriveIssueKind } from "@/lib/utils";
import { ExpandableDialogChrome } from "@/components/shared/expandable-dialog-chrome";
import { useUser } from "context/UserContext";
import { supabase } from "@/lib/supabase-client";
import { IssueChatTab } from "@/components/chat/IssueChatTab";
import { LabelPill } from "./issue-cards";
import { DesignTab } from "./design-tab";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type Decision,
  type Test,
  type TestExecution,
  type Issue,
  type IssueDetailTab,
  priorityColors,
  statusColors,
  isClosedIssue,
} from "./issues.types";
import {
  IssueCyclePicker,
  IssueDescriptionEditor,
  IssueMilestonePicker,
  IssueTitleField,
  saveTicketEdit,
  ticketEditChanged,
  useIssueFieldSave,
  type TicketEditDraft,
} from "./issue-inline-edit";
import { useIssueUpdateBadge } from "./use-issue-update-badge";
import { useIssueTabUpdates } from "./use-issue-tab-updates";
import { useVisualViewportFit } from "@/hooks/use-visual-viewport-fit";
import { TestPicker } from "@/components/shared/test-picker";
import { useProxiedImageUrl, LINEAR_UPLOAD_HOST } from "@/hooks/use-proxied-image-url";

import { API_HEADERS, API_JSON_HEADERS } from "@/lib/api-headers";
import { DemoTab } from "./demo-tab";
import { FilePreviewModal, docxToHtml, previewFormatOf } from "@/components/documents/document-preview-modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { issueCodeOf, issueShareUrl } from "@/hooks/use-issue-deep-link";

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

function ProxiedImage({
  src,
  alt,
  className,
  linkable,
}: {
  readonly src: string | undefined | null;
  readonly alt: string;
  readonly className?: string;
  readonly linkable?: boolean;
}) {
  const resolvedSrc = useProxiedImageUrl(src);
  if (!resolvedSrc) return null;

  // eslint-disable-next-line @next/next/no-img-element
  const img = <img src={resolvedSrc} alt={alt} loading="lazy" className={className} />;
  return linkable ? (
    <a href={resolvedSrc} target="_blank" rel="noopener noreferrer">
      {img}
    </a>
  ) : (
    img
  );
}

// Reuses Linear's asset storage (same endpoint FeatureRequestPanel uses for
// attachments) — just uploads a file and returns its public URL, no local DB row.
async function uploadTestAttachment(file: File) {
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/upload`,
    {
      method: "POST",
      // No Content-Type here — the browser sets multipart/form-data with the
      // correct boundary on its own.
      headers: API_HEADERS,
      body: formData,
    },
  );
  if (!res.ok) throw new Error(`Failed to upload ${file.name}`);
  const { name, url } = await res.json();
  return { name: name as string, url: url as string };
}

// ── Issue attachments ───────────────────────────────────────────────────────

type IssueAttachment = {
  id: string;
  title: string | null;
  url: string;
  createdAt: string;
  creator?: { displayName: string } | null;
};

async function fetchIssueAttachments(issueId: string): Promise<IssueAttachment[]> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/attachments?issueId=${encodeURIComponent(issueId)}`,
    { headers: API_JSON_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to load attachments");
  return res.json();
}

function isLinearUpload(url: string) {
  try {
    return new URL(url).hostname === LINEAR_UPLOAD_HOST;
  } catch {
    return false;
  }
}

// Linear-hosted files need our proxy (and its auth header), so they can't be
// a plain link: open a tab right away (so it isn't popup-blocked), fetch the
// file, then point the tab at it. Anything else (e.g. a linked PR) opens as-is.
async function openAttachment(attachment: IssueAttachment) {
  if (!isLinearUpload(attachment.url)) {
    window.open(attachment.url, "_blank", "noopener,noreferrer");
    return;
  }
  const tab = window.open("", "_blank");
  try {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/linear-image-proxy?url=${encodeURIComponent(attachment.url)}`,
      { headers: API_HEADERS },
    );
    if (!res.ok) throw new Error("Failed to load file");
    const objectUrl = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = objectUrl;
    else window.location.href = objectUrl;
  } catch {
    tab?.close();
    toast.error(`Couldn't open ${attachment.title ?? "the attachment"}.`);
  }
}

function isImageAttachment(a: IssueAttachment) {
  return IMAGE_EXT_RE.test(a.title ?? "") || IMAGE_EXT_RE.test(a.url.split("?")[0] ?? "");
}

// Collapsed by default; the attachments are only fetched once it's opened.
// Images show inline (through the Linear proxy, see ProxiedImage); anything
// else is a row that opens the file.
// A Linear-hosted file, through our proxy (same as images).
async function fetchLinearFile(url: string): Promise<Response> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/linear-image-proxy?url=${encodeURIComponent(url)}`,
    { headers: API_HEADERS },
  );
  if (!res.ok) throw new Error("Failed to load file");
  return res;
}

// What the preview shows: the text, or for a Word file its HTML.
async function loadLinearFilePreview(file: FilePreview): Promise<string> {
  const res = await fetchLinearFile(file.url);
  return file.format === "docx" ? docxToHtml(await res.arrayBuffer()) : res.text();
}

// A Linear-hosted markdown/text/CSV/Word file that can open in the in-app preview.
type FilePreview = { name: string; format: string; url: string };

function isDocx(nameOrUrl: string) {
  return /\.docx$/i.test(nameOrUrl.split("?")[0] ?? "");
}

function previewFor(name: string, url: string): FilePreview | null {
  if (!isLinearUpload(url)) return null;
  const format = previewFormatOf(name) ?? previewFormatOf(url) ?? (isDocx(name) || isDocx(url) ? "docx" : null);
  return format ? { name, format, url } : null;
}

// Saves an attachment to the computer. Linear-hosted files go through our
// proxy (they need its auth header); anything else (e.g. a linked PR) opens.
async function downloadAttachment(attachment: IssueAttachment) {
  if (!isLinearUpload(attachment.url)) {
    window.open(attachment.url, "_blank", "noopener,noreferrer");
    return;
  }
  try {
    const blob = await (await fetchLinearFile(attachment.url)).blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = attachment.title || "attachment";
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  } catch {
    toast.error(`Couldn't download ${attachment.title ?? "the attachment"}.`);
  }
}

// Whether the ticket has any attachments in Linear. Ticket lists include that
// (`attachments(first: 1)`); issues opened from elsewhere (e.g. Monitor) don't,
// so it's looked up — same query and cache key AttachmentsSection uses, so
// opening the section afterwards doesn't fetch again. Hidden until known.
function useHasAttachments(issue: Issue): boolean {
  const known = issue.attachments?.nodes;
  const { data } = useQuery({
    queryKey: ["issue-attachments", issue.id],
    queryFn: () => fetchIssueAttachments(issue.id),
    enabled: known == null,
  });
  return known ? known.length > 0 : (data?.length ?? 0) > 0;
}

function AttachmentsSection({
  issue,
  onPreview,
}: {
  issue: Issue;
  onPreview: (file: FilePreview) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: attachments = [], isLoading, isError } = useQuery({
    queryKey: ["issue-attachments", issue.id],
    queryFn: () => fetchIssueAttachments(issue.id),
    enabled: open,
  });
  const images = attachments.filter(isImageAttachment);
  const files = attachments.filter((a) => !isImageAttachment(a));
  const panelId = `attachments-panel-${issue.id}`;

  return (
    <section className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted/40 transition-colors rounded-lg"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
        />
        <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="smalltext font-semibold text-foreground">Attachments</span>
        {open && !isLoading && !isError && (
          <span className="rounded-full bg-muted px-1.5 py-0.5 smalltext font-medium text-muted-foreground">
            {attachments.length}
          </span>
        )}
      </button>

      {open && (
        <div id={panelId} className="border-t border-border px-3 py-3 space-y-3">
          {isLoading ? (
            <p className="smalltext text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading attachments…
            </p>
          ) : isError ? (
            <p className="smalltext text-destructive">Couldn't load attachments.</p>
          ) : attachments.length === 0 ? (
            <p className="smalltext text-muted-foreground italic">This ticket has no attachments.</p>
          ) : (
            <>
              {images.length > 0 && (
                <div className="grid grid-cols-1 gap-3">
                  {images.map((a) => (
                    <figure key={a.id} className="min-w-0 space-y-1">
                      <ProxiedImage
                        src={a.url}
                        alt={a.title ?? "Attachment"}
                        linkable
                        className="h-[512px] max-h-[70vh] w-full rounded-md border border-border object-contain bg-muted/40"
                      />
                      <figcaption className="truncate smalltext text-muted-foreground" title={a.title ?? undefined}>
                        {a.title}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
              {files.length > 0 && (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {files.map((a) => {
                    const name = a.title || a.url;
                    // Previewable (md/txt/csv/docx) opens in the app; the rest opens in a new tab.
                    const preview = previewFor(name, a.url);
                    return (
                      <li key={a.id} className="flex items-center">
                        <button
                          type="button"
                          onClick={() => (preview ? onPreview(preview) : openAttachment(a))}
                          aria-label={preview ? `Preview ${name}` : `Open ${name}`}
                          className="group flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left hover:bg-muted/40 transition-colors"
                        >
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate smalltext font-medium text-foreground group-hover:text-primary transition-colors">
                              {name}
                            </span>
                            <span className="block truncate smalltext text-muted-foreground">
                              {new Date(a.createdAt).toLocaleDateString()}
                              {a.creator?.displayName ? ` · ${a.creator.displayName}` : ""}
                            </span>
                          </span>
                          {preview ? (
                            <Eye className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                          ) : (
                            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadAttachment(a)}
                          aria-label={`Download ${name}`}
                          title="Download"
                          className="self-stretch px-3 text-muted-foreground hover:text-primary hover:bg-muted/40 transition-colors"
                        >
                          <Download className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

// Clarifications' action buttons on small screens: same size as the Tests
// tab's "+ Add test case" (default height, smalltext). The two openers use
// sm:flex-1, not flex-1: stacked in a column on mobile, flex-1 squashed them
// to their text's height.
const MOBILE_ACTION_BUTTON = "max-sm:h-10 max-sm:smalltext";

// Questions, answers and requirement updates are written in markdown.
function ClarificationText({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={cn(
        "smalltext prose prose-sm prose-invert max-w-none leading-relaxed [&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_strong]:font-semibold [&_img]:max-w-full [&_img]:rounded-md [&_img]:my-2",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkBreaks]}
        components={{
          img: ({ src, alt }) => <ProxiedImage src={typeof src === "string" ? src : undefined} alt={alt ?? ""} linkable />,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// ── Tab button ──────────────────────────────────────────────────────────────

function TabButton({
  label,
  tab,
  activeTab,
  onClick,
  badge,
  // Turns the badge itself orange — e.g. Decisions' unanswered-question
  // count — a lightweight "something here needs attention" flag without
  // needing its own separate warning banner elsewhere in the modal.
  warning,
  // SPA-766: an orange dot in its top-right corner while it has a change this
  // user hasn't seen (use-issue-tab-updates.ts).
  unseen,
  className,
}: {
  label: string;
  tab: string;
  activeTab: string;
  onClick: () => void;
  badge?: number;
  warning?: boolean;
  unseen?: boolean;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`relative py-2.5 px-1 smalltext font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${className ?? ""} ${
        activeTab === tab
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
      {badge != null && badge > 0 && (
        <span
          className={`rounded-full smalltext px-1.5 py-0.5 font-medium ${
            warning ? "bg-warning/20 text-warning" : "bg-muted text-muted-foreground"
          }`}
        >
          {badge}
        </span>
      )}
      {unseen && (
        <>
          <span
            className="absolute top-1.5 -right-1.5 h-2 w-2 rounded-full bg-orange-500"
            aria-hidden="true"
          />
          <span className="sr-only">(new updates)</span>
        </>
      )}
    </button>
  );
}

// ── Tab components ──────────────────────────────────────────────────────────

function DescriptionTab({
  issue,
  edit,
}: {
  issue: Issue;
  // While the ticket's being edited (the pencil in its header, SPA-758): the
  // editor in place of the description, with the Save and Cancel of the edit.
  edit: {
    description: string;
    onChange: (description: string) => void;
    onSave: () => void;
    onCancel: () => void;
    saving: boolean;
  } | null;
}) {
  // Markdown, text and CSV files (attached, or linked in the description)
  // open in a preview instead of a new tab.
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const previewFile = useMemo(
    () => (preview ? { name: preview.name, format: preview.format } : null),
    [preview],
  );
  const hasAttachments = useHasAttachments(issue);

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4 min-h-[320px]">
      {edit && (
        <IssueDescriptionEditor
          value={edit.description}
          onChange={edit.onChange}
          onSave={edit.onSave}
          onCancel={edit.onCancel}
          saving={edit.saving}
        />
      )}
      {!edit && issue.description && (
        <div
          className="smalltext text-foreground rounded-lg bg-muted/40 px-4 py-3 prose prose-sm prose-invert max-w-none leading-relaxed
          [&_h1]:text-base [&_h1]:font-bold [&_h1]:mt-5 [&_h1]:mb-2 [&_h1:first-child]:mt-0
          [&_h2]:smalltext [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2:first-child]:mt-0
          [&_h3]:smalltext [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3:first-child]:mt-0
          [&_strong]:font-semibold
          [&_p]:mb-5 [&_p:last-child]:mb-0
          [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:mb-2 [&_ul]:space-y-1
          [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:mb-2 [&_ol]:space-y-1
          [&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-md [&_img]:my-2 [&_img]:block"
        >
          <ReactMarkdown
            remarkPlugins={[remarkBreaks]}
            components={{
              img: ({ src, alt }) => (
                <ProxiedImage src={typeof src === "string" ? src : undefined} alt={alt ?? ""} />
              ),
              a: ({ href, children }) => {
                const linked = typeof href === "string" ? previewFor(String(children ?? ""), href) : null;
                if (linked) {
                  return (
                    <button
                      type="button"
                      onClick={() => setPreview(linked)}
                      className="text-primary underline underline-offset-2 hover:opacity-80"
                    >
                      {children}
                    </button>
                  );
                }
                return (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {children}
                  </a>
                );
              },
            }}
          >
            {issue.description}
          </ReactMarkdown>
        </div>
      )}
      {!edit && !issue.description && (
        <p className="smalltext text-muted-foreground italic">
          No description yet.
        </p>
      )}
      {/* Only for tickets that have attachments in Linear. */}
      {hasAttachments && <AttachmentsSection issue={issue} onPreview={setPreview} />}
      <FilePreviewModal
        file={previewFile}
        loadText={() => loadLinearFilePreview(preview!)}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}

function DecisionsTab({
  issue,
  slug,
  ownerEmail,
  canAnswer,
  canAsk,
  canDelete,
  decisions,
  setDecisions,
  loadingDecisions,
}: {
  issue: Issue;
  slug?: string;
  ownerEmail: string | undefined;
  canAnswer: boolean;
  canAsk: boolean;
  // Admins and developers delete any question with no decision yet. Apart
  // from it, a clarification's creator edits and deletes their own (a
  // question while unanswered, a requirement update any time). The backend
  // (handleDeleteDecision, handleEditClarification) enforces the same rules.
  canDelete: boolean;
  decisions: Decision[];
  setDecisions: React.Dispatch<React.SetStateAction<Decision[]>>;
  loadingDecisions: boolean;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [showNewQuestionForm, setShowNewQuestionForm] = useState(false);
  const [showNewRequirementForm, setShowNewRequirementForm] = useState(false);
  const [activeAnswerForm, setActiveAnswerForm] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState("");
  const [requirementText, setRequirementText] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The clarification being rewritten by its creator, and its new text.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const isOwn = (d: Decision) =>
    !!ownerEmail && d.owner_email?.trim().toLowerCase() === ownerEmail.trim().toLowerCase();
  // An answered question is part of the record: nobody changes it.
  const isAnsweredQuestion = (d: Decision) => d.type !== "requirement_update" && d.decision != null;
  const canEditEntry = (d: Decision) => isOwn(d) && !isAnsweredQuestion(d);
  const canDeleteEntry = (d: Decision) =>
    !isAnsweredQuestion(d) && (isOwn(d) || (canDelete && d.type !== "requirement_update"));
  const pendingDelete = decisions.find((d) => d.id === pendingDeleteId);
  const pendingDeleteKind = pendingDelete?.type === "requirement_update" ? "requirement update" : "question";

  async function handleSaveEdit(decisionId: string) {
    if (!editText.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/clarification`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({ decisionId, question: editText.trim(), requesterEmail: ownerEmail }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.id) {
        toast.error(body?.error ?? "Couldn't save the change. Please try again.");
        return;
      }
      setDecisions((prev) => prev.map((d) => (d.id === body.id ? { ...d, ...body } : d)));
      setEditingId(null);
      setEditText("");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleCreateEntry(text: string, type: "question" | "requirement_update") {
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues`,
        {
          method: "POST",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            issueId: issue.id,
            question: text.trim(),
            ownerEmail,
            slug,
            issueCode: getIssueCode(issue.branchName),
            issueType: deriveIssueKind(issue.labels?.nodes),
            type,
          }),
        },
      );
      const newDecision = await res.json();
      if (newDecision.id) setDecisions((prev) => [...prev, newDecision]);
      if (type === "question") {
        setQuestionText("");
        setShowNewQuestionForm(false);
      } else {
        setRequirementText("");
        setShowNewRequirementForm(false);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitAnswer(decisionId: string) {
    if (!answerText.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/decision`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            decisionId,
            decision: answerText.trim(),
            decisionEmail: ownerEmail,
            slug,
            issueCode: getIssueCode(issue.branchName),
            issueType: deriveIssueKind(issue.labels?.nodes),
          }),
        },
      );
      const updated = await res.json();
      if (updated.id) {
        setDecisions((prev) =>
          prev.map((d) => (d.id === updated.id ? updated : d)),
        );
      }
      setAnswerText("");
      setActiveAnswerForm(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDeleteDecision() {
    if (!pendingDeleteId) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/decision`,
        {
          method: "DELETE",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({ decisionId: pendingDeleteId, requesterEmail: ownerEmail }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(body?.error ?? `Failed to delete the ${pendingDeleteKind}. Please try again.`);
        return;
      }
      setDecisions((prev) => prev.filter((d) => d.id !== pendingDeleteId));
    } finally {
      setDeleting(false);
      setPendingDeleteId(null);
    }
  }

  return (
    <>
    <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3 min-h-[320px]">
      {loadingDecisions && (
        <p className="smalltext text-muted-foreground animate-pulse">Loading…</p>
      )}

      {!loadingDecisions && decisions.length === 0 && (
        <p className="smalltext text-muted-foreground italic">
          {canAnswer
            ? "No questions from your team yet."
            : "No questions asked yet."}
        </p>
      )}

      {decisions.map((d) => {
        const isRequirementUpdate = d.type === "requirement_update";
        return (
          <div key={d.id} className="rounded-lg bg-muted/40 p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="smalltext font-semibold text-muted-foreground mb-0.5">
                  {isRequirementUpdate ? "Requirement update" : "Question"}
                </p>
                {editingId === d.id ? (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <RichTextEditor
                      ariaLabel={isRequirementUpdate ? "Edit requirement update" : "Edit question"}
                      value={editText}
                      onChange={setEditText}
                      minHeight="80px"
                      resizable
                      onSubmitShortcut={() => handleSaveEdit(d.id)}
                    />
                    <div className="flex gap-2 justify-end">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(null);
                          setEditText("");
                        }}
                        disabled={savingEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={!editText.trim() || savingEdit}
                        onClick={() => handleSaveEdit(d.id)}
                      >
                        {savingEdit ? "Saving…" : "Save"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <ClarificationText text={d.question} className="text-foreground" />
                )}
              </div>
              {editingId !== d.id && (canEditEntry(d) || canDeleteEntry(d)) && (
                <div className="flex shrink-0 items-center gap-0.5">
                  {canEditEntry(d) && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(d.id);
                        setEditText(d.question);
                      }}
                      className="rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-background"
                      aria-label={isRequirementUpdate ? "Edit requirement update" : "Edit question"}
                      title="Edit"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canDeleteEntry(d) && (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(d.id)}
                      className="rounded-md p-1 text-muted-foreground hover:text-destructive hover:bg-background"
                      aria-label={isRequirementUpdate ? "Delete requirement update" : "Delete question"}
                      title="Delete"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {!isRequirementUpdate && d.decision && (
              <div className="rounded bg-success/10 p-2.5 space-y-0.5">
                <p className="smalltext font-semibold uppercase tracking-wide text-success/70 mb-0.5">
                  Decision
                </p>
                <ClarificationText text={d.decision} className="text-success" />
                <p className="smalltext text-success/60">
                  {d.decision_by} ·{" "}
                  {d.decided_at
                    ? new Date(d.decided_at).toLocaleDateString()
                    : ""}
                </p>
              </div>
            )}

            {!isRequirementUpdate &&
              canAnswer &&
              !d.decision &&
              (activeAnswerForm === d.id ? (
                <div className="flex flex-col gap-1.5">
                  <RichTextEditor
                    ariaLabel="Your decision"
                    placeholder="Your decision…"
                    value={answerText}
                    onChange={setAnswerText}
                    minHeight="80px"
                    resizable
                    onSubmitShortcut={() => handleSubmitAnswer(d.id)}
                  />
                  <div className="flex gap-2 justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setActiveAnswerForm(null);
                        setAnswerText("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="success"
                      disabled={!answerText.trim() || submitting}
                      onClick={() => handleSubmitAnswer(d.id)}
                    >
                      {submitting ? "Submitting…" : "Submit decision"}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="success"
                  className="w-full"
                  onClick={() => {
                    setActiveAnswerForm(d.id);
                    setAnswerText("");
                  }}
                >
                  Submit your decision
                </Button>
              ))}

            {!isRequirementUpdate && canAsk && !d.decision && (
              <p className="smalltext text-muted-foreground italic">
                Awaiting client decision…
              </p>
            )}
          </div>
        );
      })}

      {!showNewQuestionForm && !showNewRequirementForm && (
        <div className="pt-1 flex flex-col sm:flex-row gap-2">
          {canAsk && (
            <Button
              size="sm"
              variant="outline"
              className={cn("sm:flex-1", MOBILE_ACTION_BUTTON)}
              onClick={() => {
                setShowNewQuestionForm(true);
                setQuestionText("");
              }}
            >
              <MessageSquare className="h-3 w-3 mr-1.5 max-sm:h-3.5 max-sm:w-3.5" />
              Ask a question
            </Button>
          )}
          {/* Available to every role — a plain statement, not a question
              someone needs to answer. */}
          <Button
            size="sm"
            variant="outline"
            className={cn("sm:flex-1", MOBILE_ACTION_BUTTON)}
            onClick={() => {
              setShowNewRequirementForm(true);
              setRequirementText("");
            }}
          >
            <Pencil className="h-3 w-3 mr-1.5 max-sm:h-3.5 max-sm:w-3.5" />
            Update Requirement
          </Button>
        </div>
      )}

      {canAsk && showNewQuestionForm && (
        <div className="pt-1">
          <div className="flex flex-col gap-2">
            <RichTextEditor
              ariaLabel="Question for the client"
              placeholder="Ask the client a question…"
              value={questionText}
              onChange={setQuestionText}
              minHeight="80px"
              resizable
              // Enter asks it (not when blank: handleCreateEntry skips it);
              // Shift+Enter is a new line.
              submitOnEnter
              onSubmitShortcut={() => handleCreateEntry(questionText, "question")}
            />
            <div className="flex gap-2 justify-end">
              <Button
                size="sm"
                variant="ghost"
                className={MOBILE_ACTION_BUTTON}
                onClick={() => {
                  setShowNewQuestionForm(false);
                  setQuestionText("");
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className={MOBILE_ACTION_BUTTON}
                disabled={!questionText.trim() || submitting}
                onClick={() => handleCreateEntry(questionText, "question")}
              >
                {submitting ? "Saving…" : "Ask question"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showNewRequirementForm && (
        <div className="pt-1">
          <div className="flex flex-col gap-2">
            <RichTextEditor
              ariaLabel="Requirement update"
              placeholder="Describe the requirement update…"
              value={requirementText}
              onChange={setRequirementText}
              minHeight="80px"
              resizable
              onSubmitShortcut={() => handleCreateEntry(requirementText, "requirement_update")}
            />
            <div className="flex gap-2 justify-end">
              <Button
                size="sm"
                variant="ghost"
                className={MOBILE_ACTION_BUTTON}
                onClick={() => {
                  setShowNewRequirementForm(false);
                  setRequirementText("");
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className={MOBILE_ACTION_BUTTON}
                disabled={!requirementText.trim() || submitting}
                onClick={() => handleCreateEntry(requirementText, "requirement_update")}
              >
                {submitting ? "Saving…" : "Update Requirement"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>

    <Dialog
      open={!!pendingDeleteId}
      onOpenChange={(v) => !v && setPendingDeleteId(null)}
    >
      <DialogContent
        className="w-[95vw] sm:w-full sm:max-w-lg overflow-x-hidden"
        aria-describedby={undefined}
      >
        <div className="-mx-6 -mt-6 h-1 bg-gradient-to-r from-destructive via-destructive/60 to-transparent" />

        <DialogHeader className="pt-4">
          <div className="flex min-w-0 items-center gap-3.5 pr-6">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-red-400 ring-2 ring-destructive/30">
              <Trash2 className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <DialogTitle className="truncate text-red-400">
                {pendingDeleteKind === "question" ? "Delete Question?" : "Delete Requirement Update?"}
              </DialogTitle>
              <p className="smalltext text-muted-foreground">
                This can't be undone.
              </p>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-5 pt-4 mt-1 border-t border-border">
          <p className="smalltext text-foreground">
            Delete this {pendingDeleteKind} from the Clarifications tab?
          </p>

          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="smalltext"
              onClick={() => setPendingDeleteId(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="smalltext bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={confirmDeleteDecision}
              disabled={deleting}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}

// ── Steps editor (array of draggable step inputs) ──────────────────────────

type StepDraft = { id: string; text: string };
type UatFormState = { executionId: string; result: string; files: File[] } | null;

// crypto.randomUUID() only exists in secure contexts (HTTPS, or localhost) —
// opening the app over plain HTTP via a LAN IP (e.g. from a phone on the same
// WiFi during local testing) throws "crypto.randomUUID is not a function"
// there, which crashed this whole tab since it's called from useState's
// initializer. These ids are only used as local React keys for step
// ordering, never sent anywhere, so they don't need real randomness.
function generateLocalId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// A brand-new test always opens with one blank step already showing, rather
// than an empty list — otherwise there's no input row for "+ Add step" below
// to line up with until the user adds one themselves.
function createEmptyStep(): StepDraft {
  return { id: generateLocalId(), text: "" };
}

function SortableStepRow({
  step,
  index,
  onChange,
  onRemove,
  onEnter,
  inputRef,
}: {
  step: StepDraft;
  index: number;
  onChange: (text: string) => void;
  onRemove: () => void;
  onEnter: () => void;
  inputRef: (el: HTMLInputElement | null) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: step.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-1.5">
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
        aria-label="Drag to reorder step"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <span className="w-4 shrink-0 smalltext text-muted-foreground">
        {index + 1}.
      </span>
      <div className="min-w-0 flex-1">
        <Input
          ref={inputRef}
          className="border-0 bg-secondary smalltext text-card-foreground placeholder:text-card-foreground/40 shadow-none"
          placeholder={`Step ${index + 1}…`}
          value={step.text}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
        />
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="shrink-0 text-muted-foreground hover:text-destructive"
        aria-label="Remove step"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function StepsEditor({
  steps,
  onChange,
}: {
  steps: StepDraft[];
  onChange: (steps: StepDraft[]) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const [focusStepId, setFocusStepId] = useState<string | null>(null);

  // Runs after the newly-inserted step's row has mounted (same commit as the
  // onChange above), so the ref is already registered by the time this fires.
  useEffect(() => {
    if (!focusStepId) return;
    inputRefs.current.get(focusStepId)?.focus();
    setFocusStepId(null);
  }, [focusStepId]);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = steps.findIndex((s) => s.id === active.id);
    const newIndex = steps.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onChange(arrayMove(steps, oldIndex, newIndex));
  }

  // Enter on a step inserts a fresh one right after it and focuses it, so
  // users can keep listing steps without reaching for "+ Add step" each time.
  function insertStepAfter(index: number) {
    const newStep: StepDraft = { id: generateLocalId(), text: "" };
    const next = [...steps];
    next.splice(index + 1, 0, newStep);
    onChange(next);
    setFocusStepId(newStep.id);
  }

  return (
    <div className="space-y-1.5">
      <p className="smalltext font-semibold text-muted-foreground">
        Steps
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={steps.map((s) => s.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-1.5">
            {steps.map((step, i) => (
              <SortableStepRow
                key={step.id}
                step={step}
                index={i}
                onChange={(text) =>
                  onChange(
                    steps.map((s) => (s.id === step.id ? { ...s, text } : s)),
                  )
                }
                onRemove={() => onChange(steps.filter((s) => s.id !== step.id))}
                onEnter={() => insertStepAfter(i)}
                inputRef={(el) => {
                  if (el) inputRefs.current.set(step.id, el);
                  else inputRefs.current.delete(step.id);
                }}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <Button
        type="button"
        size="sm"
        variant="outline"
        // Lines the button up with the step inputs above, which are indented
        // past the drag handle (14px) and step number (16px), each followed
        // by a gap-1.5 (6px) — 14 + 6 + 16 + 6 = 42px.
        className="ml-[42px]"
        onClick={() => insertStepAfter(steps.length - 1)}
      >
        + Add step
      </Button>
    </div>
  );
}

function TestUatSection({
  execution,
  isQaStage,
  isUatStage,
  canRecordResult,
  uatForm,
  setUatForm,
  uatFileInputRef,
  submitting,
  onSubmitUat,
}: {
  execution: TestExecution;
  isQaStage: boolean;
  isUatStage: boolean;
  canRecordResult: boolean;
  uatForm: UatFormState;
  setUatForm: React.Dispatch<React.SetStateAction<UatFormState>>;
  uatFileInputRef: React.RefObject<HTMLInputElement>;
  submitting: boolean;
  onSubmitUat: () => void;
}) {
  const hasUatRecord = execution.results?.some((entry) => entry.kind === "uat");
  const alreadyRecordedUat = isUatStage && hasUatRecord;
  const statusAllowsRecording =
    execution.status === "approved" ||
    (isQaStage && (execution.status === "draft" || execution.status === "passed"));

  if (!canRecordResult || !statusAllowsRecording) return null;

  if (alreadyRecordedUat) {
    return (
      <p className="smalltext text-muted-foreground italic">
        UAT result already recorded.
      </p>
    );
  }

  if (uatForm?.executionId !== execution.id) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => setUatForm({ executionId: execution.id, result: "", files: [] })}
      >
        {isQaStage ? "Record QA" : "Record UAT"}
      </Button>
    );
  }

  function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    setUatForm((f) => (f ? { ...f, files: [...f.files, ...files] } : f));
    e.target.value = "";
  }

  function handleRemoveFile(index: number) {
    setUatForm((f) =>
      f ? { ...f, files: f.files.filter((_, fi) => fi !== index) } : f,
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        className="w-full rounded-lg border border-border bg-secondary smalltext p-2.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring text-secondary-foreground placeholder:text-secondary-foreground/40"
        rows={2}
        placeholder="Describe what actually happened…"
        value={uatForm.result}
        onChange={(e) => setUatForm({ ...uatForm, result: e.target.value })}
      />
      <input
        ref={uatFileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*"
        className="hidden"
        onChange={handleFilesSelected}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => uatFileInputRef.current?.click()}
      >
        <Paperclip className="h-3.5 w-3.5 mr-1.5" />
        Attach files
      </Button>
      {uatForm.files.length > 0 && (
        <div className="space-y-1">
          {uatForm.files.map((file, i) => (
            <div
              key={`${file.name}-${i}`}
              className="flex items-center justify-between rounded border border-border bg-secondary/30 px-2 py-1"
            >
              <span className="truncate smalltext text-foreground">
                {file.name}
              </span>
              <button
                type="button"
                onClick={() => handleRemoveFile(i)}
                className="shrink-0 text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${file.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2 justify-end">
        <Button size="sm" variant="ghost" onClick={() => setUatForm(null)}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!uatForm.result.trim() || submitting}
          onClick={onSubmitUat}
        >
          {submitting ? "Saving…" : isQaStage ? "Save QA" : "Save UAT"}
        </Button>
      </div>
    </div>
  );
}

function TestsTab({
  issue,
  projectSlug,
  userEmail,
  canAnswer,
  canRecordQaEvidence,
  canRecordUatResult,
  role,
  currentStateName,
  executions,
  setExecutions,
  loadingExecutions,
}: {
  issue: Issue;
  // Which customer/initiative this ticket belongs to — scopes the "pick an existing
  // test" search so one customer's tests never show up on another's tickets.
  projectSlug: string | undefined;
  userEmail: string | undefined;
  canAnswer: boolean;
  canRecordQaEvidence: boolean;
  canRecordUatResult: boolean;
  role: string | undefined;
  currentStateName: string | undefined;
  executions: TestExecution[];
  setExecutions: React.Dispatch<React.SetStateAction<TestExecution[]>>;
  loadingExecutions: boolean;
}) {
  const [submitting, setSubmitting] = useState(false);
  // Adding a test is a 3-way branch: closed, filling out a brand-new test's
  // title/steps/expected, or setting the expected behaviour for a picked existing test.
  const [showNewTestForm, setShowNewTestForm] = useState(false);
  const [testForm, setTestForm] = useState<{
    title: string;
    steps: StepDraft[];
    expected: string;
  }>({
    title: "",
    steps: [createEmptyStep()],
    expected: "",
  });
  const [pendingExisting, setPendingExisting] = useState<{
    test: Test;
    expected: string;
    steps: StepDraft[];
  } | null>(null);
  const [uatForm, setUatForm] = useState<UatFormState>(null);
  const uatFileInputRef = useRef<HTMLInputElement>(null);
  const [pendingDeleteExecution, setPendingDeleteExecution] =
    useState<TestExecution | null>(null);
  const [editForm, setEditForm] = useState<{
    executionId: string;
    testId: string;
    title: string;
    steps: StepDraft[];
    expected: string;
  } | null>(null);

  // Developers can author/edit test cases while the issue is being scoped, built, or QA'd,
  // not once it's gone to the client for UAT.
  const canManageTests =
    role === "admin" ||
    (role === "developer" &&
      (currentStateName === "Business Review" ||
        currentStateName === "Development" ||
        currentStateName === "QA"));
  // Deleting is more destructive than the edit/create flows above (it also tries to
  // remove the underlying reusable Test, not just this ticket's attachment of it) —
  // restricted to admins only, regardless of ticket stage.
  const isAdmin = role === "admin";
  const isQaStage = currentStateName === "QA";
  const isUatStage = currentStateName === "UAT";

  // QA Evidence is recorded by developers while in QA; UAT Result is recorded
  // by the client (customer/stakeholder) once it's moved to UAT.
  const canRecordResult =
    (isQaStage && canRecordQaEvidence) || (isUatStage && canRecordUatResult);

  // "Create new" flow: POST /tests to create the reusable test, then POST
  // /test-executions to attach it to this ticket.
  async function handleCreateTest() {
    if (!testForm.title.trim() || !projectSlug || submitting) return;
    setSubmitting(true);
    try {
      const steps = testForm.steps
        .map((s) => s.text.trim())
        .filter(Boolean)
        .map((d, i) => ({ order: i + 1, description: d }));
      const testRes = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tests`,
        {
          method: "POST",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            project_slug: projectSlug,
            title: testForm.title.trim(),
            steps,
            created_by: userEmail,
          }),
        },
      );
      const test = await testRes.json();
      if (!test.id) return;

      const created = await attachTest(test, testForm.expected.trim());
      if (created) setExecutions((prev) => [...prev, created]);

      setTestForm({ title: "", steps: [createEmptyStep()], expected: "" });
      setShowNewTestForm(false);
    } finally {
      setSubmitting(false);
    }
  }

  // Picking an existing test starts the "expected" field blank (it's per-ticket, not
  // stored on the reusable Test) — so pull the most recent value used for this test on
  // any other ticket as a starting point, editable before attaching.
  async function handleSelectExisting(test: Test) {
    setPendingExisting({
      test,
      expected: "",
      steps: test.steps.map((s) => ({ id: generateLocalId(), text: s.description })),
    });
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions?test_id=${test.id}`,
      { headers: API_HEADERS },
    );
    if (!res.ok) return;
    const latest = await res.json();
    if (latest?.expected) {
      setPendingExisting((p) => (p && p.test.id === test.id ? { ...p, expected: latest.expected } : p));
    }
  }

  // "Pick existing" flow: just attach it — the test itself already exists.
  async function attachTest(test: Test, expected: string): Promise<TestExecution | null> {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions`,
      {
        method: "POST",
        headers: API_JSON_HEADERS,
        body: JSON.stringify({
          test_id: test.id,
          issue_id: issue.id,
          expected,
          created_by: userEmail,
        }),
      },
    );
    const created = await res.json();
    if (!created.id) {
      toast.error(created.error ?? "Failed to attach test case");
      return null;
    }
    return { ...created, test: { title: test.title, steps: test.steps } };
  }

  async function handleAttachExisting() {
    if (!pendingExisting || submitting) return;
    setSubmitting(true);
    try {
      let test = pendingExisting.test;
      // Steps are only editable here while the test has never passed on another
      // ticket (same rule PATCH /tests/update enforces) — only PATCH when they
      // actually changed, to avoid a no-op write on every attach.
      const editedSteps = pendingExisting.steps
        .map((s) => s.text.trim())
        .filter(Boolean)
        .map((d, i) => ({ order: i + 1, description: d }));
      const stepsChanged =
        !test.last_passed_execution_id &&
        JSON.stringify(editedSteps) !==
          JSON.stringify(test.steps.map((s) => ({ order: s.order, description: s.description })));

      if (stepsChanged) {
        const testRes = await fetch(
          `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tests/update`,
          {
            method: "PATCH",
            headers: API_JSON_HEADERS,
            body: JSON.stringify({ test_id: test.id, title: test.title, steps: editedSteps }),
          },
        );
        const updatedTest = await testRes.json();
        if (updatedTest.id) test = updatedTest;
      }

      const created = await attachTest(test, pendingExisting.expected.trim());
      if (created) setExecutions((prev) => [...prev, created]);
      setPendingExisting(null);
    } finally {
      setSubmitting(false);
    }
  }

  function handleStartEdit(execution: TestExecution) {
    if (!execution.test) return;
    setEditForm({
      executionId: execution.id,
      testId: execution.test_id,
      title: execution.test.title,
      steps: execution.test.steps.map((s) => ({
        id: generateLocalId(),
        text: s.description,
      })),
      expected: execution.expected,
    });
  }

  // Edits route to two different tables: title/steps belong to the reusable Test,
  // expected behaviour belongs to this ticket's execution.
  async function handleSaveEdit() {
    if (!editForm || !editForm.title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const steps = editForm.steps
        .map((s) => s.text.trim())
        .filter(Boolean)
        .map((d, i) => ({ order: i + 1, description: d }));

      const [testRes, executionRes] = await Promise.all([
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tests/update`, {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            test_id: editForm.testId,
            title: editForm.title.trim(),
            steps,
          }),
        }),
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions/update`, {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            execution_id: editForm.executionId,
            expected: editForm.expected.trim(),
          }),
        }),
      ]);
      const updatedTest = await testRes.json();
      const updatedExecution = await executionRes.json();

      if (updatedExecution.id) {
        setExecutions((prev) =>
          prev.map((e) =>
            e.id === updatedExecution.id
              ? {
                  ...updatedExecution,
                  test: updatedTest.id
                    ? { title: updatedTest.title, steps: updatedTest.steps }
                    : e.test,
                }
              : e,
          ),
        );
      }
      setEditForm(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveTest(executionId: string) {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions/approve`,
      {
        method: "PATCH",
        headers: API_JSON_HEADERS,
        body: JSON.stringify({ execution_id: executionId, approved_by: userEmail }),
      },
    );
    const updated = await res.json();
    if (updated.id)
      setExecutions((prev) =>
        prev.map((e) => (e.id === updated.id ? { ...e, ...updated, test: e.test } : e)),
      );
  }

  async function handleSubmitUat() {
    if (!uatForm || submitting) return;
    setSubmitting(true);
    try {
      const attachments = await Promise.all(
        uatForm.files.map(uploadTestAttachment),
      );
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions/result`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            execution_id: uatForm.executionId,
            result: uatForm.result,
            recorded_by: userEmail,
            kind: isQaStage ? "qa" : "uat",
            attachments,
          }),
        },
      );
      const updated = await res.json();
      if (updated.id)
        setExecutions((prev) =>
          prev.map((e) => (e.id === updated.id ? { ...e, ...updated, test: e.test } : e)),
        );
      setUatForm(null);
    } finally {
      setSubmitting(false);
    }
  }

  // Admin-only. Asks for confirmation before detaching the test from this
  // ticket — the actual delete runs in confirmDeleteExecution below once the
  // modal is confirmed.
  function handleDeleteExecution(execution: TestExecution) {
    if (!isAdmin || submitting) return;
    setPendingDeleteExecution(execution);
  }

  // Detaches the test from this ticket, then best-effort deletes the
  // underlying reusable Test too — the backend refuses that second step (silently,
  // here) when the test is still attached to other tickets, which is expected and
  // fine: this ticket's attachment is gone either way.
  async function confirmDeleteExecution() {
    const execution = pendingDeleteExecution;
    if (!execution) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions?execution_id=${execution.id}`,
        { method: "DELETE", headers: API_HEADERS },
      );
      if (!res.ok) {
        toast.error("Failed to delete test case. Please try again.");
        return;
      }
      setExecutions((prev) => prev.filter((e) => e.id !== execution.id));
      await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/tests?test_id=${execution.test_id}`,
        { method: "DELETE", headers: API_HEADERS },
      );
    } finally {
      setSubmitting(false);
      setPendingDeleteExecution(null);
    }
  }

  async function handleTogglePassed(execution: TestExecution) {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions/result`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            execution_id: execution.id,
            passed: execution.status !== "passed",
          }),
        },
      );
      const updated = await res.json();
      if (updated.id)
        setExecutions((prev) =>
          prev.map((e) => (e.id === updated.id ? { ...e, ...updated, test: e.test } : e)),
        );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3 min-h-[320px]">
      {loadingExecutions && (
        <p className="smalltext text-muted-foreground animate-pulse">Loading…</p>
      )}

      {!loadingExecutions && executions.length === 0 && (
        <p className="smalltext text-muted-foreground italic">
          No test cases yet.
        </p>
      )}

      {executions.map((e) => (
        <div key={e.id} className="rounded-lg bg-muted/40 p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="smalltext font-medium text-foreground">{e.test?.title}</p>
            <div className="flex items-center gap-1.5 shrink-0">
              {canManageTests &&
                e.status === "draft" &&
                editForm?.executionId !== e.id && (
                  <button
                    type="button"
                    onClick={() => handleStartEdit(e)}
                    className="rounded-md p-1 text-muted-foreground hover:text-primary hover:bg-background"
                    aria-label="Edit test case"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              {isAdmin && editForm?.executionId !== e.id && (
                <button
                  type="button"
                  onClick={() => handleDeleteExecution(e)}
                  disabled={submitting}
                  className="rounded-md p-1 text-muted-foreground hover:text-destructive hover:bg-background disabled:opacity-50"
                  aria-label="Delete test case"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <span
                className={`smalltext px-1.5 py-0.5 rounded font-semibold ${
                  e.status === "passed"
                    ? "bg-success/20 text-success"
                    : e.status === "failed"
                      ? "bg-destructive/20 text-destructive"
                      : e.status === "approved"
                        ? "bg-chart-1/20 text-chart-1"
                        : "bg-muted text-muted-foreground"
                }`}
              >
                {titleCase(e.status)}
              </span>
            </div>
          </div>

          {editForm?.executionId === e.id ? (
            <div className="flex flex-col gap-2">
              <div className="space-y-1.5">
                <p className="smalltext font-semibold text-muted-foreground">
                  Title
                </p>
                <Input
                  className="border-0 bg-secondary smalltext text-card-foreground placeholder:text-card-foreground/40 shadow-none"
                  placeholder="Test case title…"
                  value={editForm.title}
                  onChange={(ev) =>
                    setEditForm({ ...editForm, title: ev.target.value })
                  }
                />
              </div>
              <StepsEditor
                steps={editForm.steps}
                onChange={(steps) => setEditForm({ ...editForm, steps })}
              />
              <div className="space-y-1.5">
                <p className="smalltext font-semibold text-muted-foreground">
                  Expected Result
                </p>
                <textarea
                  className="w-full rounded-lg border border-border bg-secondary/30 smalltext text-foreground placeholder:text-muted-foreground p-2.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                  rows={2}
                  placeholder="Expected result…"
                  value={editForm.expected}
                  onChange={(ev) =>
                    setEditForm({ ...editForm, expected: ev.target.value })
                  }
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditForm(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!editForm.title.trim() || submitting}
                  onClick={handleSaveEdit}
                >
                  {submitting ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {e.test && e.test.steps.length > 0 && (
                <div className="space-y-1.5">
                  <p className="smalltext font-semibold text-muted-foreground">
                    Steps
                  </p>
                  <div className="space-y-1.5">
                    {e.test.steps.map((s) => (
                      <div key={s.order} className="flex items-center gap-1.5">
                        <span className="w-4 shrink-0 smalltext text-muted-foreground">
                          {s.order}.
                        </span>
                        <p className="flex-1 rounded-lg border border-border bg-card/90 px-2.5 py-1.5 smalltext text-card-foreground">
                          {s.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {e.expected && (
                <div>
                  <p className="smalltext font-semibold text-muted-foreground mb-0.5">
                    Expected
                  </p>
                  <p className="smalltext text-foreground whitespace-pre-wrap break-words">{e.expected}</p>
                </div>
              )}
            </>
          )}

          {e.results && e.results.length > 0 && (
            <div className="space-y-2">
              {e.results.map((entry, i) => (
                <div
                  key={`${entry.recorded_at}-${i}`}
                  className="border-l-2 border-border pl-2"
                >
                  <p className="smalltext font-semibold text-muted-foreground mb-0.5">
                    {entry.kind === "qa"
                      ? "QA Evidence"
                      : entry.kind === "uat"
                        ? "UAT Result"
                        : "Actual"}
                  </p>
                  <p className="smalltext text-foreground whitespace-pre-wrap break-words">{entry.text}</p>
                  {entry.attachments && entry.attachments.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {entry.attachments.map((att, ai) =>
                        IMAGE_EXT_RE.test(att.name) ? (
                          <ProxiedImage
                            key={ai}
                            src={att.url}
                            alt={att.name}
                            className="h-14 w-14 rounded border border-border object-cover"
                            linkable
                          />
                        ) : (
                          <a
                            key={ai}
                            href={att.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 rounded border border-border bg-secondary/30 px-2 py-1 smalltext text-foreground hover:bg-secondary"
                          >
                            <Paperclip className="h-3 w-3" />
                            {att.name}
                          </a>
                        ),
                      )}
                    </div>
                  )}
                  {(entry.recorded_by || entry.recorded_at) && (
                    <p className="smalltext text-muted-foreground mt-0.5">
                      {entry.recorded_by}
                      {entry.recorded_by && entry.recorded_at ? " · " : ""}
                      {entry.recorded_at
                        ? new Date(entry.recorded_at).toLocaleString()
                        : ""}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {canAnswer && e.status === "draft" && editForm?.executionId !== e.id && (
            <Button
              size="sm"
              className="w-full"
              onClick={() => handleApproveTest(e.id)}
            >
              Approve test case
            </Button>
          )}

          <TestUatSection
            execution={e}
            isQaStage={isQaStage}
            isUatStage={isUatStage}
            canRecordResult={canRecordResult}
            uatForm={uatForm}
            setUatForm={setUatForm}
            uatFileInputRef={uatFileInputRef}
            submitting={submitting}
            onSubmitUat={handleSubmitUat}
          />

          {(role === "stakeholder" || role === "customer" || role === "admin") &&
            (e.status === "approved" || e.status === "passed") &&
            currentStateName === "UAT" &&
            (e.status === "passed" ||
              e.results?.some((entry) => entry.kind === "uat")) && (
              <Button
                size="sm"
                variant={e.status === "passed" ? "outline" : "success"}
                disabled={submitting}
                className="w-full"
                onClick={() => handleTogglePassed(e)}
              >
                {e.status === "passed"
                  ? "Revert to Approved"
                  : "Mark as Passed"}
              </Button>
            )}
        </div>
      ))}

      {canManageTests && projectSlug && (
        <div className="pt-1">
          {showNewTestForm ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3 space-y-2">
              <div className="space-y-1.5">
                <p className="smalltext font-semibold text-muted-foreground">
                  Title
                </p>
                <Input
                  className="border-0 bg-secondary smalltext text-card-foreground placeholder:text-card-foreground/40 shadow-none"
                  placeholder="Test case title…"
                  value={testForm.title}
                  onChange={(ev) =>
                    setTestForm((f) => ({ ...f, title: ev.target.value }))
                  }
                />
              </div>
              <StepsEditor
                steps={testForm.steps}
                onChange={(steps) => setTestForm((f) => ({ ...f, steps }))}
              />
              <div className="space-y-1.5">
                <p className="smalltext font-semibold text-muted-foreground">
                  Expected Result
                </p>
                <textarea
                  className="w-full rounded-lg border-0 bg-secondary smalltext text-card-foreground placeholder:text-card-foreground/40 p-2.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                  rows={2}
                  placeholder="Expected result…"
                  value={testForm.expected}
                  onChange={(ev) =>
                    setTestForm((f) => ({ ...f, expected: ev.target.value }))
                  }
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setShowNewTestForm(false);
                    setTestForm({ title: "", steps: [createEmptyStep()], expected: "" });
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!testForm.title.trim() || submitting}
                  onClick={handleCreateTest}
                >
                  {submitting ? "Saving…" : "Add test case"}
                </Button>
              </div>
            </div>
          ) : pendingExisting ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3 space-y-2">
              <p className="smalltext font-medium text-foreground">
                {pendingExisting.test.title}
              </p>
              {pendingExisting.test.last_passed_execution_id ? (
                pendingExisting.test.steps.length > 0 && (
                  <div className="space-y-1.5">
                    {pendingExisting.test.steps.map((s) => (
                      <div key={s.order} className="flex items-center gap-1.5">
                        <span className="w-4 shrink-0 smalltext text-muted-foreground">
                          {s.order}.
                        </span>
                        <p className="flex-1 rounded-lg border-0 bg-card/90 px-2.5 py-1.5 smalltext text-card-foreground">
                          {s.description}
                        </p>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <StepsEditor
                  steps={pendingExisting.steps}
                  onChange={(steps) => setPendingExisting((p) => (p ? { ...p, steps } : p))}
                />
              )}
              <div className="space-y-1.5">
                <p className="smalltext font-semibold text-muted-foreground">
                  Expected Result on This Ticket
                </p>
                <textarea
                  className="w-full rounded-lg border-0 bg-secondary smalltext text-card-foreground placeholder:text-card-foreground/40 p-2.5 resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                  rows={2}
                  placeholder="Expected result…"
                  value={pendingExisting.expected}
                  onChange={(ev) =>
                    setPendingExisting((p) => (p ? { ...p, expected: ev.target.value } : p))
                  }
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button size="sm" variant="ghost" onClick={() => setPendingExisting(null)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={submitting} onClick={handleAttachExisting}>
                  {submitting ? "Saving…" : "Attach test case"}
                </Button>
              </div>
            </div>
          ) : (
            <TestPicker
              projectSlug={projectSlug}
              onSelectExisting={handleSelectExisting}
              onCreateNew={(title) => {
                setTestForm({ title, steps: [createEmptyStep()], expected: "" });
                setShowNewTestForm(true);
              }}
              attachedTestIds={new Set(executions.map((e) => e.test_id))}
            />
          )}
        </div>
      )}

      <Dialog
        open={!!pendingDeleteExecution}
        onOpenChange={(v) => !v && setPendingDeleteExecution(null)}
      >
        <DialogContent
          className="w-[95vw] sm:w-full sm:max-w-lg overflow-x-hidden"
          aria-describedby={undefined}
        >
          {/* Red accent bar — same treatment as the orange one on Add
              Developer/Customer/Stakeholder, but red for a destructive
              confirmation. */}
          <div className="-mx-6 -mt-6 h-1 bg-gradient-to-r from-destructive via-destructive/60 to-transparent" />

          <DialogHeader className="pt-4">
            <div className="flex min-w-0 items-center gap-3.5 pr-6">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-red-400 ring-2 ring-destructive/30">
                <Trash2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <DialogTitle className="truncate text-red-400">Delete Test Case?</DialogTitle>
                <p className="smalltext text-muted-foreground">
                  This can't be undone.
                </p>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-5 pt-4 mt-1 border-t border-border">
            <p className="smalltext text-foreground">
              Delete "{pendingDeleteExecution?.test?.title ?? "this test"}" from this ticket?
            </p>

            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="smalltext"
                onClick={() => setPendingDeleteExecution(null)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="smalltext bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={confirmDeleteExecution}
                disabled={submitting}
              >
                {submitting ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// "10 Nov 2026" in the viewer's locale, with the month capitalized — some
// locales (e.g. Spanish) write short month names in lowercase ("10 nov 2026").
function formatRequestedDate(date: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" })
    .formatToParts(new Date(date))
    .map((p) => (p.type === "month" ? p.value.charAt(0).toUpperCase() + p.value.slice(1) : p.value))
    .join("");
}

// ── Modal ───────────────────────────────────────────────────────────────────

export function IssueDetailModal({
  issue: issueProp,
  slug,
  onClose,
  initialTab,
}: {
  issue: Issue;
  // Which customer this issue belongs to — passed through to the Chat tab.
  slug?: string;
  onClose: () => void;
  // Opens the modal straight on a specific tab instead of Description —
  // e.g. the Demos page opens tickets directly on "demo" since that's the
  // whole reason it linked to them.
  initialTab?: IssueDetailTab;
}) {
  // What was edited here while it's open (the list behind refetches, but the
  // ticket passed in is a copy from before).
  const [editChanges, setEditChanges] = useState<Partial<Issue>>({});
  const issue = useMemo(() => ({ ...issueProp, ...editChanges }), [issueProp, editChanges]);
  const saveField = useIssueFieldSave(issue, slug ?? issueProp._project, (changes) =>
    setEditChanges((prev) => ({ ...prev, ...changes })),
  );
  const { profile } = useUser();
  const role = profile?.role;
  // "Requested by … on …": lists that don't carry who requested the ticket
  // (Roadmap, cycle metrics, …) get it from the single-ticket endpoint.
  const { data: fetchedOrigin } = useQuery({
    queryKey: ["issue-origin", issue.id],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/by-id?id=${encodeURIComponent(issue.id)}`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to load ticket");
      return (await res.json()) as Pick<Issue, "requestedBy" | "createdAt">;
    },
    enabled: issue.requestedBy === undefined,
    staleTime: 5 * 60 * 1000,
  });
  const origin =
    issue.requestedBy !== undefined
      ? { requestedBy: issue.requestedBy, createdAt: issue.createdAt }
      : { requestedBy: fetchedOrigin?.requestedBy, createdAt: issue.createdAt ?? fetchedOrigin?.createdAt };
  // Admins can do anything a customer can, on top of their own powers below.
  const canAnswer = role === "customer" || role === "stakeholder" || role === "admin";
  const canAsk = role === "developer" || role === "admin";
  // Title and description, edited in place (SPA-758), the same on every
  // page: admins and developers can always edit them; customers and
  // stakeholders only while the ticket is open (not Done, Approved or Canceled).
  const canEditTicket =
    role === "admin" || role === "developer" || ((role === "customer" || role === "stakeholder") && !isClosedIssue(issue));
  const canDeleteDecision = role === "admin" || role === "developer";
  // QA Evidence (developer, during QA) and UAT Result (customer/stakeholder, during UAT)
  // are two distinct recording steps — see TestsTab.
  const canRecordQaEvidence = role === "developer";
  const canRecordUatResult = role === "customer" || role === "stakeholder" || role === "admin";
  // Priority is the client's call too: customers and stakeholders can change
  // it from the header plate, like developers and admins.
  const canEditPriority =
    role === "customer" || role === "stakeholder" || role === "developer" || role === "admin";
  // Freely changing status from the header plate is a developer/admin
  // power-tool — customers and stakeholders only move tickets through the
  // guided flow in the Description tab. Cycle and release are planning work,
  // the same people's.
  const canEditStatus = role === "developer" || role === "admin";

  // The pencil turns the title and the description into fields (SPA-758),
  // until Save or Cancel under the description; Save sends both at once.
  const [editDraft, setEditDraft] = useState<TicketEditDraft | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const cancelEdit = () => setEditDraft(null);
  const saveEdit = async () => {
    if (!editDraft || savingEdit) return;
    setSavingEdit(true);
    const done = await saveTicketEdit(issue, editDraft, saveField);
    setSavingEdit(false);
    // Kept open on failure, so what was typed isn't lost.
    if (done) setEditDraft(null);
  };
  // What the pencil does when clicked: edit, or — while editing — save the
  // changes, or cancel when there are none.
  let pencilLabel = "Edit title and description";
  if (savingEdit) pencilLabel = "Saving…";
  else if (editDraft) pencilLabel = ticketEditChanged(issue, editDraft) ? "Save changes" : "Cancel editing";

  const [isExpanded, setIsExpanded] = useState(false);
  // On phones, keeps the modal (and the chat input at its bottom) above the
  // on-screen keyboard.
  // On phones it fills the screen on every tab (and shrinks above the keyboard).
  const visibleAreaStyle = useVisualViewportFit({ fill: true });
  const [advancing, setAdvancing] = useState(false);
  const [changingPriority, setChangingPriority] = useState(false);
  const [currentStateName, setCurrentStateName] = useState(issue.state?.name);
  const [currentPriorityLabel, setCurrentPriorityLabel] = useState(issue.priorityLabel);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [loadingDecisions, setLoadingDecisions] = useState(true);
  const [executions, setExecutions] = useState<TestExecution[]>([]);
  const [loadingExecutions, setLoadingExecutions] = useState(true);
  const [activeTab, setActiveTab] = useState<IssueDetailTab>(
    initialTab ?? "description",
  );
  // On small screens the Chat tab gets the room for its messages and input:
  // the header keeps only its top row (labels, code, priority, status) — the
  // title, "Requested by … on …" and the stage buttons (Complete Review /
  // Approved / Fixes Required) are hidden. Every other tab shows them.
  const compactChatHeader = activeTab === "chat";

  // "Complete Review" stays available even with open questions (blocking it
  // entirely was confusing — adding a question made the button vanish with
  // no explanation). The count instead flags the Clarifications tab itself
  // with an orange X (see the "warning" prop on its TabButton below).
  // Requirement updates are statements, not questions — they never get a
  // `decision` and shouldn't count as "unanswered".
  const unansweredDecisionsCount = loadingDecisions
    ? 0
    : decisions.filter((d) => d.decision == null && d.type !== "requirement_update").length;

  // Bug tickets don't go through design — the Design tab isn't relevant for them.
  const isBugIssue =
    issue.labels?.nodes?.some((l) => l.name?.toLowerCase() === "bug") ?? false;

  useEffect(() => {
    setLoadingDecisions(true);
    setLoadingExecutions(true);

    supabase
      .schema("portal")
      .from("decisions")
      .select("*")
      .eq("issue_id", issue.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (data) setDecisions(data as Decision[]);
        setLoadingDecisions(false);
      });

    fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/test-executions?issue_id=${issue.id}`,
      {
        headers: API_HEADERS,
      },
    )
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setExecutions(data);
      })
      .finally(() => setLoadingExecutions(false));
  }, [issue.id]);

  const queryClient = useQueryClient();
  const { isOwnUnseenUpdate } = useIssueUpdateBadge();
  // SPA-766: the orange dot on a tab with a change this user hasn't seen.
  const isTabUnseen = useIssueTabUpdates(issue.id, activeTab);
  const seenMarkedForIssueRef = useRef<string | null>(null);

  // Fires once per issue.id (not on every render): isOwnUnseenUpdate is
  // intentionally left out of the deps array — it's a fresh function
  // reference every time portal.issue_views refetches (viewed_at always
  // changes), and marking seen here itself triggers that refetch, so
  // depending on it re-fires this effect forever instead of once.
  useEffect(() => {
    if (!profile?.id || seenMarkedForIssueRef.current === issue.id) return;
    if (isOwnUnseenUpdate(issue, profile?.email)) return;

    seenMarkedForIssueRef.current = issue.id;

    fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/seen`, {
      method: "POST",
      headers: API_JSON_HEADERS,
      body: JSON.stringify({ issueId: issue.id, userId: profile.id }),
    })
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["issue-views", profile.id] });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issue.id, profile?.id]);

  // Refetch every issue list this ticket could appear in — otherwise closing
  // and reopening the modal re-mounts it with the stale `issue` prop from the
  // cached list, showing the old value again and letting the same change be
  // triggered a second time.
  function invalidateIssueLists() {
    queryClient.invalidateQueries({
      predicate: (query) =>
        ["linear-issues", "linear-issues-developer", "roadmap"].includes(
          query.queryKey[0] as string,
        ),
    });
  }

  async function handleAdvanceState(targetState: string) {
    if (!targetState || targetState === currentStateName || advancing) return;
    setAdvancing(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            issueId: issue.id,
            stateName: targetState,
            actorEmail: profile?.email,
            slug,
            issueCode: getIssueCode(issue.branchName),
            issueType: deriveIssueKind(issue.labels?.nodes),
          }),
        },
      );
      const data = await res.json();
      if (data.success) {
        setCurrentStateName(targetState as NonNullable<Issue["state"]>["name"]);
        invalidateIssueLists();
      } else {
        toast.error(`Failed to move ticket to "${targetState}".`);
      }
    } catch {
      toast.error(`Failed to move ticket to "${targetState}".`);
    } finally {
      setAdvancing(false);
    }
  }

  // The initiative the ticket is shown under; without one there's no page
  // to link to, so the button is hidden.
  const shareSlug: string | undefined = slug ?? (issue as any)._project;

  async function handleCopyLink() {
    if (!shareSlug) return;
    const url = issueShareUrl(window.location.origin, shareSlug, issueCodeOf(issue), activeTab);
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied", {
        description: "Whoever opens it needs access to this initiative.",
      });
    } catch {
      // Clipboard blocked (insecure context, permissions): show it to copy by hand.
      toast.info("Copy this link", { description: url, duration: 15000 });
    }
  }

  async function handleChangePriority(value: string, label: Issue["priorityLabel"]) {
    if (label === currentPriorityLabel || changingPriority) return;
    setChangingPriority(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/issues/edit`,
        {
          method: "PATCH",
          headers: API_JSON_HEADERS,
          body: JSON.stringify({
            issueId: issue.id,
            priority: value,
            slug,
            ...(profile?.email ? { actorEmail: profile.email } : {}),
          }),
        },
      );
      const data = await res.json();
      if (data.success) {
        setCurrentPriorityLabel(label);
        invalidateIssueLists();
      } else {
        toast.error("Failed to update priority.");
      }
    } catch {
      toast.error("Failed to update priority.");
    } finally {
      setChangingPriority(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className={cn(
          // Phones: the whole screen (100dvh until the visible-area style
          // above takes over and follows the keyboard). Wider: as before.
          "flex flex-col overflow-hidden max-h-[90vh] max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:border-0 transition-all duration-200",
          isExpanded
            ? "sm:max-w-3xl md:max-w-5xl lg:max-w-6xl sm:max-h-[92vh]"
            : "sm:max-w-xl md:max-w-2xl lg:max-w-3xl sm:max-h-[85vh]",
        )}
        style={visibleAreaStyle}
        aria-describedby={undefined}
        // Escape while editing the title or the description closes that
        // field (its own handler), not the ticket.
        onEscapeKeyDown={(e) => {
          if ((e.target as HTMLElement | null)?.closest?.("[data-inline-edit]")) e.preventDefault();
        }}
      >
        <ExpandableDialogChrome
          isExpanded={isExpanded}
          onToggleExpanded={() => setIsExpanded((e) => !e)}
        />
        {canEditTicket && (
          <button
            type="button"
            onClick={() => {
              // Clicking it again while editing saves if the title or the
              // description changed, and cancels if nothing did.
              if (editDraft) {
                if (ticketEditChanged(issue, editDraft)) void saveEdit();
                else cancelEdit();
                return;
              }
              // The description's editor and its Save and Cancel are there.
              setActiveTab("description");
              setEditDraft({ title: issue.title, description: issue.description ?? "" });
            }}
            disabled={savingEdit}
            aria-busy={savingEdit}
            aria-pressed={editDraft !== null}
            className={cn(
              "absolute right-10 top-4 lg:right-16 transition-colors",
              editDraft ? "text-primary" : "text-muted-foreground hover:text-primary",
            )}
            aria-label={pencilLabel}
            title={pencilLabel}
          >
            {/* A spinner while saving (Save, Enter or the pencil itself). */}
            {savingEdit ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Pencil className="h-4 w-4" />
            )}
          </button>
        )}
        {shareSlug && (
          <button
            type="button"
            onClick={handleCopyLink}
            className={cn(
              "absolute top-4 text-muted-foreground hover:text-primary transition-colors",
              canEditTicket ? "right-16 lg:right-[5.5rem]" : "right-10 lg:right-16",
            )}
            aria-label="Copy link to this ticket"
            title="Copy link"
          >
            <Link2 className="h-4 w-4" />
          </button>
        )}

        {/* Left-aligned at every width — only the tab bar below is meant to
            center on mobile; DialogHeader's own base classes default to
            text-center below sm, which this overrides. */}
        <DialogHeader className="pt-4 pr-20 lg:pr-28 flex-shrink-0 text-left">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              {issue.labels?.nodes?.map((l) => (
                <LabelPill key={l.id} label={l} iconOnly />
              ))}
              <span className="smalltext font-mono text-muted-foreground">
                {issue.branchName.slice(0, 7).toUpperCase()}
              </span>
              {canEditPriority ? (
                <IssuePriorityPicker
                  currentLabel={currentPriorityLabel}
                  saving={changingPriority}
                  onChange={handleChangePriority}
                />
              ) : (
                <Badge
                  variant="outline"
                  className={`smalltext ${
                    priorityColors[
                      currentPriorityLabel as keyof typeof priorityColors
                    ]
                  }`}
                >
                  {currentPriorityLabel}
                </Badge>
              )}
              {canEditStatus ? (
                <IssueStatusPicker
                  currentState={currentStateName}
                  saving={advancing}
                  onChange={handleAdvanceState}
                />
              ) : (
                <Badge
                  variant="secondary"
                  className={`smalltext ${
                    statusColors[currentStateName as keyof typeof statusColors]
                  }`}
                >
                  {currentStateName}
                </Badge>
              )}
              {/* Cycle and release, next to status (SPA-758). The release is
                  anyone's to change, like priority (SPA-756). */}
              <IssueCyclePicker issue={issue} canEdit={canEditStatus} save={saveField} />
              <IssueMilestonePicker issue={issue} canEdit={canEditPriority} save={saveField} />
            </div>
            {/* Hidden only visually on the phone's Chat tab: screen readers
                still announce the dialog by its title. A field while editing. */}
            <DialogTitle
              className={cn("text-base font-semibold leading-snug", compactChatHeader && "max-sm:sr-only")}
            >
              {editDraft ? (
                <IssueTitleField
                  value={editDraft.title}
                  onChange={(title) => setEditDraft((d) => d && { ...d, title })}
                  onSave={() => void saveEdit()}
                  onCancel={cancelEdit}
                  disabled={savingEdit}
                />
              ) : (
                issue.title
              )}
            </DialogTitle>
            {origin.requestedBy !== undefined && (
              <p className={cn("smalltext italic text-muted-foreground", compactChatHeader && "max-sm:hidden")}>
                {origin.requestedBy ? `Requested by ${origin.requestedBy.name}` : "Created by Spark & Co"}
                {origin.createdAt &&
                  ` on ${formatRequestedDate(origin.createdAt)}`}
              </p>
            )}

            {/* Guided stage transitions — visible on every tab (not just
                Description) and to every role, since anyone reviewing the
                ticket may need to act on it. Hidden entirely outside
                Business Review/UAT, per the two states this covers. The
                button stays available even with open questions — the
                unanswered-question warning lives on the Decisions tab
                itself now (see the orange X next to its label below). */}
            {currentStateName === "Business Review" && (
              <div className={cn("pt-3", compactChatHeader && "max-sm:hidden")}>
                <Button
                  size="sm"
                  variant="success"
                  className="smalltext"
                  disabled={advancing}
                  onClick={() => handleAdvanceState("Development")}
                >
                  <Check className="h-3.5 w-3.5 mr-1.5" />
                  {advancing ? "Updating…" : "Complete Review"}
                </Button>
              </div>
            )}

            {currentStateName === "UAT" && (
              // -mr-20 cancels DialogHeader's pr-20 (reserved for the edit/
              // expand/close icons up in the top-right corner, irrelevant by
              // this row) below sm, so the two buttons reach the same right
              // margin as everything else instead of stopping short of it.
              <div className={cn("flex gap-2 pt-3 -mr-20 sm:mr-0", compactChatHeader && "max-sm:hidden")}>
                <Button
                  size="sm"
                  variant="success"
                  className="smalltext flex-1 sm:flex-none"
                  disabled={advancing}
                  onClick={() => handleAdvanceState("Approved")}
                >
                  <Check className="h-3.5 w-3.5 mr-1.5" />
                  {advancing ? "Updating…" : "Approved"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="smalltext flex-1 sm:flex-none"
                  disabled={advancing}
                  onClick={() => handleAdvanceState("QA")}
                >
                  <RotateCcw className="h-3 w-3 mr-1.5" />
                  {advancing ? "Updating…" : "Fixes Required"}
                </Button>
              </div>
            )}
          </div>
        </DialogHeader>

        {/* Tab bar + panels bleed past DialogContent's own padding to sit
            flush with the dialog's edges, wraps to a second row on narrow
            screens instead of overflowing/scrolling horizontally. */}
        <div className="-mx-6 -mb-6 mt-4 flex flex-1 flex-col overflow-hidden border-t border-border">
        <div className="flex flex-wrap justify-center sm:justify-start gap-x-5 gap-y-0.5 border-b border-border px-5 pt-3 flex-shrink-0">
          <TabButton
            label="Description"
            tab="description"
            activeTab={activeTab}
            onClick={() => setActiveTab("description")}
          />
          <TabButton
            label="Chat"
            tab="chat"
            activeTab={activeTab}
            onClick={() => setActiveTab("chat")}
            unseen={isTabUnseen("chat")}
          />
          <TabButton
            label="Tests"
            tab="tests"
            activeTab={activeTab}
            onClick={() => setActiveTab("tests")}
            unseen={isTabUnseen("tests")}
            badge={executions.length}
          />
          {/* Bug issues have exactly 5 tabs (no Design) — on narrow screens
              that wraps naturally as 4+1, an awkward lone tab on its own
              row. Forcing the break here instead makes it 3+2. */}
          {isBugIssue && <div className="basis-full sm:hidden" />}
          <TabButton
            label="Clarifications"
            tab="decisions"
            activeTab={activeTab}
            onClick={() => setActiveTab("decisions")}
            unseen={isTabUnseen("decisions")}
            badge={decisions.length}
            warning={unansweredDecisionsCount > 0}
          />
          {!isBugIssue && (
            <TabButton
              label="Design"
              tab="design"
              activeTab={activeTab}
              onClick={() => setActiveTab("design")}
              unseen={isTabUnseen("design")}
            />
          )}
          <TabButton
            label="Demo"
            tab="demo"
            activeTab={activeTab}
            onClick={() => setActiveTab("demo")}
            unseen={isTabUnseen("demo")}
          />
        </div>

        {activeTab === "description" && (
          <DescriptionTab
            issue={issue}
            edit={
              editDraft && {
                description: editDraft.description,
                onChange: (description) => setEditDraft((d) => d && { ...d, description }),
                onSave: () => void saveEdit(),
                onCancel: cancelEdit,
                saving: savingEdit,
              }
            }
          />
        )}

        {activeTab === "chat" && (
          // No minimum height on phones: with the keyboard open the visible
          // area is ~350px, and a fixed 320px plus the header pushed the
          // message input under the keyboard (the dialog clips what
          // overflows). The message list shrinks and scrolls instead.
          <div className="flex-1 flex flex-col overflow-hidden min-h-0 sm:min-h-[320px]">
            <IssueChatTab issueId={issue.id} issueTitle={issue.title} slug={slug} />
          </div>
        )}

        {activeTab === "decisions" && (
          <DecisionsTab
            issue={issue}
            slug={slug}
            ownerEmail={profile?.email}
            canAnswer={canAnswer}
            canAsk={canAsk}
            canDelete={canDeleteDecision}
            decisions={decisions}
            setDecisions={setDecisions}
            loadingDecisions={loadingDecisions}
          />
        )}

        {activeTab === "tests" && (
          <TestsTab
            issue={issue}
            projectSlug={slug}
            userEmail={profile?.email}
            canAnswer={canAnswer}
            canRecordQaEvidence={canRecordQaEvidence}
            canRecordUatResult={canRecordUatResult}
            role={role}
            currentStateName={currentStateName}
            executions={executions}
            setExecutions={setExecutions}
            loadingExecutions={loadingExecutions}
          />
        )}

        {activeTab === "design" && !isBugIssue && (
          <DesignTab issue={issue} slug={slug ?? (issue as any)._project} />
        )}

        {activeTab === "demo" && (
          <DemoTab issue={issue} slug={slug ?? (issue as any)._project} />
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
