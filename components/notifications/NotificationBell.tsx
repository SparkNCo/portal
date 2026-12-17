"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { toast } from "sonner";
import {
  Bell,
  CheckCheck,
  Loader2,
  MessageCircle,
  AtSign,
  CornerUpLeft,
  MessageSquare,
  Video,
  HelpCircle,
  Palette,
  FileEdit,
  FileText,
  FileCheck2,
  FileX,
  ArrowRightLeft,
  Rocket,
  Undo2,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { cn, safeDecodeURIComponent } from "@/lib/utils";
import { resolveChatRouteSlug } from "@/lib/chat-links";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { fetchChatProjectSlugs, fetchNotificationsPage, useNotifications, type Notification } from "./useNotifications";

// The ticket wants each item to show action, object, user and created
// time as distinct fields, not a single canned sentence — "<user> <action
// phrase> <object>", then the time on its own line below.
const ACTION_PHRASES: Record<string, string> = {
  chat_message: "sent a message",
  chat_mention: "mentioned you",
  chat_reply: "replied to you",
  decision_requested: "asked a question",
  decision_answered: "answered a decision",
  demo_uploaded: "uploaded a demo",
  demo_comment_added: "left feedback on a demo",
  demo_comment_edited: "edited their feedback on a demo",
  design_resource_added: "added a design resource",
  requirement_update_added: "posted a requirement update",
  document_request_created: "requested a document",
  document_request_claimed: "is working on the document request",
  document_request_released: "unassigned the document request",
  document_request_completed: "delivered the document request",
  document_shared: "shared a document with you",
  status_changed: "changed the status",
  release_approved: "approved",
  release_approval_removed: "removed the approval of",
};

// Notifications whose preview is something someone wrote, shown under the
// line itself. (Others' previews are a title or "from QA to UAT", already
// part of the line or not worth repeating.)
const MESSAGE_ACTIONS = new Set([
  "chat_message",
  "chat_mention",
  "chat_reply",
  "decision_requested",
  "decision_answered",
  "demo_comment_added",
  "demo_comment_edited",
  // "Deploy on Dec 20".
  "release_approved",
]);

// Status changes carry the from/to in the preview ("from QA to UAT").
function actionPhraseFor(event: { action: string; preview: string | null }): string {
  const phrase = ACTION_PHRASES[event.action] ?? event.action;
  return event.action === "status_changed" && event.preview ? `${phrase} ${event.preview}` : phrase;
}

// A chat message or an @mention in one — both belong to a chat (object_id)
// and open it.
function isChatType(objectType: string): boolean {
  return objectType === "chat" || objectType === "chat_mention";
}

const OBJECT_TYPE_LABELS: Record<string, string> = {
  chat: "in a chat",
  chat_mention: "in a chat",
  issue_decision: "on a decision",
  demo: "on a demo",
  demo_comment: "on a demo",
  design_resource: "on a design resource",
  document_request: "a document",
};

// Prefer the human-readable ticket code ("on SPA-123") when there is one.
// Otherwise, prefer the object's own title when notifyProject set one (chat
// and document_request both do — see object_title on portal.events),
// falling back to the generic object-type label only when neither is
// available (e.g. a direct chat with no title, or an older event from
// before object_title existed).
function formatObject(event: { object_type: string; issue_code: string | null; object_title: string | null }): string {
  if (event.issue_code) return `on ${event.issue_code}`;
  if (event.object_title) return isChatType(event.object_type) ? `in ${event.object_title}` : `"${event.object_title}"`;
  return OBJECT_TYPE_LABELS[event.object_type] ?? "";
}

const ACTION_ICONS: Record<string, typeof MessageCircle> = {
  chat_message: MessageCircle,
  chat_mention: AtSign,
  chat_reply: CornerUpLeft,
  decision_requested: HelpCircle,
  decision_answered: HelpCircle,
  demo_uploaded: Video,
  demo_comment_added: MessageSquare,
  demo_comment_edited: MessageSquare,
  design_resource_added: Palette,
  requirement_update_added: FileEdit,
  document_request_created: FileText,
  document_request_claimed: FileText,
  document_request_released: FileX,
  document_request_completed: FileCheck2,
  document_shared: FileText,
  status_changed: ArrowRightLeft,
  release_approved: Rocket,
  release_approval_removed: Undo2,
};

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

// Admins and developers have no slug of their own, so for them a chat link
// first goes to the old /admin/chats or /dev/chat route, which redirects to
// the chat's own /{slug}/chat (components/chat/chat-route-redirect.tsx).
// handleOpen resolves that slug directly where it can and skips the hop.
// `notifications.link` is a role-agnostic best-effort page (see
// 20260921150000_create_notifications.sql's notify_chat_message trigger and
// supabase/functions/utils/notify.ts) — this resolves it to the actual
// role-prefixed inbox route at click time, since only the frontend reliably
// knows the viewer's role and (for a customer/stakeholder) their own slug.
// For chat, `object_id` is the chat_id, appended as `?chatId=` so
// Realtime/ChatLayout.tsx's deep-link effect opens that exact conversation
// instead of just landing on the inbox.
function resolveChatBasePath(role: string | undefined, ownSlug: string | undefined): string {
  if (role === "admin") return "/admin/chats";
  if (role === "developer") return "/dev/chat";
  if (ownSlug) return `/${ownSlug}/chat`;
  return "/chat";
}

// build/page.tsx reads `?issueId=`/`&tab=` and, once its issues have loaded,
// opens that issue's detail modal straight on the right tab — the notification wouldn't be worth much if it just
// dropped you on the dashboard to go find the ticket yourself.
const OBJECT_TYPE_TABS: Record<string, string> = {
  issue_decision: "decisions",
  demo: "demo",
  demo_comment: "demo",
  design_resource: "design",
};

// `event.link` is baked in server-side as `/${projectSlug}/build` or
// `/${projectSlug}/documents` (older ones of bugs: `/${projectSlug}/bugs`,
// which redirects to Build; see resolveIssueDashboardLink/resolveDocumentsLink in
// supabase/functions/utils/notify.ts). Every role, developers included, uses
// those /{slug} pages, so the link is used as-is; the sidebar's "Working on"
// dropdown follows the slug when a developer lands there.

function resolveLink(n: Notification, role: string | undefined, ownSlug: string | undefined): string {
  const { event } = n;
  if (isChatType(event.object_type)) {
    // CometChat chat events already carry their customer's /{slug}/chat page;
    // Realtime ones only have the generic "/chat" and are resolved here.
    if (event.link && event.link !== "/chat") return `${event.link}?chatId=${event.object_id}`;
    return `${resolveChatBasePath(role, ownSlug)}?chatId=${event.object_id}`;
  }
  if (!event.issue_id) return event.link;
  const base = event.link;
  const tab = OBJECT_TYPE_TABS[event.object_type];
  const tabParam = tab ? `&tab=${tab}` : "";
  return `${base}?issueId=${event.issue_id}${tabParam}`;
}

// The bell's popover is light (bg-popover), the "See all" modal sits on the
// dark page background — `onDark` swaps the text to the light card color so
// it doesn't end up black-on-black there.
function NotificationItem({
  notification,
  onOpen,
  onDark = false,
}: {
  readonly notification: Notification;
  readonly onOpen: (n: Notification) => void;
  readonly onDark?: boolean;
}) {
  const { event } = notification;
  const textColor = onDark ? "text-card" : "text-popover-foreground";
  const mutedTextColor = onDark ? "text-card/70" : "text-popover-foreground/70";
  const actionPhrase = actionPhraseFor(event);
  const Icon = ACTION_ICONS[event.action] ?? MessageCircle;

  return (
    <button
      onClick={() => onOpen(notification)}
      className="group w-full text-left px-3 py-2.5 border-b last:border-b-0 transition-colors bg-accent/5"
    >
      <div className="flex items-start gap-2.5">
        {/* Centered on the line between the first and second rows of text
            (smalltext rows are 26px: 16px × leading-relaxed; 26 − 16/2 = 18). */}
        <Icon className={`h-4 w-4 mt-[18px] ${mutedTextColor} flex-shrink-0`} />
        <div className="min-w-0 flex-1">
          <p className={`smalltext ${textColor} group-hover:text-primary`}>
            {/* The user and the ticket code in bold, same size as the rest. */}
            <span className="font-bold">{event.actor_email ?? "Someone"}</span> {actionPhrase}{" "}
            {event.issue_code ? (
              <>
                on <span className="font-bold">{event.issue_code}</span>
              </>
            ) : (
              formatObject(event)
            )}
          </p>
          {/* What was written (a chat message, a question, a decision, demo
              feedback), quoted, two lines at most. */}
          {event.preview && MESSAGE_ACTIONS.has(event.action) && (
            <p className={`smalltext mt-1 line-clamp-2 border-l-2 border-primary/40 pl-2 italic ${mutedTextColor}`}>
              {event.preview}
            </p>
          )}
          {/* Only the message turns orange on hover; the icon and time stay muted. */}
          <p className={`smalltext ${mutedTextColor} mt-0.5`}>
            {formatRelativeTime(notification.created_at)}
          </p>
        </div>
      </div>
    </button>
  );
}

// Everything a user might type to find a notification: who, what, where,
// and the message preview itself.
function searchableText(n: Notification): string {
  const { event } = n;
  const actionPhrase = actionPhraseFor(event);
  return [event.actor_email, actionPhrase, formatObject(event), event.issue_code, event.object_title, event.preview]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

// The "See all" modal's type filter: the actions grouped the way people
// think of them, rather than one option per action. Order = dropdown order.
const NOTIFICATION_CATEGORIES: { key: string; label: string; actions: string[] }[] = [
  { key: "chat", label: "Chat", actions: ["chat_message", "chat_mention", "chat_reply"] },
  { key: "decisions", label: "Decisions", actions: ["decision_requested", "decision_answered"] },
  { key: "demos", label: "Demos", actions: ["demo_uploaded", "demo_comment_added", "demo_comment_edited"] },
  { key: "design", label: "Design", actions: ["design_resource_added"] },
  { key: "requirements", label: "Requirements", actions: ["requirement_update_added"] },
  {
    key: "documents",
    label: "Documents",
    actions: [
      "document_request_created",
      "document_request_claimed",
      "document_request_released",
      "document_request_completed",
      "document_shared",
    ],
  },
  { key: "status", label: "Status changes", actions: ["status_changed"] },
];
const OTHER_CATEGORY = { key: "other", label: "Other" };
const ALL_TYPES = "__all__";

// An action this list doesn't know yet (a new notification type) is "Other".
function categoryOf(action: string): string {
  return NOTIFICATION_CATEGORIES.find((c) => c.actions.includes(action))?.key ?? OTHER_CATEGORY.key;
}

// The "See all" modal's list, grouped under date headers (newest first), so
// it's clear at a glance how recent each one is. Only groups with
// notifications are shown.
const DATE_GROUPS = ["Today", "Yesterday", "Last 7 days", "Last 30 days", "Older"] as const;
type DateGroup = (typeof DATE_GROUPS)[number];

function dateGroupOf(iso: string, now: Date): DateGroup {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 24 * 60 * 60 * 1000;
  const t = new Date(iso).getTime();
  if (t >= startOfToday) return "Today";
  if (t >= startOfToday - day) return "Yesterday";
  if (t >= startOfToday - 6 * day) return "Last 7 days";
  if (t >= startOfToday - 29 * day) return "Last 30 days";
  return "Older";
}

function groupByDate(list: Notification[]): { group: DateGroup; items: Notification[] }[] {
  const now = new Date();
  const byGroup = new Map<DateGroup, Notification[]>();
  for (const n of list) {
    const group = dateGroupOf(n.created_at, now);
    byGroup.set(group, [...(byGroup.get(group) ?? []), n]);
  }
  return DATE_GROUPS.filter((g) => byGroup.has(g)).map((group) => ({ group, items: byGroup.get(group)! }));
}

// The "See all" modal's time filter: how far back to look, on top of the
// date headers. "Today" starts at midnight, like the "Today" header; the
// others count whole days back from today. Applied by the query itself, so
// paging only goes through that range.
const ANY_TIME = "__any__";
const TIME_RANGES = [
  { key: "today", label: "Today", days: 0 },
  { key: "7d", label: "Last 7 days", days: 6 },
  { key: "30d", label: "Last 30 days", days: 29 },
  { key: "90d", label: "Last 90 days", days: 89 },
] as const;

function timeRangeStart(rangeKey: string, now: Date): string | null {
  const range = TIME_RANGES.find((r) => r.key === rangeKey);
  if (!range) {
    return null;
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return new Date(startOfToday - range.days * 24 * 60 * 60 * 1000).toISOString();
}

// Same list (and cache key) as the admin sidebar's Initiative dropdown.
type CustomerSummary = { clientName: string | null; linear_slug: string | null };

const ALL_CUSTOMERS = "__all__";
// First path segments of event links that aren't a customer slug.
const NON_CUSTOMER_SEGMENTS = new Set(["admin", "dev", "chat"]);

// The customer a slug names, when it's one of `customers`: event links carry
// the route slug (clientName lowercased), chats sometimes the linear_slug.
function findCustomer(slug: string, customers: CustomerSummary[]): CustomerSummary | undefined {
  return customers.find((c) => c.clientName?.toLowerCase() === slug || c.linear_slug?.toLowerCase() === slug);
}

// Which customer a notification belongs to, as one key per customer: the
// first segment of its link ("/{slug}/build" etc., see
// supabase/functions/utils/notify.ts), or for chats the chat's own
// project_slug, mapped to that customer's clientName (lowercased) so the
// same customer never shows up twice in the filter (once by route slug, once
// by linear_slug). Null for direct chats with no project — an empty
// project_slug counts as none, since an empty key breaks the dropdown.
function customerKeyOf(
  n: Notification,
  chatSlugs: Record<string, string | null>,
  customers: CustomerSummary[],
): string | null {
  const { event } = n;
  let slug: string | null;
  if (isChatType(event.object_type)) {
    slug = chatSlugs[event.object_id]?.trim().toLowerCase() || null;
  } else {
    const segment = (event.link ?? "").split("?")[0]?.split("/").find(Boolean);
    slug = segment && !NON_CUSTOMER_SEGMENTS.has(segment) ? safeDecodeURIComponent(segment).trim().toLowerCase() || null : null;
  }
  if (!slug) return null;
  return findCustomer(slug, customers)?.clientName?.toLowerCase() || slug;
}

// The customer's name for a key, or the key itself when it isn't a known one.
function customerLabel(key: string, customers: CustomerSummary[]): string {
  const match = findCustomer(key, customers);
  return match?.clientName || match?.linear_slug || key;
}

// The bell only ever holds PAGE_SIZE (3) notifications — this lists every
// unread one, fetched fresh each time it opens, with a client-side search,
// a filter by type (chat, decisions, demos…) and a "Seen" tab to find one
// already opened. Admins get notifications from every customer at once, so
// they also get a customer filter.
type NotificationsTab = "unread" | "seen";

function AllNotificationsModal({
  open,
  onOpenChange,
  onOpen,
  onMarkAllRead,
  isAdmin,
  startTab = "unread",
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpen: (n: Notification) => void;
  // Resolves to whether it was saved.
  readonly onMarkAllRead: () => Promise<boolean>;
  readonly isAdmin: boolean;
  // Tab the modal opens on; "seen" when there's nothing unread.
  readonly startTab?: NotificationsTab;
}) {
  const [all, setAll] = useState<Notification[]>([]);
  const [chatSlugs, setChatSlugs] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  // Infinite scroll: more pages to load, one loading now, and whether the
  // end of the list is on screen (then the next page loads).
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // Rows fetched so far, where the next page starts (not the list's length:
  // a page can bring ones already listed, or one can leave the list).
  const fetchedCount = useRef(0);
  const [markingAll, setMarkingAll] = useState(false);
  const [query, setQuery] = useState("");
  const [customerFilter, setCustomerFilter] = useState(ALL_CUSTOMERS);
  const [typeFilter, setTypeFilter] = useState(ALL_TYPES);
  const [timeFilter, setTimeFilter] = useState(ANY_TIME);
  const [tab, setTab] = useState<NotificationsTab>(startTab);
  // Wider and taller (lg up), like the ticket modal's expand button.
  const [expanded, setExpanded] = useState(false);

  // Reset on close, so reopening always starts clean on `startTab`
  // (resetting on open instead would first fetch the stale tab, then refetch).
  useEffect(() => {
    if (open) return;
    setTab(startTab);
    setQuery("");
    setExpanded(false);
  }, [open, startTab]);

  const { data: customers = [] } = useQuery<CustomerSummary[]>({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`, {
        headers: API_JSON_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json();
    },
    enabled: isAdmin && open,
  });

  // Filters start clear on opening and on switching tab.
  useEffect(() => {
    if (!open) return;
    setCustomerFilter(ALL_CUSTOMERS);
    setTypeFilter(ALL_TYPES);
    setTimeFilter(ANY_TIME);
  }, [open, tab]);

  // Chat notifications' customers (admins' customer filter), for a page.
  const chatSlugsFor = async (rows: Notification[]) => {
    const chatIds = isAdmin ? rows.filter((n) => isChatType(n.event.object_type)).map((n) => n.event.object_id) : [];
    return fetchChatProjectSlugs([...new Set(chatIds)]);
  };

  // The first page, again when the tab or the time range changes.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setHasMore(false);
    const load = async () => {
      const page = await fetchNotificationsPage(tab === "seen", 0, timeRangeStart(timeFilter, new Date()));
      const slugs = await chatSlugsFor(page.rows);
      if (cancelled) return;
      setAll(page.rows);
      fetchedCount.current = page.rows.length;
      setChatSlugs(slugs);
      setHasMore(page.hasMore);
      setLoading(false);
      scrollRef.current?.scrollTo({ top: 0 });
    };
    // Never rejects: the fetches log their errors and come back empty.
    void load();
    return () => {
      cancelled = true;
    };
    // chatSlugsFor only reads isAdmin, already listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isAdmin, tab, timeFilter]);

  // Whether the end of the list is on screen.
  useEffect(() => {
    const end = endRef.current;
    if (!open || !end) return;
    const observer = new IntersectionObserver(([entry]) => setAtEnd(!!entry?.isIntersecting), {
      root: scrollRef.current,
      rootMargin: "200px",
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [open, loading]);

  // The next page while the end is on screen. Also when filters leave few
  // (or no) matches among those loaded: it keeps loading until the list
  // fills past the end or there's nothing more. `listVersion` drops a page
  // that comes back after the tab or time range changed.
  const loadingMoreRef = useRef(false);
  const listVersion = useRef(0);
  useEffect(() => {
    listVersion.current += 1;
  }, [open, tab, timeFilter]);
  useEffect(() => {
    if (!open || loading || !hasMore || !atEnd || loadingMoreRef.current) return;
    const version = listVersion.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const loadMore = async () => {
      const page = await fetchNotificationsPage(tab === "seen", fetchedCount.current, timeRangeStart(timeFilter, new Date()));
      const slugs = await chatSlugsFor(page.rows);
      loadingMoreRef.current = false;
      setLoadingMore(false);
      if (version !== listVersion.current) return;
      fetchedCount.current += page.rows.length;
      // A notification that came in meanwhile shifts the pages by one:
      // skip what's already listed.
      setAll((prev) => {
        const listed = new Set(prev.map((n) => n.id));
        return [...prev, ...page.rows.filter((n) => !listed.has(n.id))];
      });
      setChatSlugs((prev) => ({ ...prev, ...slugs }));
      setHasMore(page.hasMore);
    };
    // Never rejects, as above.
    void loadMore();
    // chatSlugsFor only reads isAdmin; loadingMore re-runs it once a page is in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loading, loadingMore, hasMore, atEnd, tab, timeFilter]);

  // One option per customer that actually has notifications here, by name.
  // Every notification belongs to a customer; the few old ones without one
  // aren't worth an option of their own (they still show under "All customers").
  const customerOptions = useMemo(() => {
    if (!isAdmin) return [];
    const keys = new Set(
      all.map((n) => customerKeyOf(n, chatSlugs, customers)).filter((key): key is string => key !== null),
    );
    return [...keys]
      .map((key) => ({ key, label: customerLabel(key, customers) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [all, chatSlugs, customers, isAdmin]);

  // One option per type that actually has notifications here, in the
  // categories' own order ("Other" last).
  const typeOptions = useMemo(() => {
    const present = new Set(all.map((n) => categoryOf(n.event.action)));
    return [...NOTIFICATION_CATEGORIES, OTHER_CATEGORY].filter((c) => present.has(c.key));
  }, [all]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((n) => {
      if (customerFilter !== ALL_CUSTOMERS && customerKeyOf(n, chatSlugs, customers) !== customerFilter) {
        return false;
      }
      if (typeFilter !== ALL_TYPES && categoryOf(n.event.action) !== typeFilter) return false;
      return !q || searchableText(n).includes(q);
    });
  }, [all, chatSlugs, customers, query, customerFilter, typeFilter]);

  const isFiltering =
    query.trim() !== "" || customerFilter !== ALL_CUSTOMERS || typeFilter !== ALL_TYPES || timeFilter !== ANY_TIME;
  const showCustomerFilter = isAdmin && customerOptions.length > 0;
  // Only worth a filter with more than one type to tell apart.
  const showTypeFilter = typeOptions.length > 1;
  // Always there once there's anything to filter (or a range is already on).
  const showTimeFilter = all.length > 0 || timeFilter !== ANY_TIME;
  const filterCount = [showCustomerFilter, showTypeFilter, showTimeFilter].filter(Boolean).length;

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    const saved = await onMarkAllRead();
    setMarkingAll(false);
    // Only the unread ones go: they may have switched to Seen meanwhile.
    if (saved) {
      setAll((prev) => prev.filter((n) => n.read));
      // None left unread to page through.
      if (tab === "unread") {
        setHasMore(false);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className={`flex flex-col gap-0 p-0 transition-all duration-200 max-sm:h-dvh max-sm:max-w-none ${
          expanded ? "h-[80vh] max-w-xl lg:h-[92vh] lg:max-w-5xl" : "h-[80vh] max-w-xl"
        }`}
      >
        {/* Same place and icons as the ticket modal's expand button
            (ExpandableDialogChrome): next to the close X, lg up, where
            there's room to grow. Inline here since that component expects
            the dialog's default padding. */}
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="hidden lg:inline-flex absolute right-10 top-4 text-muted-foreground hover:text-foreground transition-colors"
          aria-label={expanded ? "Shrink modal" : "Expand modal"}
          title={expanded ? "Shrink" : "Expand"}
        >
          {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        <div className="flex-shrink-0 border-b px-4 pt-4 pb-3 pr-12 lg:pr-20">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-lg font-semibold">
              All notifications
              {!loading && (
                <span className="ml-2 smalltext font-normal text-card/70">
                  {all.length} {tab === "seen" ? "seen" : "unread"}
                </span>
              )}
            </DialogTitle>
            {/* Every unread one, whatever the search and filters show. Just
                the icon on phones, where the title takes the row. */}
            {tab === "unread" && !loading && all.length > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                aria-label="Mark all as read"
                title={isFiltering ? "Mark all as read (every unread one, not just these)" : "Mark all as read"}
                className="inline-flex flex-shrink-0 items-center gap-1.5 smalltext font-medium text-card/70 hover:text-primary transition-colors disabled:opacity-50"
              >
                {markingAll ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCheck className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="max-sm:hidden">Mark all as read</span>
              </button>
            )}
          </div>
          {/* Every role: Unread, or Seen to find one they already opened. */}
          <div role="tablist" aria-label="Notification status" className="mt-3 -mb-3 flex gap-4">
              {(["unread", "seen"] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={`border-b-2 pb-2 smalltext font-medium capitalize transition-colors ${
                    tab === t ? "border-primary text-primary" : "border-transparent text-card/70 hover:text-primary"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
        </div>
        {/* Search on its own row, the filters side by side below it, so
            neither gets squeezed out next to the search box. */}
        <div className="flex flex-shrink-0 flex-col gap-2 border-b px-4 py-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notifications…"
              aria-label="Search notifications"
              className="pl-9 focus-visible:ring-0 focus-visible:border-primary"
            />
          </div>
          {filterCount > 0 && (
          <div className={cn("grid grid-cols-1 gap-2", filterCount === 2 && "sm:grid-cols-2", filterCount === 3 && "sm:grid-cols-3")}>
          {showCustomerFilter && (
            <Select value={customerFilter} onValueChange={setCustomerFilter}>
              <SelectTrigger
                className="h-9 smalltext focus:ring-0 focus-visible:border-primary"
                aria-label="Filter by customer"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_CUSTOMERS}>All customers</SelectItem>
                {customerOptions.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {showTypeFilter && (
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger
                className="h-9 smalltext focus:ring-0 focus-visible:border-primary"
                aria-label="Filter by type"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_TYPES}>All types</SelectItem>
                {typeOptions.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {showTimeFilter && (
            <Select value={timeFilter} onValueChange={setTimeFilter}>
              <SelectTrigger
                className="h-9 smalltext focus:ring-0 focus-visible:border-primary"
                aria-label="Filter by time"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY_TIME}>Any time</SelectItem>
                {TIME_RANGES.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          </div>
          )}
        </div>
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          {loading && <div className="px-3 py-6 text-center smalltext text-muted-foreground">Loading…</div>}
          {!loading && filtered.length === 0 && !hasMore && (
            <div className="px-3 py-6 text-center smalltext text-muted-foreground">
              {isFiltering
                ? "No notifications match your filters."
                : tab === "seen"
                  ? "No seen notifications."
                  : "No unread notifications."}
            </div>
          )}
          {!loading &&
            groupByDate(filtered).map(({ group, items }) => (
              <section key={group} aria-label={group}>
                {/* Stays at the top while its group scrolls under it. */}
                <h3 className="sticky top-0 z-10 border-b bg-background px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-card/60">
                  {group}
                  <span className="ml-2 font-normal normal-case tracking-normal text-card/40">{items.length}</span>
                </h3>
                {items.map((n) => (
                  <NotificationItem key={n.id} notification={n} onOpen={onOpen} onDark />
                ))}
              </section>
            ))}
          {/* The end of the list: once on screen, the next page loads. */}
          {!loading && (
            <div ref={endRef} className="px-3 py-4 text-center smalltext text-muted-foreground" aria-live="polite">
              {hasMore ? "Loading more…" : ""}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Below Tailwind's `sm` breakpoint a 384px popover anchored to the header
// bell barely fits and its list is capped at max-h-96 — there the panel
// takes over the whole screen instead, with its own close button.
function useIsSmallScreen(): boolean {
  const [isSmall, setIsSmall] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 639px)");
    setIsSmall(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsSmall(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isSmall;
}

export function NotificationBell() {
  const { profile } = useUser();
  const router = useRouter();
  // The URL's own `[slug]` segment (see context/CustomerSlugContext.tsx) —
  // whatever a customer is already correctly viewing right now. Preferred
  // over `profile.linear_slug` (customers.linear_slug joined server-side),
  // which is looked up independently and can disagree with it — e.g. mixed
  // casing or a stale value (see 20260921190000-era linear_slug fixes). A
  // wrong slug here doesn't just 404: it becomes the new `[slug]` segment
  // for the rest of the session, since sidebar links build off whatever's
  // currently in the URL — so this route/build page's fetches start failing
  // too. Falls back to profile.linear_slug only if the bell is somehow
  // rendered outside a `/[slug]/...` route.
  const customerSlug = useCustomerSlug();
  const { notifications, totalUnreadCount, loading, markAsRead, markAllAsRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [seeAllOpen, setSeeAllOpen] = useState(false);

  const handleOpen = async (n: Notification) => {
    // Already-read ones come from the modal's "Seen" tab — re-marking them
    // would make the realtime UPDATE handler decrement the unread count again.
    // Not awaited: it's dropped from the list at once; an error is logged.
    if (!n.read) void markAsRead(n.id);
    setOpen(false);
    setSeeAllOpen(false);

    const { event } = n;
    const needsChatSlug =
      isChatType(event.object_type) && (profile?.role === "admin" || profile?.role === "developer");
    const chatSlug = needsChatSlug ? await resolveChatRouteSlug(event.object_id, profile).catch(() => null) : null;
    router.push(
      chatSlug
        ? `/${chatSlug}/chat?chatId=${event.object_id}`
        : resolveLink(n, profile?.role, customerSlug ?? profile?.linear_slug),
    );
  };

  const handleMarkAllRead = async () => {
    const saved = await markAllAsRead();
    if (!saved) {
      toast.error("Couldn't mark notifications as read. Please try again.");
    }
    return saved;
  };

  const isSmallScreen = useIsSmallScreen();
  const hasNotifications = !loading && notifications.length > 0;
  const isAdmin = profile?.role === "admin";
  // Always "See all" — it's also the way into older, already seen
  // notifications (the modal's Seen tab), for every role.
  const showSeeAll = !loading;

  const openSeeAll = () => {
    setOpen(false);
    setSeeAllOpen(true);
  };

  const seeAllFooter = showSeeAll && (
    <button
      onClick={openSeeAll}
      className="w-full flex-shrink-0 border-t px-3 py-2 text-center smalltext font-medium text-primary hover:bg-accent/5"
    >
      {totalUnreadCount > 0 ? `See all (${totalUnreadCount})` : "See all"}
    </button>
  );

  const allNotificationsModal = (
    <AllNotificationsModal
      open={seeAllOpen}
      onOpenChange={setSeeAllOpen}
      onOpen={handleOpen}
      onMarkAllRead={handleMarkAllRead}
      isAdmin={isAdmin}
      startTab={totalUnreadCount === 0 ? "seen" : "unread"}
    />
  );

  const trigger = (
    <button
      aria-label={totalUnreadCount > 0 ? `Notifications, ${totalUnreadCount} unread` : "Notifications"}
      className="relative rounded-md p-1.5 text-muted-foreground hover:bg-background hover:text-primary"
    >
      <Bell className="h-5 w-5" />
      {totalUnreadCount > 0 && (
        <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-destructive" aria-hidden="true" />
      )}
    </button>
  );

  const markAllReadButton = (
    <button
      type="button"
      onClick={handleMarkAllRead}
      className="inline-flex items-center gap-1.5 smalltext text-popover-foreground/70 hover:text-primary"
    >
      <CheckCheck className="h-4 w-4" aria-hidden="true" />
      Mark all as read
    </button>
  );

  const list = (
    <>
      {loading && <div className="px-3 py-6 text-center smalltext text-muted-foreground">Loading…</div>}
      {!loading && notifications.length === 0 && (
        <div className="px-3 py-6 text-center smalltext text-muted-foreground">No unread notifications.</div>
      )}
      {!loading && notifications.map((n) => <NotificationItem key={n.id} notification={n} onOpen={handleOpen} />)}
    </>
  );

  if (isSmallScreen) {
    return (
      <>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogPortal>
            <DialogOverlay />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="fixed inset-0 z-50 flex flex-col bg-popover text-popover-foreground outline-none"
            >
              <div className="flex items-center justify-between gap-3 border-b px-4 h-14 flex-shrink-0">
                <div className="flex min-w-0 items-baseline gap-2">
                  <DialogTitle className="text-lg font-semibold">Notifications</DialogTitle>
                  {hasNotifications && (
                    <span className="smalltext text-popover-foreground/70">{totalUnreadCount} new</span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {hasNotifications && markAllReadButton}
                  <DialogClose
                    aria-label="Close notifications"
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-background hover:text-primary"
                  >
                    <X className="h-5 w-5" />
                  </DialogClose>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">{list}</div>
              {seeAllFooter}
            </DialogPrimitive.Content>
          </DialogPortal>
        </Dialog>
        {allNotificationsModal}
      </>
    );
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align="end" className="w-[28rem] max-w-[90vw] p-0">
          {hasNotifications && (
            <div className="flex items-center justify-between px-3 py-1.5 bg-accent/5">
              <span className="smalltext text-popover-foreground/70">{totalUnreadCount} new</span>
              {markAllReadButton}
            </div>
          )}
          <div className="max-h-96 overflow-y-auto">{list}</div>
          {seeAllFooter}
        </PopoverContent>
      </Popover>
      {allNotificationsModal}
    </>
  );
}
