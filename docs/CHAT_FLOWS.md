# Chat — Flows & How It Works

> Reference for the standalone Chat page and CometChat integration.
> Page (every role): `app/[slug]/(portal)/chat/page.tsx` → `CometChatPage`, at `/{slug}/chat`
> Old routes: `app/admin/chats/page.tsx` and `app/dev/chat/page.tsx` only redirect there (`components/chat/chat-route-redirect.tsx`)

Every role opens chat at **`/{slug}/chat`**, scoped to the initiative in the URL — the same route tree as the rest of the portal. Admins pick the initiative in the sidebar's Initiative dropdown, developers in "Working on"; customers and stakeholders have their own slug. `ChatProvider` mounts the chat implementation that initiative uses (`customers.systems.chat`: CometChat or Supabase Realtime).

**Old `/admin/chats` and `/dev/chat` links** (bookmarks, older notifications) redirect: a `?chatId=…` link goes to the `/{slug}/chat` of the customer that chat belongs to (`resolveChatRouteSlug` in `lib/chat-links.ts`: the chat's `metadata.customerId` mapped to that customer's clientName, else its `project_slug`); without one, a developer goes to their selected initiative's chat and an admin is asked to pick an initiative. The query string is kept, so the chat still opens.

---

## Who sees this page

Chat is accessible to `customer`, `developer`, `stakeholder`, and `admin`. All four roles have "Chat" in their sidebar, always pointing at `/{slug}/chat` for their current initiative (`components/sidebar.tsx`). Admins only see it once an initiative is selected.

There are two distinct chat surfaces in the app:
- **This page** (`/{slug}/chat`) — the full standalone chat experience with a sidebar and conversation view.
- **Issue chat** (`IssueCometChat`) — the Chat tab embedded inside the Issue Detail Modal, scoped to a single issue. See "Issue Chat" below and `app/docs/FEATURES_FLOWS.md`.

**Admins use the same page:** an admin browsing an initiative opens that customer's own `/{slug}/chat` — `app/[slug]/(portal)/layout.tsx` wraps admins in a `CustomerSlugProvider` with the URL's slug, so `CustomerSlugContext` resolves to that customer instead of the admin, which is what scopes the inbox down to just that customer (see "Scoping to a single customer" below). (The old nested Dashboards preview route that rendered this page was removed.)

---

## CometChat initialization — `initCometChatUser`

**Source:** `components/chat/CometChat/initCometChatUser.ts` — shared by both `useCometChat` (this page) and `IssueCometChat` (issue chat), so login/session logic only lives in one place.

1. **Init SDK** — `CometChat.init(APP_ID, settings)` with the app credentials from `constants.ts`.
2. **Get Supabase user** — retrieves the current auth session from Supabase; throws if not logged in.
3. **Resolve the CometChat session** using the Supabase user's `id` as the CometChat UID:
   - Already logged in as that same UID → reuse the session as-is.
   - Logged in as a *different* UID → `CometChat.logout()` first.
   - Not logged in (or just logged out above) → `CometChat.login()`; if that fails with `ERR_UID_NOT_FOUND`, creates the CometChat user first (name set to the Supabase user's email) and logs in again.

If anything fails, the caller shows an error message instead of the chat UI.

---

## `useCometChat(customerId?)` — this page's group list

**Source:** `components/chat/CometChat/useCometChat.ts`

Calls `initCometChatUser()` on mount, then fetches the group list:

- **Pagination:** `GroupsRequestBuilder` fetches 50 groups per page, looping up to 20 pages (bounded so a misbehaving request can't spin forever) until a page comes back short or empty.
- **Who sees which groups:** admins fetch every public group (no `joinedOnly` filter); everyone else fetches only groups they've joined.
- **Optional `customerId` scoping:** when a `customerId` is passed in (see "Scoping to a single customer" below), the fetched list is filtered down to groups whose `customerId` metadata matches. Passing `undefined` returns the caller's normal unscoped inbox. Changing `customerId` re-filters without re-running the CometChat login.

**Leaving a chat (`leaveGroup`):** calls `CometChat.leaveGroup(guid)` — this actually removes the caller as a member in CometChat, not just a local/UI hide. The group itself and its message history are untouched for everyone else, including admins (who list all public groups regardless of membership, so a group an admin can't personally leave still shows up for them).

**Creating a group (`createSupportGroup(title, groupCustomerId?, projectSlug?)`):**
1. Always adds the creator and, if configured, a fixed staff account (`NEXT_PUBLIC_COMET_ADMIN_UID`, `SUPPORT_OWNER_UID`) as members.
2. Member/customer resolution depends on the creator's role:
   - **Customer:** `GET /assignments?customer_id={profile.id}` → adds every assigned developer and stakeholder. `resolvedCustomerId` is the customer's own id.
   - **Stakeholder:** `GET /assignments?developer={profile.id}` → finds their assigned customer, then `GET /assignments?customer_id={customerId}&onlyDev=true` → adds that customer's developers. `resolvedCustomerId` is the found customer's id.
   - **Admin/developer creating on behalf of a customer** (Dashboards preview flow): `groupCustomerId` is passed in directly from the viewed customer's id instead of being derived from the creator.
3. Any member UID not yet known to CometChat gets created (`CometChat.createUser`) before the group is made.
4. Group GUID: `customer_{profile.id}_{timestamp}`. Type `PUBLIC`. Metadata: `{ customerId: resolvedCustomerId, projectSlug }` — `customerId` powers the admin customer filter and the Dashboards-preview scoping; `projectSlug` powers the sidebar's collapsible-by-project grouping.
5. **Ownership transfer:** CometChat makes whoever calls `createGroupWithMembers` the group's owner, and an owner can't leave a group without transferring ownership first (`ERR_OWNER_EXIT_FORBIDDEN`). Right after creation, ownership is handed off to the fixed staff account (`SUPPORT_OWNER_UID`) so the customer/stakeholder who started the chat can leave it later without hitting that error.

---

## Page layout — `ChatLayout`

**Source:** `components/chat/CometChat/ChatLayout.tsx`

Props: `initialTitle` (from `?newChat=`) and `fallbackProjectSlug` (the URL's `[slug]`). Developers' initiative is resolved from it (`pickDeveloperProject`, `lib/developer-routes.ts`), falling back to their "Working on" choice.

The layout is a two-panel split: a sidebar on the left and a chat area on the right.

**Mobile behaviour:** only one panel is visible at a time. The sidebar shows by default. Selecting a chat hides the sidebar and shows the conversation. A "Back to chats" button at the top returns to the sidebar.

**Desktop behaviour:** both panels are visible side by side.

### Scoping to a single customer

How the inbox is narrowed to one initiative, per role:
- **Admin:** `CustomerSlugContext` holds the URL's slug (the `[slug]` layout sets it for admins), and `usePinnedPanelsOwnerId()` resolves it to that customer's portal user id (matched against `clientName`). `ChatProvider` passes it as `controlledCustomerId`, so only that customer's chats are listed. Until the slug resolves, a loading state is shown instead of an unfiltered list; a slug that matches no customer shows "No customer matches this URL."
- **Developer:** the assignment matching the URL's slug (`selectedProjectCustomerId`) filters the list.
- **Customer / stakeholder:** their own chats.

### Admins and New Chat

Admins no longer get a customer filter inside chat (`showCustomerFilter` is off on `/{slug}/chat`); the sidebar's Initiative dropdown is the filter. **New Chat is locked to the URL's customer** for admins, the same way it's locked to the selected project for developers (`lockedInitiativeId`). To start a chat for another customer, the admin switches initiative in the sidebar first.

The layouts still accept `controlledCustomerId` / `onControlledCustomerIdChange`, `customerSystemsById`, `pendingCreate` and `onCrossProviderCreate` (from when admins had one inbox across every customer and could create a chat in another customer's chat system). `ChatProvider` no longer passes the cross-provider ones, so that path is dormant.

### Auto-open `CreateChatModal`

Fires once `ready` is true **only** if the URL has a `?newChat={title}` query param (navigated from an issue card's chat icon) — the title field is pre-filled from it, and the param is cleared from the URL once the user interacts. There is no longer an automatic open for "customer with zero chats"; a customer with no chats sees the empty state and uses the New Chat button.

### Leaving a chat

`canLeaveChats` is `false` for admins (chats need to stay readable/auditable by admins) and `true` for every other role. When allowed, hovering a group row's ✕ calls `leaveGroup` (see above — this is a real CometChat membership removal, not just hiding the row).

---

## Sidebar — `ChatSideBar`

**Source:** `components/chat/CometChat/ChatSideBar.tsx`

The sidebar lists two types of conversations, plus (admin-only) a customer filter select at the top:

### Group chats

Groups are displayed as rows with an avatar (initials), and group name.

Groups are always shown as one flat list, with no per-project or per-customer sections (there is no "Other" heading). Narrowing chats down to one customer is done with the workspace selection in the app sidebar.

The active group is highlighted with an accent left border. When `canLeaveChats` is true, hovering a group row shows an ✕ button to leave that chat (see `leaveGroup` above — real membership removal, not a local-only hide).

### Direct chats (AI Agent)

`ChatSideBar` and `DirectChat.tsx` still fully support a list of AI-agent direct conversations (bot icon, title, "AI Agent" subtitle, its own message thread via `CometChat.RECEIVER_TYPE.USER`) — but nothing in the current UI actually creates a new entry in that list. `ChatLayout`'s `directChats` state starts empty and is only ever read from or filtered (on close); no button or flow calls `setDirectChats` to add one. Functionally dead today, not removed.

### Unread chats (dot and filter)

A chat with messages the user hasn't seen shows an orange dot and a bold title in the sidebar, and an **"Unread (n)"** toggle above the list narrows it to just those. Both chat systems (CometChat and Realtime) share this — `components/chat/unread-chats.tsx`.

There is no separate "last read" data. Every chat message already leaves each recipient **one unread bell notification per chat** (`portal.notifications` → `portal.events` with `object_type = 'chat'` and `object_id` = the chat's id: a `portal.chats` id on Realtime, the group's guid on CometChat — written by the `notify_chat_message` trigger and the `cometchat` webhook). So:

- **Unread** = the user has an unread chat notification for that chat (`useUnreadChats`, kept live with a Postgres Changes subscription on the user's notifications).
- **Reading** = the chat being open marks that notification read (`useMarkOpenChatRead`) — on opening it, and again if a message arrives while it's open. That also clears it from the bell; conversely, clearing it in the bell ("Mark all as read") clears the dot.
- The same applies to a ticket's chat tab (`IssueRealtimeChat` / `IssueGroupChat`): reading the chat there marks it read.

**Who gets it (CometChat):** the chat's members and every admin, minus the sender. A ticket's chat takes its members from our own data (the customer and everyone assigned to them); every other chat (General, release, project, document, support) from the group's CometChat members. A member can be in a group under their portal id (added with the customer's people) or their Supabase Auth id (joined it themselves: that's the id they log into CometChat with), so the webhook resolves each member uid to its portal user either way (`portalIdsForUids`). Matching portal ids only left out everyone who had joined under their Auth id. If CometChat returns no members (the lookup failed), the customer's people stand in for them: the customer from the group's `customerId` metadata, or from a topic chat's guid (`general_<customer>`, `release_<customer>_…`). Each message logs `[cometchat] chat recipients:` with the members found and the portal ids notified.

It's an indicator, not a message count (there's one notification per chat, however many messages). Direct chats with the AI agent aren't tracked and are hidden while the Unread filter is on. The sender never gets a notification for their own message, so their own chat never shows as unread to them.

### @mentions (CometChat)

Typing `@` in a group chat (the Chat page or a ticket's chat tab) offers the people in that group; picking one inserts `@Name`. `components/chat/mentions.ts` holds the logic, `ChatComposer` the picker.

- **In the message**, a mention is stored as `<@uid:UID>` — CometChat's own mention format — so who was mentioned depends on their id, never on how a name is spelled. The composer converts `@Name` → token when sending; messages convert it back to `@Name` (bold; underlined when it's the reader) when shown. Editing a message keeps its mentions.
- **Names** come from the portal (`GET /users`), not CometChat, whose "name" for a user is often their email or uid (`useGroupMembers`). Someone in a group under two uids (portal id and Auth id) is listed once.
- **Notification** (`supabase/functions/cometchat`): the mentioned person gets **"X mentioned you in <chat>"** (`action`/`object_type` = `chat_mention`) instead of the plain "sent a message", which still goes to everyone else. Its preview shows `@Name`, not the token. A mention notification is kept apart from the chat's plain one (one unread of each per chat), so later messages don't replace "mentioned you".
- **In the chat list**, a chat where the user was mentioned shows an **@** badge instead of the plain unread dot. Opening the chat reads both.

Not on Realtime chats yet, nor in direct chats with the AI agent.

### Replying to a message (CometChat)

Every message in a group chat (the Chat page or a ticket's chat tab) has a **Reply** action. Picking it shows a "Replying to <name>" bar above the input (✕ or Escape cancels); the message sent next **quotes** that one — it stays in the conversation, with the quoted author and a line of the quoted message on top. It's a quote, not a thread.

- **How it's stored:** CometChat's own quoted message (`setQuotedMessageId` on send; the reply comes back with `quotedMessage`). Nothing of ours is stored. `useMessageReplies` (which message is being answered, jump-to-message) and `chatUtils` (`quoteSummary`, `sendGroupMessages`).
- **The quote** shows the text, or for an attachment its caption/file name, or "This message was deleted". Clicking it scrolls to the quoted message and highlights it for a moment — if it's among the loaded ones (only the latest 50 are); otherwise a toast says it's further back.
- **Editing** a reply keeps its quote. Deleting the quoted message doesn't delete its replies.
- **Notification** (`supabase/functions/cometchat`): the author of the quoted message gets **"X replied to you in <chat>"** (`action` = `chat_reply`, `object_type` = `chat_mention`, so it's grouped and shown like a mention — the **@** badge in the chat list) instead of the plain one. Not for a reply to your own message; and someone both quoted and @mentioned gets the mention only.

People's names in a chat (above messages, in quotes) come from the portal, not CometChat — see @mentions above.

### New Chat button

A **"New Chat"** button sits at the bottom of the sidebar, visible to all users. The `+New` button also appears in the header, but only for customers (`isCustomer` check). Both open the `CreateChatModal`.

---

## Creating a new group chat — `CreateChatModal`

**Source:** `components/chat/CometChat/CreateChatModal.tsx`

A modal with a single text input for the chat title. The user types the title and clicks **Create** (or presses Enter). Submitting calls `ChatLayout`'s `handleCreate`, which calls `createSupportGroup(title, customerId, projectSlug)` (see `useCometChat` above for what that assembles), then refreshes the group list and selects the new group.

`projectSlug` passed here is `customerSlug ?? fallbackProjectSlug` — the previewed customer's slug takes priority over the caller's own route slug, so a group created while an admin/developer is previewing a customer's Dashboards panel gets tagged with *that customer's* slug, not the viewer's own.

---

## Opening chat from an issue card

When a user clicks the chat icon on an issue card in the Priority Tasks list, the app navigates to the chat page with the issue pre-selected as a new chat title:

```
/acme/dashboard  →  /acme/chat?newChat=SPA-42%20Fix%20login%20bug
```

The `?newChat` param is passed to `ChatLayout` as `initialTitle`, which pre-fills the `CreateChatModal` title field and opens it automatically.

---

## Link from a ticket's chat to the ticket

On the Chat page, a ticket's chat has a small button right of its title with the ticket's code (e.g. `SPA-123 ↗`). It opens the ticket's detail modal with the same link as the modal's "Copy link": `/{slug}/monitor?ticket=SPA-123`, which developers (no Monitor) get on their Developer page instead (`ChatTicketLink`, `components/chat/ChatTicketLink.tsx`; see `BUILD_AND_BUGS_FLOWS.md` → "Ticket links").

- **Which ticket:** Realtime chats have it in `chats.issue_id` (`type = 'issue'`). CometChat ticket groups carry it in their metadata (`issueId`, set by `getOrCreateIssueGroup.ts` since this button exists); older groups don't, so it's read back from the group id (`issue_` + the ticket id with non-alphanumerics as `_`, `issueIdFromGroupGuid` in `lib/chat-ticket.ts`). That only works for Linear tickets (UUIDs); an older CometChat group of a Jira ticket shows no button.
- **Shown only when the ticket is found for this initiative** (`issues/by-id?id=&slug=`, which checks it's this customer's), so a deleted ticket, or a chat of another customer's ticket, never gets a link. The code comes from the ticket (`identifier`, or Linear's branch name).
- Not shown inside the ticket's own modal (the Chat tab), where it would point at itself.

## Issue Chat — `IssueCometChat` (per-issue, embedded in the modal)

**Source:** `components/chat/CometChat/IssueCometChat.tsx` → `IssueGroupChat.tsx` + `getOrCreateIssueGroup.ts`. Rendered from the Chat tab in `issue-detail-modal.tsx` as `<IssueCometChat issueId issueTitle slug />` (`slug` is the issue's customer, threaded through so a brand-new group can be tagged correctly even when a developer/admin — not the customer — sends the first message).

Unlike the standalone Chat page, this is **lazy**: opening the tab never creates a group or adds members by itself.

1. **On open:** `getExistingIssueGroup(issueId)` looks up the deterministic GUID `issue_{sanitized issueId}` — if a group already exists (someone messaged before), it's loaded and joined; if not, the tab renders with `group = null` and an empty "No messages yet. Start the conversation." state, with no CometChat group created yet and no members added.
2. **On first send** (`onCreateGroup`, only invoked if no group exists yet): `getOrCreateIssueGroup` builds the group:
   - Member resolution depends on the **sender's** role: customer/stakeholder follow the same assignment lookups as `createSupportGroup` above. A developer/admin sending the first message instead resolves the issue's customer via the `slug` prop — matched against `clientName` (normalized) — and adds that customer plus their assigned developers.
   - **Name collision handling:** if another group already has the issue's title, the name gets " 2", " 3", … appended until it's unique (`resolveGroupName`).
   - Ownership is transferred to the fixed staff account (`SUPPORT_OWNER_UID`) right after creation, same rationale as `createSupportGroup`.
   - Concurrent creation for the same issue is de-duped via an in-memory `groupCreationInFlight` map, so two near-simultaneous first messages can't create two groups.
3. While the group is being created, the message list shows a "Creating chat and adding users…" inline loader (`ChatSpinner`/`Loader2`) instead of the empty state.
4. Once a group exists, behaviour matches the standalone `GroupChat`: real-time listener, 50-message history, join-on-first-view.

Messages render via the shared `MessageBubble` (compact mode here), with initials avatars (`MessageAvatar`), sender name, and timestamp.

---

## Full data flow on page load (standalone Chat page)

```
User lands on /{slug}/chat (old /dev/chat and /admin/chats links redirect here)
          │
          ├── initCometChatUser()
          │     → CometChat.init, resolve Supabase user, login/create-if-missing
          │
          ├── customerId = customerSlug ? resolve-slug-to-customer-id : undefined
          │
          ├── fetchGroups(customerId)  (paginated; joined-only unless admin; filtered if customerId set)
          │     → groups list populated in sidebar
          │
          ├── ready = true → UI renders
          │
          ├── if ?newChat param → CreateChatModal auto-opens, pre-filled
          │
          └── User selects a group
                → GroupChat renders in the right panel
                → real-time message listener attached
```

---

## File Map

| File | Responsibility |
|---|---|
| `components/chat/ChatTicketLink.tsx` | The button next to a ticket chat's title that opens the ticket (its ticket link) |
| `lib/chat-ticket.ts` | `issueIdFromGroupGuid`: a CometChat ticket group's ticket id from its group id (unit-tested in `tests/unit/chat-ticket.spec.ts`) |
| `components/chat/mentions.ts` | @mention logic — `<@uid:…>` tokens ↔ `@Name`, what's being typed after `@`, who to offer (unit-tested in `tests/unit/mentions.spec.ts`) |
| `components/chat/CometChat/useGroupMembers.ts` | A group's people with their portal names — who can be mentioned, and the names shown on messages |
| `components/chat/CometChat/useMessageReplies.ts` | Replying: the message being answered, finding a quoted message, jumping to it |
| `components/chat/unread-chats.tsx` | Unread chats — `useUnreadChats` (live set from the bell's notifications), `useMarkOpenChatRead`, the sidebar dot and the "Unread" filter toggle |
| `app/[slug]/(portal)/chat/page.tsx` | Page entry for customer/stakeholder (and an admin browsing that initiative) — reads `?newChat`, wraps in Suspense, passes `fallbackProjectSlug` |
| `app/dev/chat/page.tsx`, `app/admin/chats/page.tsx` | Redirect old links to `/{slug}/chat` (`components/chat/chat-route-redirect.tsx`) |
| `lib/chat-links.ts` | `resolveChatRouteSlug` — which customer's `/{slug}/chat` a chat id belongs to (redirects and chat notifications) |
| `components/chat/CometChat/ChatLayout.tsx` | Two-panel layout, customer scoping/filter, group selection state, auto-open modal logic |
| `components/chat/CometChat/ChatSideBar.tsx` | Sidebar — group list (flat), direct chats, admin customer filter |
| `components/chat/CometChat/useCometChat.ts` | Group fetching/pagination, group creation (`createSupportGroup`), `leaveGroup` |
| `components/chat/CometChat/initCometChatUser.ts` | Shared CometChat SDK init + login/create-user logic (used here and by `IssueCometChat`) |
| `components/chat/CometChat/CreateChatModal.tsx` | New chat modal with title input |
| `components/chat/CometChat/GroupChat.tsx` | Standalone-page group conversation view and message sender |
| `components/chat/CometChat/DirectChat.tsx` | AI agent direct conversation view — UI/logic intact but currently unreachable (nothing creates a `directChats` entry) |
| `components/chat/CometChat/IssueCometChat.tsx` | Embedded issue chat entry point (used in `IssueDetailModal`) — looks up an existing group without creating one |
| `components/chat/CometChat/getOrCreateIssueGroup.ts` | Lazy issue-group creation (on first message only), name de-dup, ownership transfer, in-flight de-dupe |
| `components/chat/CometChat/IssueGroupChat.tsx` | Issue chat's conversation view — triggers lazy group creation on first send, shows the "Creating chat…" loader |
| `components/chat/CometChat/ChatSpinner.tsx` | Shared loading spinner (sm/md) used across the chat surfaces |
| `components/chat/CometChat/MessageBubble.tsx` / `MessageAvatar.tsx` | Shared message rendering (compact mode for issue chat) |
| `components/chat/CometChat/chatUtils.ts` | `extractChatMessage`/`formatMessageTime` helpers shared by `MessageBubble` and `DirectChat` |
| `components/chat/CometChat/constants.ts` | CometChat APP_ID, REGION, AUTH_KEY |
| `components/chat/CometChat/Chat.tsx`, `ConversationChat.tsx`, `StaffChatInput.tsx`, `Provider.tsx` | Earlier unified-inbox prototype (`mode: "response" \| "ai" \| "staff"`) — not imported by any page or route today; dead code, left in place |
