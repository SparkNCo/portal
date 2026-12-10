import { useMemo, useState } from "react";
import type { Group } from "@cometchat/chat-sdk-javascript";
import { Plus, MessageSquare, Bot, X, ChevronDown, ChevronRight, Clock } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DirectChatEntry } from "./ChatLayout";
import { UnreadChatsProvider, UnreadDot, UnreadFilterToggle, useIsChatMentioned, useIsChatUnread } from "../unread-chats";

const NO_UNREAD: ReadonlySet<string> = new Set();

// A chat with no message in this long is inactive: hidden from the list
// until "Inactive" is on.
const INACTIVE_AFTER_DAYS = 30;
const INACTIVE_AFTER_MS = INACTIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;

// Shows or hides the inactive chats; next to "Unread", in its style.
function InactiveFilterToggle({
  active,
  count,
  onToggle,
}: Readonly<{ active: boolean; count: number; onToggle: () => void }>) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      title={`${active ? "Hide" : "Show"} chats with no messages in the last ${INACTIVE_AFTER_DAYS} days`}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs md:smalltext font-medium transition-colors ${
        active
          ? "border-primary bg-primary/15 text-primary"
          : "border-border text-muted-foreground hover:text-foreground hover:bg-secondary/40"
      }`}
    >
      <Clock className="h-3 w-3" aria-hidden="true" />
      Inactive ({count})
    </button>
  );
}

type CustomerOption = { id: string; userName: string };

type Props = Readonly<{
  groups: Group[];
  // When a group chat last had a message (ms); the ones past
  // INACTIVE_AFTER_DAYS are hidden until "Inactive" is on.
  lastActivityOf?: (group: Group) => number;
  directChats: DirectChatEntry[];
  selectedGroup: Group | null;
  selectedDirect: DirectChatEntry | null;
  onSelectGroup: (group: Group) => void;
  onSelectDirect: (entry: DirectChatEntry) => void;
  onCloseGroup: (group: Group) => void;
  onCloseDirect: (entry: DirectChatEntry) => void;
  isCustomer: boolean;
  canLeaveChats: boolean;
  onCreateChat: () => void;
  // Admin-only: single-select dropdown to filter the group list down to one
  // customer at a time (via each group's `customerId` metadata).
  showCustomerFilter?: boolean;
  customerOptions?: CustomerOption[];
  selectedCustomerId?: string;
  onSelectedCustomerIdChange?: (id: string) => void;
  // Chats with messages the user hasn't seen (see ../unread-chats.tsx).
  unreadChatIds?: ReadonlySet<string>;
  // Of those, the ones where the user was @mentioned.
  mentionChatIds?: ReadonlySet<string>;
}>;

type GroupItemProps = Readonly<{
  group: Group;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
  canLeave: boolean;
}>;

type GroupSectionProps = Readonly<{
  slug: string;
  bucket: Group[];
  selectedGroup: Group | null;
  onSelectGroup: (group: Group) => void;
  onCloseGroup: (group: Group) => void;
  canLeaveChats: boolean;
}>;

function GroupAvatar({ name }: Readonly<{ name: string }>) {
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="w-9 h-9 rounded-full bg-muted text-primary flex items-center justify-center text-xs font-semibold flex-shrink-0">
      {initials}
    </div>
  );
}

function GroupItem({ group, isSelected, onSelect, onClose, canLeave }: GroupItemProps) {
  const isUnread = useIsChatUnread(group.getGuid());
  const isMentioned = useIsChatMentioned(group.getGuid());
  return (
    <div
      className={`group/item flex items-center gap-3 px-3 py-2.5 border-b transition-colors ${
        isSelected
          ? "bg-accent/10 border-l-2 border-l-accent"
          : "hover:bg-secondary/40 border-l-2 border-l-transparent"
      }`}
    >
      <button className="flex items-center gap-3 flex-1 min-w-0 text-left" onClick={onSelect}>
        <GroupAvatar name={group.getName()} />
        <div className="min-w-0">
          <div className={`text-sm md:smalltext truncate ${isUnread ? "font-bold" : "font-medium"} ${isSelected ? "text-primary" : ""}`}>
            {group.getName()}
          </div>
        </div>
        {isUnread && <UnreadDot mention={isMentioned} />}
      </button>
      {canLeave && (
        // Removes it from their list (SPA-647): see ChatLayout's handleLeaveGroup.
        <button
          type="button"
          onClick={onClose}
          className="opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 transition-opacity text-muted-foreground hover:text-destructive flex-shrink-0"
          title="Remove chat"
          aria-label={`Remove ${group.getName()} from your chats`}
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function GroupSection({ slug, bucket, selectedGroup, onSelectGroup, onCloseGroup, canLeaveChats }: GroupSectionProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div>
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center gap-1.5 px-3 py-1.5 text-xs md:smalltext font-semibold text-muted-foreground bg-secondary/30 border-b hover:bg-secondary/50 transition-colors"
      >
        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        {slug || "Other"}
      </button>
      {!collapsed && bucket.map((group) => (
        <GroupItem
          key={group.getGuid()}
          group={group}
          isSelected={selectedGroup?.getGuid() === group.getGuid()}
          onSelect={() => onSelectGroup(group)}
          onClose={() => onCloseGroup(group)}
          canLeave={canLeaveChats}
        />
      ))}
    </div>
  );
}

// Buckets primarily by `projectSlug` metadata (lets a single customer's own
// chats still split out by initiative when they have more than one). But a
// group created from a flow with no project route in scope — e.g. any chat
// started from /admin/chats, which has no customer slug to tag it with —
// never gets a `projectSlug` at all, and used to fall into a catch-all
// "Other" bucket even though its `customerId` metadata (the same field the
// customer filter above matches on) makes perfectly clear which customer it
// belongs to. Resolving that customerId to a name before giving up keeps
// every chat under the customer it actually belongs to instead of a bucket
// that shouldn't exist.
function groupByProject(
  groups: Group[],
  customerNameById: Map<string, string>,
): Map<string, Group[]> {
  const map = new Map<string, Group[]>();
  for (const g of groups) {
    const metadata = g.getMetadata() as
      | { customerId?: string; projectSlug?: string }
      | undefined;
    const key =
      metadata?.projectSlug ||
      (metadata?.customerId && customerNameById.get(metadata.customerId)) ||
      "";
    const bucket = map.get(key) ?? [];
    bucket.push(g);
    map.set(key, bucket);
  }
  return map;
}

export default function ChatSideBar({
  groups,
  lastActivityOf,
  directChats,
  selectedGroup,
  selectedDirect,
  onSelectGroup,
  onSelectDirect,
  onCloseGroup,
  onCloseDirect,
  isCustomer,
  canLeaveChats,
  onCreateChat,
  showCustomerFilter,
  customerOptions = [],
  selectedCustomerId,
  onSelectedCustomerIdChange,
  unreadChatIds = NO_UNREAD,
  mentionChatIds = NO_UNREAD,
}: Props) {
  const hasNoChats = groups.length === 0 && directChats.length === 0;
  const customerNameById = useMemo(
    () => new Map(customerOptions.map((c) => [c.id, c.userName])),
    [customerOptions],
  );
  // "Unread" filter: only group chats with messages the user hasn't seen
  // (direct chats with the assistant have no unread tracking).
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unreadCount = groups.filter((g) => unreadChatIds.has(g.getGuid())).length;
  // "Inactive": chats with no message in INACTIVE_AFTER_DAYS, hidden until
  // it's on. The chat on screen and unread ones always show; one with no
  // known time is not judged.
  const [showInactive, setShowInactive] = useState(false);
  const inactiveSince = Date.now() - INACTIVE_AFTER_MS;
  const isInactive = (g: Group) => {
    const last = lastActivityOf?.(g) ?? 0;
    return (
      last > 0 &&
      last < inactiveSince &&
      g.getGuid() !== selectedGroup?.getGuid() &&
      !unreadChatIds.has(g.getGuid())
    );
  };
  const inactiveCount = groups.filter(isInactive).length;
  const activeGroups = showInactive ? groups : groups.filter((g) => !isInactive(g));
  const visibleGroups = unreadOnly ? activeGroups.filter((g) => unreadChatIds.has(g.getGuid())) : activeGroups;
  const groupedBySlug = groupByProject(visibleGroups, customerNameById);
  const showGrouped = groupedBySlug.size > 1;

  return (
    <UnreadChatsProvider unreadChatIds={unreadChatIds} mentionChatIds={mentionChatIds}>
    <div className="w-full h-full border-r flex flex-col bg-background">
      {showCustomerFilter && (
        <div className="px-3 py-2 border-b">
          <Select
            value={selectedCustomerId}
            onValueChange={(value) => onSelectedCustomerIdChange?.(value)}
          >
            <SelectTrigger className="h-8 text-xs md:smalltext">
              <SelectValue placeholder="Select a customer" />
            </SelectTrigger>
            <SelectContent>
              {customerOptions.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.userName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {groups.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b">
          <UnreadFilterToggle active={unreadOnly} count={unreadCount} onToggle={() => setUnreadOnly((v) => !v)} />
          {inactiveCount > 0 && (
            <InactiveFilterToggle active={showInactive} count={inactiveCount} onToggle={() => setShowInactive((v) => !v)} />
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {hasNoChats ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 py-12 px-4 text-center">
            <MessageSquare className="w-8 h-8 text-muted-foreground/40" />
            <p className="text-sm md:smalltext text-muted-foreground">
              {showCustomerFilter && selectedCustomerId
                ? "No chats found for that customer."
                : isCustomer
                  ? "No chats yet. Create one to get started."
                  : "No chats yet."}
            </p>
          </div>
        ) : (
          <>
            {unreadOnly && visibleGroups.length === 0 && (
              <p className="px-4 py-8 text-center text-sm md:smalltext text-muted-foreground">No unread chats.</p>
            )}
            {!unreadOnly && visibleGroups.length === 0 && directChats.length === 0 && inactiveCount > 0 && (
              <p className="px-4 py-8 text-center text-sm md:smalltext text-muted-foreground">
                No messages in the last {INACTIVE_AFTER_DAYS} days. &ldquo;Inactive&rdquo; shows the older chats.
              </p>
            )}
            {showGrouped
              ? Array.from(groupedBySlug.entries()).map(([slug, bucket]) => (
                  <GroupSection
                    key={slug}
                    slug={slug}
                    bucket={bucket}
                    selectedGroup={selectedGroup}
                    onSelectGroup={onSelectGroup}
                    onCloseGroup={onCloseGroup}
                    canLeaveChats={canLeaveChats}
                  />
                ))
              : visibleGroups.map((group) => (
                  <GroupItem
                    key={group.getGuid()}
                    group={group}
                    isSelected={selectedGroup?.getGuid() === group.getGuid()}
                    onSelect={() => onSelectGroup(group)}
                    onClose={() => onCloseGroup(group)}
                    canLeave={canLeaveChats}
                  />
                ))}

            {!unreadOnly && directChats.map((entry) => {
              const isSelected = selectedDirect?.uid === entry.uid && selectedDirect?.title === entry.title;
              return (
                <div
                  key={`${entry.uid}-${entry.title}`}
                  className={`group/item flex items-center gap-3 px-3 py-2.5 border-b transition-colors ${
                    isSelected
                      ? "bg-accent/10 border-l-2 border-l-accent"
                      : "hover:bg-secondary/40 border-l-2 border-l-transparent"
                  }`}
                >
                  <button className="flex items-center gap-3 flex-1 min-w-0 text-left" onClick={() => onSelectDirect(entry)}>
                    <div className="w-9 h-9 rounded-full bg-accent/20 flex items-center justify-center flex-shrink-0">
                      <Bot className="w-4 h-4 text-accent" />
                    </div>
                    <div className="min-w-0">
                      <div className={`text-sm md:smalltext font-medium truncate ${isSelected ? "text-primary" : ""}`}>
                        {entry.title}
                      </div>
                      <div className="text-xs md:smalltext text-muted-foreground">AI Agent</div>
                    </div>
                  </button>
                  <button
                    onClick={() => onCloseDirect(entry)}
                    className="opacity-0 group-hover/item:opacity-100 transition-opacity text-muted-foreground hover:text-destructive flex-shrink-0"
                    title="Close chat"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* Visible to every role — customers/stakeholders create a chat for
          their one initiative directly; developers/admins pick which
          initiative first, via the dropdown in CreateChatModal. */}
      <div className="h-[72px] flex items-center px-4 border-t">
        <button
          onClick={onCreateChat}
          className="flex items-center justify-center gap-2 w-full text-sm md:smalltext bg-accent text-accent-foreground px-3 py-2 rounded-lg hover:opacity-90 transition-opacity font-medium"
        >
          <Plus className="w-4 h-4" />
          New Chat
        </button>
      </div>
    </div>
    </UnreadChatsProvider>
  );
}
