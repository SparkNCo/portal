"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { useSelectedProject } from "@/lib/selected-project-context";
import { pickDeveloperProject } from "@/lib/developer-routes";
import { usePinnedPanelsOwnerId } from "@/hooks/use-pinned-panels";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import { useHiddenChats } from "@/hooks/use-user-layout";
import ChatSideBar from "./ChatSideBar";
import { useMarkOpenChatRead, useUnreadChats } from "../unread-chats";
import GroupChat from "./GroupChat";
import DirectChat from "./DirectChat";
import CreateChatModal, { type ChatIssueOption } from "./CreateChatModal";
import { useCometChat } from "./useCometChat";
import { findTopicGroup, getOrCreateIssueGroup, openTopicGroup } from "./getOrCreateIssueGroup";
import { type ChatTopic, existingChatMessage } from "./chatTopics";

type Group = ReturnType<typeof useCometChat>["groups"][number];


export type DirectChatEntry = { uid: string; title: string };

const OWN_PROVIDER = "cometchat";

type CustomerOption = { id: string; userName: string };
type InitiativeOption = { id: string; label: string };
type DeveloperAssignment = { customer_id: string; clientName?: string | null; customer_email?: string | null };
type Profile = ReturnType<typeof useUser>["profile"];

// Admin-only: lets the unscoped inbox be filtered down to one customer at
// a time (matched against each group's `customerId` metadata) rather than
// needing to know an email or dig through every project's chats.
function useCustomerOptions(isAdmin: boolean): CustomerOption[] {
  const { data: allUsers } = useQuery({
    queryKey: ["all-users-for-chat-filter"],
    queryFn: async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users`, {
        headers: API_JSON_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch users");
      return res.json() as Promise<{ id: string; userName?: string; role: string }[]>;
    },
    enabled: isAdmin,
  });
  return useMemo(
    () =>
      (allUsers ?? [])
        .filter((u) => u.role === "customer" && u.userName)
        .map((u) => ({ id: u.id, userName: u.userName! }))
        .sort((a, b) => a.userName.localeCompare(b.userName)),
    [allUsers],
  );
}

// Developer-only: which initiatives they're assigned to, for the "New
// Chat" initiative picker (admins reuse the customer options instead,
// since they can start a chat for any initiative).
function useDeveloperAssignments(developerId: string | undefined, isDeveloper: boolean) {
  const { data } = useQuery({
    queryKey: ["developer-initiatives-for-chat", developerId],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?developer=${developerId}`,
        { headers: API_JSON_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch assignments");
      return res.json() as Promise<DeveloperAssignment[]>;
    },
    enabled: isDeveloper && !!developerId,
  });
  return data;
}

// One option per assigned customer, by name.
function developerInitiativeOptions(assignments: DeveloperAssignment[] | undefined): InitiativeOption[] {
  const byId = new Map<string, string>();
  for (const a of assignments ?? []) {
    if (a.customer_id && !byId.has(a.customer_id)) {
      byId.set(a.customer_id, a.clientName ?? a.customer_email ?? a.customer_id);
    }
  }
  return Array.from(byId.entries())
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// The customer whose chats are listed: the one an admin filtered to, the
// developer's selected project, or none (customers/stakeholders only get
// their own chats anyway).
function groupCustomerFilterFor(
  isAdmin: boolean,
  isDeveloper: boolean,
  selectedCustomerId: string,
  selectedProjectCustomerId: string | null,
): string | null {
  if (isAdmin) return selectedCustomerId;
  if (isDeveloper) return selectedProjectCustomerId;
  return null;
}

// The groups in the sidebar: not removed by this user, and the filtered
// customer's when there's a filter.
function visibleGroupsOf(groups: Group[], hiddenIds: string[], customerFilter: string | null): Group[] {
  const hidden = new Set(hiddenIds);
  return groups.filter((g) => {
    if (hidden.has(g.getGuid())) return false;
    const groupCustomerId = (g.getMetadata() as { customerId?: string } | undefined)?.customerId;
    return !customerFilter || groupCustomerId === customerFilter;
  });
}

// New Chat's initiative, when it can't be changed: the developer's selected
// project, or the customer an admin is viewing.
function lockedInitiativeIdFor(opts: {
  isDeveloper: boolean;
  isAdmin: boolean;
  customerSlug: string | null | undefined;
  customerId: string | undefined;
  selectedProjectCustomerId: string | null;
}): string | undefined {
  if (opts.isDeveloper) return opts.selectedProjectCustomerId ?? undefined;
  if (opts.isAdmin && opts.customerSlug) return opts.customerId;
  return undefined;
}

// The picked initiative uses another chat provider than this one.
function usesOtherProvider(initiativeId: string | undefined, customerSystemsById: Map<string, string> | undefined) {
  if (!initiativeId || !customerSystemsById) return false;
  return (customerSystemsById.get(initiativeId) ?? "cometchat") !== OWN_PROVIDER;
}

// Makes (or finds) the chat New Chat asked for: a topic's chat, a ticket's
// chat, or a plain support group. Null when it couldn't.
async function makeChat(
  request: { title: string; initiativeId?: string; issue?: ChatIssueOption; topic?: ChatTopic },
  deps: {
    profile: Profile;
    projectSlug: string | undefined;
    customerId: string | undefined;
    initiativeOptions: InitiativeOption[];
    openTopicChat: (topic: ChatTopic, initiativeId?: string) => Promise<Group | null>;
    createSupportGroup: ReturnType<typeof useCometChat>["createSupportGroup"];
  },
): Promise<Group | null> {
  const { title, initiativeId, issue, topic } = request;
  if (topic) return deps.openTopicChat(topic, initiativeId);
  if (issue) {
    // A chat tied to a ticket must be the *same* chat that ticket's own
    // Chat tab uses (IssueCometChat.tsx → getOrCreateIssueGroup) — that
    // tab looks up one specific, deterministic group id derived from the
    // issue id, not "any group whose metadata happens to mention this
    // issue." Creating a separate ad-hoc group here (even if tagged with
    // issueId in its metadata) would just be invisible from the ticket
    // itself. The initiative picked in the modal resolves this issue's
    // customer/slug the same way projectSlug otherwise would.
    const issueSlug = initiativeId ? deps.initiativeOptions.find((o) => o.id === initiativeId)?.label : undefined;
    return getOrCreateIssueGroup(issue.id, issue.title, deps.profile, issueSlug ?? deps.projectSlug).catch((err) => {
      console.error("Create issue chat error:", err);
      return null;
    });
  }
  return deps.createSupportGroup(title, initiativeId ?? deps.customerId, deps.projectSlug);
}

export default function ChatLayout({
  initialTitle,
  fallbackProjectSlug,
  controlledCustomerId,
  onControlledCustomerIdChange,
  customerSystemsById,
  pendingCreate,
  onPendingCreateHandled,
  onCrossProviderCreate,
}: {
  readonly initialTitle?: string;
  // The caller's own `[slug]` route segment, if it has one — used to tag
  // brand-new chat groups when no customer is being viewed. Routes with no
  // personal slug (e.g. /admin/chats) simply omit this.
  readonly fallbackProjectSlug?: string;
  // SPA-513: ChatProvider needs to know which customer an admin has
  // filtered the unscoped inbox down to *before* this component mounts, so
  // it can pick the right chat provider for that customer (otherwise an
  // admin filtering to a Realtime-provider customer would still be looking
  // at their CometChat inbox). When provided, these replace the internal
  // selectedCustomerId state below instead of adding a second, disconnected
  // copy of it — omit both and this behaves exactly as before.
  readonly controlledCustomerId?: string;
  readonly onControlledCustomerIdChange?: (id: string) => void;
  // SPA-513: admin-only "New Chat" lets you pick any initiative, which can
  // use a *different* provider than whatever's mounted right now — see
  // handleCreate below and ChatProvider.tsx's handleCrossProviderCreate.
  readonly customerSystemsById?: Map<string, string>;
  readonly pendingCreate?: { title: string; initiativeId?: string; issue?: unknown } | null;
  readonly onPendingCreateHandled?: () => void;
  readonly onCrossProviderCreate?: (title: string, initiativeId: string | undefined, issue: unknown) => void;
}) {
  const { profile } = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const customerSlug = useCustomerSlug();
  const { selectedProject } = useSelectedProject();
  // usePinnedPanelsOwnerId() always resolves to *some* user id (falling back
  // to the caller's own id when no customer is being viewed) — appropriate
  // for pinned panels, but wrong here: an unscoped inbox (own /chat, not
  // viewing a customer's dashboard) must stay unfiltered, not filtered down
  // to "groups tagged with my own id" (which never matches, since groups
  // are tagged with the customer's id). Only apply an id when a customer is
  // actually being viewed.
  const viewedCustomerId = usePinnedPanelsOwnerId();
  const customerId = customerSlug ? viewedCustomerId : undefined;
  const { user, groups, ready, error, profileLoading, refreshGroups, createSupportGroup, leaveGroup, bumpGroup, activityOf } =
    useCometChat(customerId);

  const isAdmin = profile?.role === "admin";
  const [internalSelectedCustomerId, setInternalSelectedCustomerId] = useState("");
  const selectedCustomerId = controlledCustomerId ?? internalSelectedCustomerId;
  const setSelectedCustomerId = onControlledCustomerIdChange ?? setInternalSelectedCustomerId;

  const customerOptions = useCustomerOptions(isAdmin);

  // There's no "All customers" option anymore — the filter always scopes to
  // one customer, so default to the first one alphabetically as soon as the
  // list loads (same "default to first" pattern the developer sidebar
  // project dropdown uses) rather than leaving it unset.
  useEffect(() => {
    if (!selectedCustomerId && customerOptions.length > 0) {
      setSelectedCustomerId(customerOptions[0]!.id);
    }
  }, [customerOptions, selectedCustomerId]);

  const isDeveloper = profile?.role === "developer";
  const isStakeholder = profile?.role === "stakeholder";
  const isCustomer = profile?.role === "customer";
  // Chats this user removed from their list (admins: see handleLeaveGroup).
  const hiddenChats = useHiddenChats();

  // Developer-only: which project is selected in the sidebar dropdown (see
  // components/sidebar.tsx), defaulting to the first assignment the same
  // way that dropdown does. Used below to filter the group list down to
  // that one customer's chats.
  // The initiative in the URL (/{slug}/chat), else the sidebar's last pick.
  const selectedProjectClientName = isDeveloper
    ? pickDeveloperProject(profile, fallbackProjectSlug, selectedProject)
    : null;
  const selectedProjectCustomerId = selectedProjectClientName
    ? (profile?.assignment_id?.find((a) => a.clientName === selectedProjectClientName)
        ?.customer_id ?? null)
    : null;

  const developerAssignments = useDeveloperAssignments(profile?.id, isDeveloper);

  // Only developers/admins get the "pick an initiative" step in New Chat —
  // customers/stakeholders each have exactly one implicit initiative already.
  const initiativeOptions = useMemo((): InitiativeOption[] => {
    if (isAdmin) return customerOptions.map((c) => ({ id: c.id, label: c.userName }));
    if (isDeveloper) return developerInitiativeOptions(developerAssignments);
    return [];
  }, [isAdmin, isDeveloper, customerOptions, developerAssignments]);

  const clearNewChatParam = () => router.replace(pathname);

  const [directChats, setDirectChats] = useState<DirectChatEntry[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<Group | null>(null);
  const [selectedDirect, setSelectedDirect] = useState<DirectChatEntry | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  // The name of the General chat "New Chat" asked for, when it already exists.
  const [existingGeneral, setExistingGeneral] = useState<string | null>(null);

  // Opens the conversation a chat notification links to (?chatId=<group
  // guid>, see the cometchat webhook's notifyChatMessage) once the groups
  // have loaded — once per link, so picking another chat afterwards sticks.
  const chatIdParam = useSearchParams().get("chatId");
  const openedChatIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !chatIdParam || openedChatIdRef.current === chatIdParam) return;
    const match = groups.find((g) => g.getGuid() === chatIdParam);
    if (!match) return;
    openedChatIdRef.current = chatIdParam;
    setSelectedGroup(match);
    setSelectedDirect(null);
  }, [ready, chatIdParam, groups]);

  useEffect(() => {
    if (!ready) return;
    if (initialTitle) {
      setShowCreateModal(true);
    }
  }, [ready]);

  // Resumes a creation ChatProvider handed off after switching us in for a
  // different provider (see handleCreate below / ChatProvider.tsx's
  // handleCrossProviderCreate). The ref guards against firing twice if this
  // effect re-runs before onPendingCreateHandled's state update lands (e.g.
  // React 18 Strict Mode's double-invoke in dev).
  const handledPendingCreateRef = useRef(false);
  useEffect(() => {
    if (!ready || !pendingCreate || handledPendingCreateRef.current) return;
    handledPendingCreateRef.current = true;
    handleCreate(pendingCreate.title, pendingCreate.initiativeId, pendingCreate.issue as ChatIssueOption | undefined);
    onPendingCreateHandled?.();
  }, [ready, pendingCreate]);

  // Tag new groups with the customer being viewed (CustomerSlugContext —
  // set for admins by app/[slug]/(portal)/layout.tsx), else the URL's slug.
  const projectSlug = customerSlug ?? fallbackProjectSlug ?? undefined;

  // A chat about a topic (SPA-647): its chat if there's one — joining it if
  // they aren't in it, and saying so — else a new one. Either way it opens,
  // and comes back to their list if they had removed it.
  const topicPlace = (initiativeId?: string) => ({
    slug: (initiativeId && initiativeOptions.find((o) => o.id === initiativeId)?.label) || projectSlug,
    // The customer it's for: the initiative picked (developers/admins), the
    // one being viewed, or their own (customers/stakeholders).
    customerId: initiativeId ?? (isCustomer || isStakeholder ? viewedCustomerId : customerId),
  });

  const openTopicChat = async (topic: ChatTopic, initiativeId?: string) => {
    try {
      const { group, outcome } = await openTopicGroup(topic, profile, topicPlace(initiativeId));
      if (outcome !== "created") {
        toast.info(existingChatMessage(outcome, group.getName()));
      }
      hiddenChats.show(group.getGuid());
      return group;
    } catch (err) {
      console.error("Create topic chat error:", err);
      toast.error("Couldn't start the chat. Please try again.");
      return null;
    }
  };

  // A General chat whose name is already taken is never made twice: the
  // modal says it exists, and they open it (`openExisting`) or pick another
  // name.
  const handleCreate = async (
    title: string,
    initiativeId?: string,
    issue?: ChatIssueOption,
    topic?: ChatTopic,
    openExisting?: boolean,
  ) => {
    // The picked initiative can use a different provider than this one —
    // hand off to ChatProvider instead of creating it here under the wrong
    // system. Harmless/never true for developer/customer, whose initiative
    // is always locked/fixed to the same customer this layout already
    // resolved from.
    if (initiativeId && customerSystemsById) {
      const targetProvider = customerSystemsById.get(initiativeId) ?? "cometchat";
      if (targetProvider !== OWN_PROVIDER) {
        setShowCreateModal(false);
        // That provider has no topics: a ticket goes as its ticket, the rest by title.
        onCrossProviderCreate?.(title, initiativeId, issue);
        return;
      }
    }

    setCreating(true);
    try {
      // A chat tied to a ticket must be the *same* chat that ticket's own
      // Chat tab uses (IssueCometChat.tsx → getOrCreateIssueGroup) — that
      // tab looks up one specific, deterministic group id derived from the
      // issue id, not "any group whose metadata happens to mention this
      // issue." Creating a separate ad-hoc group here (even if tagged with
      // issueId in its metadata) would just be invisible from the ticket
      // itself. The initiative picked in the modal resolves this issue's
      // customer/slug the same way projectSlug otherwise would.
      const issueSlug = initiativeId
        ? initiativeOptions.find((o) => o.id === initiativeId)?.label
        : undefined;
      if (topic?.type === "general" && !openExisting) {
        const existing = await findTopicGroup(topic, profile, topicPlace(initiativeId)).catch(() => null);
        if (existing) {
          setExistingGeneral(existing.getName());
          return;
        }
      }
      let created;
      if (topic) {
        created = await openTopicChat(topic, initiativeId);
      } else if (issue) {
        created = await getOrCreateIssueGroup(issue.id, issue.title, profile, issueSlug ?? projectSlug).catch(
            (err) => {
              console.error("Create issue chat error:", err);
              return null;
            },
          );
      } else {
        created = await createSupportGroup(title, initiativeId ?? customerId, projectSlug);
      }
      if (created) {
        const list = await refreshGroups();
        setSelectedGroup(list.find((g) => g.getGuid() === created.getGuid()) ?? created);
        setSelectedDirect(null);
      }
      setShowCreateModal(false);
      setExistingGeneral(null);
    } finally {
      setCreating(false);
    }
  };

  // Unread dots/filter in the sidebar; the chat on screen counts as read.
  // A group's notifications are keyed by its guid (see the cometchat
  // webhook). (Hooks — must stay above the early return below.)
  const { unreadChatIds, mentionChatIds, markRead } = useUnreadChats();
  useMarkOpenChatRead(selectedGroup?.getGuid(), unreadChatIds, markRead);

  if (profileLoading || !ready) {
    return (
      <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm md:smalltext">
        {error ?? "Loading chat..."}
      </div>
    );
  }

  // Anyone can remove a chat from their list (SPA-647). Customers,
  // developers and stakeholders leave it (the chat shows they left; the
  // group and its history stay for everyone else). Admins list every public
  // group whether they're in it or not, and chats must stay readable by
  // them, so theirs is only hidden (useHiddenChats).
  const canLeaveChats = true;
  const groupCustomerFilter = isAdmin
    ? selectedCustomerId
    : isDeveloper
      ? selectedProjectCustomerId
      : null;
  const hidden = new Set(hiddenChats.hidden);
  const visibleGroups = groups.filter((g) => {
    if (hidden.has(g.getGuid())) {
      return false;
    }
    const groupCustomerId = (g.getMetadata() as { customerId?: string } | undefined)?.customerId;
    return !groupCustomerFilter || groupCustomerId === groupCustomerFilter;
  });
  const hasNoChats = visibleGroups.length === 0 && directChats.length === 0;

  const hasActiveChat = selectedGroup !== null || selectedDirect !== null;

  const handleLeaveGroup = async (g: Group) => {
    let removed = true;
    if (isAdmin) {
      hiddenChats.hide(g.getGuid());
    } else {
      removed = await leaveGroup(g.getGuid());
      if (!removed) {
        toast.error("Couldn't remove the chat. Please try again.");
      }
    }
    if (removed && selectedGroup?.getGuid() === g.getGuid()) {
      setSelectedGroup(null);
    }
  };

  return (
    <div className="flex flex-row w-full h-full">
      {/* Sidebar: full-width on mobile when no chat active, fixed 288px on sm+ */}
      <div className={`flex-shrink-0 sm:w-72 h-full ${hasActiveChat ? "hidden sm:block" : "w-full"}`}>
        <ChatSideBar
          unreadChatIds={unreadChatIds}
          mentionChatIds={mentionChatIds}
          groups={visibleGroups}
          lastActivityOf={activityOf}
          directChats={directChats}
          selectedGroup={selectedGroup}
          selectedDirect={selectedDirect}
          onSelectGroup={(g) => { setSelectedGroup(g); setSelectedDirect(null); clearNewChatParam(); }}
          onSelectDirect={(e) => { setSelectedDirect(e); setSelectedGroup(null); clearNewChatParam(); }}
          onCloseGroup={handleLeaveGroup}
          onCloseDirect={handleCloseDirect}
          isCustomer={isCustomer}
          canLeaveChats={canLeaveChats}
          onCreateChat={() => setShowCreateModal(true)}
          // Admins are scoped by the URL's customer (/{slug}/chat), picked in
          // the sidebar's Initiative dropdown, so no filter of their own here.
          showCustomerFilter={isAdmin && !customerSlug}
          customerOptions={customerOptions}
          selectedCustomerId={selectedCustomerId}
          onSelectedCustomerIdChange={setSelectedCustomerId}
        />
      </div>

      {/* Chat area: hidden on mobile when no chat selected */}
      <div className={`flex-col flex-1 overflow-hidden ${hasActiveChat ? "flex" : "hidden sm:flex"}`}>
        {/* Back button — mobile only */}
        {hasActiveChat && (
          <button
            onClick={() => { setSelectedGroup(null); setSelectedDirect(null); }}
            className="sm:hidden flex items-center gap-1.5 px-4 py-2 border-b text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
            Back to chats
          </button>
        )}
        <div className="flex flex-1 overflow-hidden">
          {selectedGroup && user && (
            <GroupChat user={user} group={selectedGroup} onActivity={() => bumpGroup(selectedGroup.getGuid())} />
          )}
          {!selectedGroup && selectedDirect && user && (
            <DirectChat user={user} receiverUID={selectedDirect.uid} title={selectedDirect.title} />
          )}
          {!selectedGroup && !selectedDirect && (
            <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm md:smalltext">
              {hasNoChats ? "No chats yet." : "Select a chat to start messaging."}
            </div>
          )}
        </div>
      </div>

      {showCreateModal && (
        <CreateChatModal
          creating={creating}
          initialTitle={initialTitle}
          onCreate={handleCreate}
          existingGeneral={existingGeneral}
          onTopicEdited={() => setExistingGeneral(null)}
          onClose={() => {
            setShowCreateModal(false);
            setExistingGeneral(null);
          }}
          requireInitiative={isAdmin || isDeveloper || isCustomer}
          topics
          documentsOwnerId={isAdmin || isDeveloper ? undefined : viewedCustomerId}
          viewerId={profile?.id}
          initiativeOptions={initiativeOptions}
          lockedInitiativeId={
            isDeveloper ? (selectedProjectCustomerId ?? undefined) : isAdmin && customerSlug ? customerId : undefined
          }
          fixedSlug={isCustomer || isStakeholder ? projectSlug : undefined}
        />
      )}
    </div>
  );
}
