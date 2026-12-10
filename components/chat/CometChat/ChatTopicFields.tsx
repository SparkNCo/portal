"use client";

import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDown, Compass, Loader2, Pencil, Target } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fetchIssues } from "@/app/[slug]/(portal)/dashboard/page";
import { fetchProjects } from "@/lib/issues-api";
import { API_HEADERS } from "@/lib/api-headers";
import { useReleases } from "@/hooks/use-releases";
import { cn, formatDay, getIssueCode } from "@/lib/utils";
import { CHAT_TOPIC_TYPES, type ChatTopic, type ChatTopicType } from "./chatTopics";

// One thing a chat can be about, in the second dropdown.
type TopicOption = { id: string; label: string; hint?: string };

// The initiative's documents, as the Documents page lists them for `ownerId`.
async function fetchDocumentOptions(ownerId: string, slug: string, viewerId?: string): Promise<TopicOption[]> {
  const params = new URLSearchParams({ user_id: ownerId, project_slug: slug });
  if (viewerId) {
    params.set("viewer_id", viewerId);
  }
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/storage?${params.toString()}`, {
    headers: API_HEADERS,
  });
  if (!res.ok) {
    throw new Error("Failed to fetch documents");
  }
  const { documents } = (await res.json()) as { documents?: { id: number | string; file_name: string; category?: string }[] };
  return (documents ?? []).map((d) => ({ id: String(d.id), label: d.file_name, hint: d.category ?? undefined }));
}

// The options for one kind of topic, loaded only once that kind is picked.
function useTopicOptions(type: ChatTopicType | "", slug: string | undefined, documentsOwnerId?: string, viewerId?: string) {
  const enabled = (kind: ChatTopicType) => type === kind && !!slug;

  const tickets = useQuery({
    queryKey: ["chat-modal-issues", slug],
    queryFn: () => fetchIssues(slug!),
    enabled: enabled("ticket"),
  });
  // The release cards' releases (the roadmap's), by number.
  const { releases, query: releasesQuery } = useReleases(type === "release" ? (slug ?? "") : "");
  const projects = useQuery({
    queryKey: ["chat-modal-projects", slug],
    queryFn: () => fetchProjects(slug!),
    enabled: enabled("project"),
  });
  const documents = useQuery({
    queryKey: ["chat-modal-documents", documentsOwnerId, slug, viewerId],
    queryFn: () => fetchDocumentOptions(documentsOwnerId!, slug!, viewerId),
    enabled: enabled("document") && !!documentsOwnerId,
  });

  return useMemo((): { options: TopicOption[]; loading: boolean } => {
    switch (type) {
      case "ticket":
        return {
          loading: tickets.isLoading,
          options: ((tickets.data ?? []) as { id: string; branchName: string; title: string }[])
            .filter((i) => i?.id)
            .map((i) => ({ id: i.id, label: i.title, hint: getIssueCode(i.branchName) })),
        };
      case "release":
        return {
          loading: releasesQuery.isLoading,
          options: releases.map((r) => ({
            id: r.number,
            label: `Release ${r.number}`,
            hint: [r.targetDate ? formatDay(r.targetDate) : "No date", r.milestoneNames.join(", ")].join(" · "),
          })),
        };
      case "project":
        return { loading: projects.isLoading, options: (projects.data ?? []).map((p) => ({ id: p.id, label: p.name })) };
      case "document":
        return { loading: documents.isLoading, options: documents.data ?? [] };
      default:
        return { loading: false, options: [] };
    }
  }, [type, tickets.data, tickets.isLoading, releases, releasesQuery.isLoading, projects.data, projects.isLoading, documents.data, documents.isLoading]);
}

// A General chat, by the name typed for it (see topicGuid).
const generalTopic = (name: string): ChatTopic => ({ type: "general", id: name.trim(), label: name.trim() || "General" });

// "What is this chat for?" and, for anything but General, which one (SPA-647).
// Both required: `onChange` gets the topic once it's complete, else null.
// General takes an optional name instead.
export function ChatTopicFields({
  slug,
  documentsOwnerId,
  viewerId,
  onChange,
  onSubmit,
}: Readonly<{
  // The initiative's slug; null until one is picked.
  slug?: string;
  // Whose document permissions list the documents (the customer).
  documentsOwnerId?: string;
  viewerId?: string;
  onChange: (topic: ChatTopic | null) => void;
  // Enter in the General chat's name: what the modal's main button does.
  onSubmit?: () => void;
}>) {
  const typeId = useId();
  const pickerId = useId();
  const [type, setType] = useState<ChatTopicType | "">("");
  const [picked, setPicked] = useState<TopicOption | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const nameId = useId();
  // A General chat's name; empty is the customer's one General chat.
  const [generalName, setGeneralName] = useState("");
  const { options, loading } = useTopicOptions(type, slug, documentsOwnerId, viewerId);
  const typeLabel = CHAT_TOPIC_TYPES.find((t) => t.type === type)?.label ?? "";

  function pickType(next: ChatTopicType) {
    setType(next);
    setPicked(null);
    onChange(next === "general" ? generalTopic(generalName) : null);
  }

  function nameGeneral(name: string) {
    setGeneralName(name);
    onChange(generalTopic(name));
  }

  function pickOption(option: TopicOption) {
    setPicked(option);
    setPickerOpen(false);
    if (type) {
      onChange({ type, id: option.id, label: option.label });
    }
  }

  let placeholder = `Search ${typeLabel.toLowerCase()}s…`;
  if (!slug) {
    placeholder = "Select an initiative first";
  }

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={typeId} className="flex items-center gap-1.5 smalltext font-medium text-foreground">
          <Compass className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          What is this chat for?
        </Label>
        <Select value={type} onValueChange={(v) => pickType(v as ChatTopicType)}>
          <SelectTrigger id={typeId} className="smalltext bg-secondary border-0" aria-required="true">
            <SelectValue placeholder="Choose one…" />
          </SelectTrigger>
          <SelectContent>
            {CHAT_TOPIC_TYPES.map((t) => (
              <SelectItem key={t.type} value={t.type}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {type === "general" && (
        <div className="space-y-1.5">
          <Label htmlFor={nameId} className="flex items-center gap-1.5 smalltext font-medium text-foreground">
            <Pencil className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Name
          </Label>
          <Input
            id={nameId}
            autoFocus
            maxLength={80}
            className="smalltext bg-secondary border-0"
            placeholder="General"
            value={generalName}
            onChange={(e) => nameGeneral(e.target.value)}
            onKeyDown={(e) => {
              // Not while an IME is still composing (the Enter picks a character).
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSubmit?.();
              }
            }}
            aria-describedby={`${nameId}-hint`}
          />
          <p id={`${nameId}-hint`} className="text-xs text-muted-foreground">
            Optional: empty, it&apos;s called General.
          </p>
        </div>
      )}

      {type && type !== "general" && (
        <div className="space-y-1.5">
          <Label htmlFor={pickerId} className="flex items-center gap-1.5 smalltext font-medium text-foreground">
            <Target className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            {typeLabel}
          </Label>
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                id={pickerId}
                type="button"
                variant="outline"
                disabled={!slug}
                aria-required="true"
                className="w-full justify-between smalltext bg-secondary border-0 font-normal"
              >
                <span className={cn("truncate", !picked && "text-muted-foreground")}>
                  {picked ? [picked.hint && type === "ticket" ? picked.hint : null, picked.label].filter(Boolean).join(" — ") : placeholder}
                </span>
                <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[28rem] max-w-[90vw] p-0" align="start">
              <Command>
                <CommandInput placeholder={`Search ${typeLabel.toLowerCase()}s…`} />
                <CommandList>
                  {loading && (
                    <div className="flex items-center gap-2 px-3 py-3 smalltext text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Loading…
                    </div>
                  )}
                  {!loading && (
                    <CommandEmpty className="py-3 px-3 smalltext text-muted-foreground">
                      No {typeLabel.toLowerCase()}s found.
                    </CommandEmpty>
                  )}
                  <CommandGroup>
                    {options.map((opt) => (
                      <CommandItem
                        key={opt.id}
                        value={`${opt.hint ?? ""} ${opt.label} ${opt.id}`}
                        onSelect={() => pickOption(opt)}
                        className="smalltext py-2"
                      >
                        {type === "ticket" && opt.hint && (
                          <span className="font-mono text-muted-foreground shrink-0 mr-2">{opt.hint}</span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{opt.label}</span>
                          {type !== "ticket" && opt.hint && (
                            <span className="block truncate text-muted-foreground">{opt.hint}</span>
                          )}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </>
  );
}
