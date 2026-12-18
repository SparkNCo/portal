# Build Page (features and bugs) — Flows & How It Works

> Reference for the Build page: `app/[slug]/(portal)/build/page.tsx` → `BuildPage`

Bugs used to be a page of its own. It's now part of Build: **Request a Feature** and **Report a Bug** share one full-width card (`components/build/ticket-request-forms.tsx`) with tabs to switch between them, one form at a time. Both stay mounted, so each keeps its draft (text and files) while switching; leaving the page or changing initiative drops them. And **Bugs** is the first row of tickets. `/{slug}/bugs` redirects to `/{slug}/build` keeping the query string, so old links and notifications still open their ticket (`app/[slug]/(portal)/bugs/page.tsx`).

---

## Who sees these pages

Both pages live inside the shared portal layout (`app/[slug]/(portal)/layout.tsx`), so they're reachable by any authenticated role with a sidebar link to them. They resolve the active customer the same way as the rest of the dashboard:

1. `CustomerSlugContext` (admin/developer previewing a customer)
2. `urlSlug` from the URL params
3. `profile.linear_slug` from the user's profile

`linearSlug` (used by `CreateIssue`) falls back to `profile.assignment_id[].linear_slug` matched by `clientName` for non-customer roles.

---

## Data loaded on mount

Both pages run a single query:

```
GET /issues?slug={slug}
```

via `fetchIssues` (defined in `app/[slug]/(portal)/dashboard/page.tsx` and reused here). The full, unfiltered list is stored as `allIssues`.

- **Build page** shows all issues (no label filter).
- The **Bugs** row filters them down to issues that have a label named `"bug"` (case-insensitive) → `bugIssues`.

**Linear or Jira:** the `issues` function goes through the ticket-system wrapper (`docs/TICKET_SYSTEMS.md`), so these pages work the same for a customer whose tickets are in Jira. For Jira:
- Bugs and stories come back with a `bug` / `feature` label taken from their issue type, so the filter above still works.
- Statuses are translated to the portal's (a Jira "Business Review", "QA" or "UAT" status keeps its name; anything else goes by category: to do → Backlog, in progress → Development, done → Done).
- Creating a bug or feature creates a Bug or Story in the customer's Jira project, under the chosen epic and version.
- File attachments aren't supported for Jira yet.

---

## Build Page

**Title:** "Build" — subtitle "Guide new features"

### Filters

One bar above the panels, for **every** ticket panel at once:

| Filter | UI | Behavior |
|---|---|---|
| **Project** | Dropdown (`All Projects` + one per project found in the tickets) | Single-select, by `issue.project.id` |
| **Search** | "Search by title or code..." next to it | Part of the title or the ticket code, any case (`searchQuery` in `PriorityTasks`, which then has no search box of its own). Applies 200 ms after the last key. While searching, panels without matches hide (they stay mounted) and a summary shows next to it ("4 tickets in 2 panels", each ticket counted once) with **Clear**; with no match at all, one message with **Clear search**. With no search every panel shows, empty or not |

The bar, the panels and the search are one component, `BuildTicketPanels` (`components/build/build-ticket-panels.tsx`). Its `TicketPanel` is also used by the Dashboard for the pinned ones.

### Pinning to the Dashboard

Each ticket panel has its own **Pin** button, next to its "View all", and is pinned to the Dashboard on its own (pinning them all together lost the point of pinning: you might as well open Build). On the Dashboard they have no search: searching is here, on Build. For a while they were pinned together as one `build_tickets` panel (`20261202120001_pin_build_tickets_together.sql`); `20261204120000_pin_build_panels_one_by_one.sql` turns that pin back into the six panels, in its place.

### Sort

A **"Sort by"** button row above the list, with two options:

| Option | Label | Logic |
|---|---|---|
| `updated` (default) | Last Updated | `updatedAt` descending |
| `estimate` | Estimate Value | `estimate` descending (issues with no estimate sort last) |

No priority tiering — this is a flat sort over the filtered list.

### Editing an issue

There's no edit modal (SPA-758): a ticket is edited in `IssueDetailModal` itself (`components/client/issue-inline-edit.tsx`). Each save goes through `PATCH /issues/edit`, refreshes every list the ticket can be in, and flags it as recently updated — see [Recently Updated badge](#recently-updated-badge) below.

- **Title and description**: the pencil in the header's top right, next to the copy-link icon, opens the Description tab and turns both into fields: the title into a text field, the description into the editor. The Save under the description (or Enter in the title) saves both in one request, only what changed; Cancel (or Escape, which doesn't close the ticket) drops both. Clicking the pencil again saves if the title or the description changed and cancels if nothing did (its tooltip says which: "Save changes" or "Cancel editing"). While saving, the pencil turns into a spinner. An empty title isn't saved, and a failed save keeps what was typed.
- **Priority, status, cycle, release**: badges in the header; click one, pick a value, it saves. Cycle and release load their options when opened. Release is the ticket's Linear milestone (of its project) or Jira fix version; a ticket without a project shows no release picker. The release picker only offers upcoming releases: dated today or later, or undated (`isUpcomingRelease` in `lib/issues-api.ts`). One whose target date passed — released or past due — isn't listed, except the ticket's own release, which stays. Jira already leaves out released fix versions.

**Who can change what:**

| Field | Customer | Stakeholder | Developer | Admin |
|---|---|---|---|---|
| Title, description | ✅ while the ticket is open (not Done, Approved or Canceled) | ✅ same | ✅ | ✅ |
| Priority | ✅ | ✅ | ✅ | ✅ |
| Status (free picker) | — read-only badge; they move tickets through the guided Business Review / UAT buttons | — same | ✅ | ✅ |
| Release (or "No release", SPA-756) | ✅ | ✅ | ✅ | ✅ |
| Cycle | — read-only badge (when set) | — same | ✅ | ✅ |

Front-end only, like the rest of the role rules: `issues/edit` doesn't check who calls it.

### Create entry point

`CreateIssue` (compact mode) with `defaultType="feature"`, labeled **"Request Feature"**.

**Similar tickets, before submitting** (`components/shared/similar-tickets-warning.tsx`): Request a Feature, Report a Bug and Bulk Import search once more on submit (`findSimilarTickets`), even if the hint was dismissed or hadn't finished. If there are any, a modal lists them, each opens its ticket, and they choose Go back or Create anyway. If the search fails or takes over 10 s, the ticket is created without asking. It comes after the "no release number" modal; retrying failed Bulk Import drafts doesn't ask again.

### Suggested Features (AI-generated)

A single horizontally scrollable row of **Suggested Feature** cards on the Build page, right below the Feature Request panel, rendered by `SuggestedFeaturesRow` (`components/build/suggested-features-row.tsx`). Each card is one AI-proposed "next feature" for one Linear project in the customer's initiative, which a customer/stakeholder/admin can accept (turning it into a real Linear ticket in Backlog) or decline.

**Who sees it:** `admin`, `customer`, `stakeholder` only. Developers never fetch or see the row — accepting/declining is a product/roadmap call, not an engineering one. The same restriction is enforced server-side by `requireNonDeveloper` (`supabase/functions/suggested-features/authorize.ts`), which checks the `actorEmail` sent with every mutating request against `portal.users.role` and returns `403` otherwise.

**Empty state:** none. When there are no pending suggestions the row renders nothing at all.

#### Generation (weekly cron)

1. `pg_cron` job `suggested-features-weekly` (`supabase/migrations/20260929120000_schedule_suggested_features_cron.sql`) runs **every Monday at 06:00 UTC** and calls `POST /suggested-features/generate-all` via `pg_net`, authenticated with the `service_role_key` vault secret (same pattern as the linear-vector-sync cron — the secret must already exist in Vault).
2. `handleGenerateAllSuggestions` (`generateAllSuggestions.ts`) loops over every customer with a non-null `linear_slug` (2 customers at a time, `runWithConcurrency`). Pass `?slug={clientName}` to run for a single customer manually.
3. For each customer, `syncCustomerLinearProjects` fetches the initiative's **live** project list from Linear (and refreshes the `customers.linear_projects` snapshot as a side effect).
4. Projects that **already have a pending suggestion are skipped**, so an ignored project doesn't pile up one new card per week.
5. For every remaining project, `generateSuggestionForProject` (`generateSuggestion.ts`):
   - Fetches from Linear (`PROJECT_CONTEXT_QUERY` in `suggested-features/query.ts`) the **customer's initiative** (title and description: what the whole product is), the **project** (title, short description and its longer content, plus its status), up to 20 milestones and up to 100 issues with their state type.
   - **Only open projects get suggestions.** A project that's done (status completed or canceled, or with a completion / cancel date) is skipped (`isProjectClosed`, `ClosedProjectError`).
   - Builds a prompt with the product (initiative), the project's details, its milestones, and its tickets split into **open**, **completed** and **canceled** (up to 50 each, long texts clipped), asking for exactly **one** new feature consistent with the product that doesn't duplicate or closely overlap any of those tickets.
   - Calls the LLM through the shared AI client (`requestJson`, see [PORTAL_DOCS §12](PORTAL_DOCS.md#12-ai-features--config-driven-ai-client)) with a strict JSON schema: `{ title, description, milestoneId | null }`.
   - Only keeps `milestoneId` if it matches one of that project's real milestones. Otherwise it stores no milestone.
   - Inserts a `pending` row into `portal.suggested_features`.
6. The response summarizes each customer: `{ slug, projectsFound, created, skippedPending, skippedDone, failed }` (`skippedDone`: projects already finished). A failure on one project is logged and counted but doesn't stop the run.

`POST /suggested-features/generate` with `{ slug, projectId }` is a manual trigger for a single project (e.g. from Insomnia). `slug` is the clientName route slug and is resolved server-side to `customers.linear_slug`. For a project that's already done it answers **409** and creates nothing.

#### The card — `SuggestedFeatureCard`

`components/build/suggested-feature-card.tsx` — a dark card with an orange stripe: the title, a two-line preview of the description, the project (and milestone) it would go in, and two buttons, **View** and **Decline**. The row's own heading says "Suggested Features". The full description, the pickers and Approve are in the modal that View opens.

| Where | Element | Behavior |
|---|---|---|
| Card | **View** | Opens the modal. |
| Card / modal | **Decline** | `POST /suggested-features/decline` → status `declined`. No Linear issue is created. The card disappears. |
| Modal | Title and full description | As generated (or as left after overrides). |
| Modal | **Project** picker | Popover listing the customer's projects (lazy `fetchProjects(slug)`, only loaded when opened). Selecting one calls `PATCH /suggested-features/project`. The backend checks that the project belongs to this customer's `customers.linear_projects` and **clears the milestone**, since the old one belonged to the previous project. |
| Modal | **Release** picker | Popover listing the current project's releases (Linear milestones; lazy `fetchMilestones(projectId)`, soonest target date first, undated last) plus a "No release" option. Calls `PATCH /suggested-features/milestone`. The backend checks that the milestone belongs to the suggestion's project (`null` clears it). |
| Modal | **Approve** | Doesn't approve on click. It opens a **"Set priority to approve"** popover (Urgent / High / Medium / Low), and choosing a priority is what triggers `POST /suggested-features/accept`. |

**Accept flow** (`acceptSuggestion.ts`):
1. Resolves the project's Linear team and that team's **Backlog** state.
2. Creates the Linear issue with the suggestion's title/description, the chosen priority, its project/milestone, `stateId = Backlog`, and `cycleId: null`. Its estimate and cycle are set right after, in the background (see [Auto-prioritization](#auto-prioritization-spa-760)).
3. Best-effort `upsertIssueVector` so the new ticket shows up right away in the similar-issues hint.
4. Marks the row `accepted` with `priority`, `linear_issue_id`, `linear_issue_identifier`.
5. The frontend toasts `Created {identifier} in Backlog` and invalidates both `["suggested-features", slug]` and `["linear-issues", slug]`, so the ticket appears in the Build page's Backlog panel without a reload.

Every mutation returns `409` if the suggestion is no longer `pending`.

#### API — `supabase/functions/suggested-features/index.ts`

| Method & path | Body / query | Handler |
|---|---|---|
| `GET /suggested-features?slug=` | — | `handleListSuggestions`: pending rows for the customer's `linear_slug`, newest first |
| `POST /suggested-features/generate-all` | optional `?slug=` | `handleGenerateAllSuggestions` (cron target) |
| `POST /suggested-features/generate` | `{ slug, projectId }` | `handleGenerateSuggestion` (manual, single project) |
| `POST /suggested-features/accept` | `{ id, priority, actorEmail }` | `handleAcceptSuggestion` |
| `POST /suggested-features/decline` | `{ id, actorEmail }` | `handleDeclineSuggestion` |
| `PATCH /suggested-features/project` | `{ id, projectId, actorEmail }` | `handleUpdateSuggestionProject` |
| `PATCH /suggested-features/milestone` | `{ id, milestoneId \| null, actorEmail }` | `handleUpdateSuggestionMilestone` |

Frontend wrappers for all of these live in `lib/suggested-features-api.ts`.

#### Table — `portal.suggested_features`

| Column | Notes |
|---|---|
| `id` | uuid PK |
| `project_slug` | The customer's `linear_slug` (initiative id), always resolved server-side and never taken from the client |
| `linear_project_id` / `linear_project_name` | The project the suggestion belongs to (AI-picked initially, can be overridden) |
| `linear_milestone_id` / `linear_milestone_name` | Nullable. AI-picked or overridden, always validated against the project |
| `title` / `description` | AI-generated |
| `status` | `pending` (default) / `accepted` / `declined` |
| `priority` | `low`/`medium`/`high`/`urgent`. Only set on accept (a human choice, not an AI one) |
| `linear_issue_id` / `linear_issue_identifier` | The created Linear issue, once accepted |
| `created_at` / `updated_at` | `updated_at` maintained by trigger |

Created in `supabase/migrations/20260909120000_create_suggested_features.sql`.

---

## Panel order

Top to bottom, on Build and in `BUILD_TICKET_PANEL_IDS` (`lib/pinnable-panels.ts`), what needs the client first (SPA-767): **Input Required** (`build_product_decisions`: Business Review tickets; it was "Business Reviews", then "Clarification Needed"), **Verification Required** (`build_acceptance_testing`: UAT; it was "Acceptance Testing"), **Awaiting Deployment** (`build_done`: Approved), **Bugs**, **Recently Created** (`build_recently_created`), **Deployed** (`build_deployed`: Done and Completed, `DEPLOYED_STATUSES`, last finished first, so users see what's been deployed; its own query, as Done tickets are the most), **Unscheduled** (`build_backlog`: Backlog; it was "Refinement", and goes once tickets are scheduled automatically). The ids predate the renames and stay, so pins and saved "View all" keep working. Each panel says what it's for in italics under its title (`TICKET_PANEL_DESCRIPTIONS`, `components/build/build-ticket-panels.tsx`; also when pinned on the Dashboard): Input Required asks the client to review the open questions and design documents and clarify, after which the ticket is scheduled for development; Verification Required, to review the test results and demos and approve, after which it's scheduled for release; Awaiting Deployment, approved and waiting for the next release deployment.

## Bugs row

The first ticket panel on Build (`bugs_list`): open tickets labeled `bug` (case-insensitive; Done and Approved are left out), by priority (Urgent first), oldest first within the same one. It has no filters of its own.

## Recently Created row

`build_recently_created`: open tickets (not Done or Approved) created in the **last 14 days**, newest first, **at most 20** (`recentlyCreated` in `components/build/build-ticket-panels.tsx`, also used on the Dashboard). With a project selected, the 20 are that project's. Its tickets are usually in another panel too, so **while searching** it leaves out the ones another panel already shows (`skipDuplicatesWhileSearching`): a ticket is listed once, and the panel hides if nothing new is left.

## Awaiting Deployment row

`build_done` (it used to be "Approved" and list Done tickets too): tickets in **Approved** only, last updated first. Done and Completed tickets are in **Deployed**.

---

## Shared component: `PriorityTasks`

**Source:** `components/client/priority-tasks.tsx`

Both pages pass their filtered/sorted list into the same `PriorityTasks` component via `issuesData` + a `filterState` object (`components/client/issues.types.ts` → `FilterState`). The component owns:

- The **Filter** dropdown UI (Status / Priority / Labels / Date sections — each section only renders if its corresponding `available*` array / handler is passed in).
- A **title search box** (client-side substring match, independent of `filterState`), unless the page passes `searchQuery` (Build: one search for every panel).
- The **grid/list rendering** of issue cards, and the **Issue Detail Modal** on click.

Because `FilterState` fields are optional, each page only needs to supply the filters it actually uses — Build omits `dateFrom`/`dateTo`, Bugs omits `selectedLabels`/`availableLabels`.

---

## Recently Updated badge

A small **orange message-icon badge** appears on an issue card (top-right corner on the grid `IssueCard`, left of the branch tag on the compact `IssueListRow`) whenever the issue changed — an edit, a new/answered question or requirement update on the Clarifications tab, a new Test, a Design resource, or a Demo video/comment — since *that specific viewer* last opened it. Each member of the initiative gets their own read state; one person opening the issue does not clear it for anyone else.

**Backed by two tables:**

`portal.issue_updates` — one row per issue, the latest change:

| Column | Notes |
|---|---|
| `issue_id` | Primary key |
| `updated_by` | Email of whoever made the change |
| `updated_at` | When the change happened |
| `seen` | Unused — superseded by `portal.issue_views` below |

`portal.issue_views` — one row per (issue, viewer):

| Column | Notes |
|---|---|
| `issue_id` / `user_id` | Composite primary key |
| `viewed_at` | When this user last opened the issue |

**Write path (produces an update):** every create/answer handler across the four panels — plus the ticket's in-place edits (title, description, cycle, release) — calls `markIssueUpdated(issueId, actorEmail)` (`supabase/functions/utils/issueUpdates.ts`) after its insert succeeds, upserting the `issue_updates` row (`on_conflict=issue_id`, so repeated changes just refresh the timestamp): `handleUpdateIssue`, `handleAddComment`, `handleSetDecision` (`supabase/functions/issues/updateIsste.ts`), `handleCreateTest` (`supabase/functions/tests/index.ts`), `createDesignResource` (`supabase/functions/design-resources/createDesignResource.ts`), `createDemoVideoFromUpload`/`createDemoVideoFromEmbed`/`createComment` (`supabase/functions/demo-videos/`).

**Read path (shows the badge):**
- `useIssueUpdateBadge()` (`components/client/use-issue-update-badge.ts`) reads all of `issue_updates` plus the current user's own rows from `issue_views` (`eq("user_id", profile.id)`), and exposes `hasUnseenUpdate(issue, currentUserEmail)` / `isOwnUnseenUpdate(issue, currentUserEmail)`. An issue is unseen for a viewer when its latest `updated_at` is newer than that viewer's `viewed_at` (or they have no view row at all) and they weren't the one who made the change.
- `PriorityTasks` calls `hasUnseenUpdate(issue, profile?.email)` per issue and passes `hasUpdate` down to `IssueCard` / `IssueListRow` (`components/client/issue-cards.tsx`), which render the badge. The actor who made the change never sees their own badge.

**Clear path (marks viewed for that user only):**
- Opening the full Issue Detail Modal (`components/client/issue-detail-modal.tsx`) fires `POST /issues/seen` with `{ issueId, userId: profile.id }` → `handleMarkIssueSeen` → `markIssueViewed(issueId, userId)`, which upserts *that user's* `issue_views` row and invalidates their `["issue-views", profile.id]` query — the badge disappears only for them. Skipped when the viewer is the author of the latest change (`isOwnUnseenUpdate`), since they never had a badge to clear.

### Unseen dot on the modal's tabs (SPA-766)

Inside the Issue Detail Modal, the **Description, Chat, Tests, Clarifications, Design and Demo** tabs each get an **orange dot in their top-right corner** while they have a change this user hasn't seen: an edit of the ticket (Description: title, description, priority, cycle or release), a new chat message, test, question / answer / requirement update, design link, or demo video / comment. The dots then say which tabs changed.

**On the cards too:** grid, board, row and list cards show a small icon for each of those tabs with something new, with the same dot (`UnseenTabs`, `components/client/issue-cards.tsx`; `useUnseenTabs` reads every ticket's tabs at once). Clicking one opens the ticket on that tab; it goes away once the tab has been opened, not just the ticket. The envelope badge is hidden when the tab it's about already has its dot.

**Where a ticket opens:** clicking the card opens its usual first tab, so the dots can be seen. (It used to jump to the changed tab, which marked it seen at once, so its dot never showed.) The envelope badge still jumps to the change.

`issue_updates` / `issue_views` only know the ticket's *last* change and when the user opened the *ticket*, so the dots have their own two tables (migration `20261217120000_issue_tab_updates_and_views.sql`):

| Table | Key | Notes |
|---|---|---|
| `portal.issue_tab_updates` | `issue_id`, `tab` | `updated_at`, `updated_by` (email): the last change in that tab. Written by `markIssueUpdated` with every change, next to `issue_updates` |
| `portal.issue_tab_views` | `issue_id`, `user_id`, `tab` | `viewed_at`: when this user last opened that tab. Written by `POST /issues/seen` with `{ issueId, userId, tab }` → `markIssueTabViewed` |

Only the edge functions write them (service role); the page only reads them.

- `useIssueTabUpdates(issueId, activeTab)` (`components/client/use-issue-tab-updates.ts`) reads both for the open ticket (the updates every 30 s, so a change made while the modal is open shows up) and tells `TabButton` which tabs are unseen: changed by someone else after this user last opened the tab. Your own changes never give you a dot.
- The tab on screen never shows a dot, except **Description**: the ticket usually opens there, so its dot stays until the user goes to another tab or closes the ticket. When it has something unseen it's marked seen right away, and again if a new change arrives while it's open.
- Both tables start empty: changes from before SPA-766 show no dot.

---

## Auto-prioritization (SPA-760)

When a **bug or feature** is created in the portal (the Build page's forms, the bulk import, or an accepted suggestion), the AI estimates its effort and the ticket is put in a cycle. It happens in the background, a few seconds after the ticket is created; if something fails it's logged and the ticket stays as it was created. Works for Linear and Jira (cycle = sprint, points = story points).

**1. Effort** (`supabase/functions/lib/tickets/effortEstimate.ts`), saved as the ticket's estimate. A ticket created with an estimate keeps it.

| Points | 1 | 2 | 3 | 5 | 8 | 13 |
|---|---|---|---|---|---|---|
| Work | a few minutes | an hour | a few hours | a day | a few days | a week |

**2. Points per cycle**: the sum over the initiative's developers (`assignments` with role `developer`), by weekly hours (`allocation`).

| Hours | 5 | 10 | 20 | 40 |
|---|---|---|---|---|
| Points per cycle | 5 | 8 | 13 | 21 |

Other hours count as the step below (30 h → 13 points); under 5 h, a point per hour. Without developers the ticket gets an estimate but no cycle.

**3. Cycle** (`supabase/functions/lib/tickets/cyclePlanner.ts`). Tickets are ordered by release (soonest date first, then undated; milestones with the same number are one release), then priority, then age; tickets without a release go last. The new ticket gets the first cycle, from the current one, with room after:
- what's being worked on or finished in that cycle;
- the tickets that go before it in that order, in the cycle they're in or, without one, the first with room.

Good to know:
- **Only the new ticket is moved.** Lower tickets that haven't been started don't hold it back, so an urgent ticket gets the current cycle even if that leaves the cycle over its points: moving the others out is up to the team.
- A ticket without an estimate (old ones, or when the AI is unavailable) counts as 3 points.
- A ticket bigger than a whole cycle starts in the first empty one.
- When no existing cycle has room, it's left without one. Linear only has as many upcoming cycles as the team's settings create; Jira's sprints are created by hand.
- Linear maps the points to the nearest value of the team's estimate scale: 13 needs the extended Fibonacci scale (Linear, team settings, Estimates).
- Changing a ticket's priority, release or estimate later doesn't recalculate its cycle.

---

## Urgent ticket email (SPA-652, SLA)

When an **urgent** ticket is created in the portal, in any initiative, everyone with **`portal.users.sla_alerts = true`** gets an email: the customer must get a response within **24 hours** of the ticket's creation.

- **Who gets it:** a flag per user (migration `20261217130000_users_sla_alerts.sql`), off by default and not tied to a role, so a developer account can get it and an admin account with a placeholder email doesn't have to. It goes to the email of their portal account. Turned on in the database: `UPDATE portal.users SET sla_alerts = true WHERE email = '...'`.
- **When:** `handleCreateIssue` (`supabase/functions/issues/createIssue.ts`, the Build page's forms) when `priority` is `urgent`, and `handleAcceptSuggestion` (`supabase/functions/suggested-features/acceptSuggestion.ts`) when a suggestion is accepted as urgent. Tickets made urgent later, or created straight in Linear / Jira, don't send it.
- **What it says** (`supabase/functions/utils/slaAlerts.ts` → `notifyUrgentTicket`): who created it in the portal (name and email), when (the ticket system's creation time, in UTC), the deadline (creation + 24 h), the initiative (`customers.clientName`) and project, the ticket's code, title and description, and a link to it in Linear / Jira. The project is read back with `getIssue`, so it works for Linear and Jira customers alike.
- **Best-effort:** sent in the background (`EdgeRuntime.waitUntil`); a failure is logged and never blocks creating the ticket. With nobody flagged, it only logs a warning.

---

## File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/build/page.tsx` | Build page — all issues, project/status/label/priority filters, updated/estimate sort |
| `app/[slug]/(portal)/bugs/page.tsx` | Redirect from the old Bugs page to Build, keeping the query string |
| `components/build/ticket-request-forms.tsx` | The tabs (Request a Feature / Report a Bug) and the card around both forms |
| `components/build/feature-request-panel.tsx` / `components/bugs/bug-report-panel.tsx` | The two forms |
| `app/[slug]/(portal)/dashboard/page.tsx` | Defines `fetchIssues`, reused by both pages |
| `components/client/priority-tasks.tsx` | Shared filter dropdown + issue list/grid rendering |
| `components/client/issues.types.ts` | `Issue` and `FilterState` shared types, `STATUS_ORDER` |
| `components/client/issue-cards.tsx` | `IssueCard` / `IssueListRow` |
| `components/client/issue-inline-edit.tsx` | In-place editing in the ticket modal: title, description, cycle and release pickers (SPA-758); triggers the Recently Updated flag |
| `components/shared/create-issue.tsx` | Create Issue dialog (both pages, different `defaultType`/`label`) |
| `components/client/use-issue-update-badge.ts` | Reads `portal.issue_updates` + `portal.issue_views`, exposes `hasUnseenUpdate(issue)` per viewer |
| `components/client/use-issue-tab-updates.ts` | The modal's per-tab orange dots (SPA-766): reads `portal.issue_tab_updates` + `portal.issue_tab_views`, marks the open tab seen |
| `supabase/functions/utils/issueUpdates.ts` | `markIssueUpdated()` (writes `issue_updates` and `issue_tab_updates`) / `markIssueViewed()` (writes `issue_views`) / `markIssueTabViewed()` (writes `issue_tab_views`) |
| `supabase/functions/issues/updateIsste.ts` | `handleUpdateIssue`, `handleAddComment`, `handleSetDecision` (write the update flag), `handleMarkIssueSeen` (clears it per-user). Also exports `GET_PROJECTS_BY_IDS_QUERY` / `GET_MILESTONES_QUERY`, which the suggestion project/milestone overrides reuse |
| `components/build/suggested-features-row.tsx` | Suggested Features row: role gate (admin/customer/stakeholder), fetches pending suggestions |
| `components/build/suggested-feature-card.tsx` | Suggestion card: project/milestone pickers, enlarge dialog, Decline, Accept-by-priority |
| `lib/suggested-features-api.ts` | `SuggestedFeature` type + fetch/accept/decline/update-project/update-milestone wrappers |
| `supabase/functions/suggested-features/index.ts` | Route table for the suggested-features edge function |
| `supabase/functions/suggested-features/generateSuggestion.ts` | **AI.** Prompt + `generateSuggestionForProject` (shared by cron and manual trigger), `POST /generate` |
| `supabase/functions/suggested-features/generateAllSuggestions.ts` | Weekly cron target `POST /generate-all`: loops over customers/projects, skips projects that already have a pending suggestion and projects that are done |
| `supabase/functions/suggested-features/query.ts` | `PROJECT_CONTEXT_QUERY`: initiative + project (with status) + milestones + issues (with state type) sent to the AI |
| `supabase/functions/suggested-features/listSuggestions.ts` | `GET`: pending suggestions for a customer |
| `supabase/functions/suggested-features/acceptSuggestion.ts` | Creates the Linear issue in Backlog with the chosen priority, marks the row accepted |
| `supabase/functions/suggested-features/declineSuggestion.ts` | Marks the row declined |
| `supabase/functions/suggested-features/updateSuggestionProject.ts` | Project override, validated against `customers.linear_projects`; clears the milestone |
| `supabase/functions/suggested-features/updateSuggestionMilestone.ts` | Milestone override, validated against the suggestion's project |
| `supabase/functions/suggested-features/authorize.ts` | `requireNonDeveloper`: server-side role gate for all mutations |
| `supabase/functions/lib/tickets/autoPrioritize.ts` | Auto-prioritization (SPA-760): developer hours, saves the estimate and the cycle. Uses `effortEstimate.ts` (**AI**) and `cyclePlanner.ts` (the rules, no imports) |
| `supabase/functions/lib/aiClient.ts` | **AI.** Shared config-driven LLM client (see `PORTAL_DOCS.md` §12) |
| `supabase/migrations/20260909120000_create_suggested_features.sql` | `portal.suggested_features` table |
| `supabase/migrations/20260929120000_schedule_suggested_features_cron.sql` | Weekly `suggested-features-weekly` pg_cron job (Mon 06:00 UTC) |

---

## Ticket links (SPA-500, SPA-600)

The link icon at the top right of a ticket's detail modal copies a link to it (`issueShareUrl`, `hooks/use-issue-deep-link.ts`), opened on the tab that's showing:

```
/{slug}/monitor?ticket=SPA-123&tab=decisions
```

- **`ticket`** is the ticket's readable number (Linear identifier / Jira key; `issueCodeOf`). `tab` is optional (`description` is left out): `chat`, `decisions`, `demo`, `design`, `tests`…
- **Monitor** opens it: from its own issues when the ticket is there, else looked up by number within that initiative (`GET /issues/by-id?code=SPA-123&slug=…`, which also checks it's that customer's ticket). Not found or not theirs → "That ticket isn't available".
- **Developers** have no Monitor (`PAGE_ROLES`): the portal layout sends them to `/{slug}/developer` with the same `ticket` / `tab` (no "page isn't available" toast), and the Developer page opens it the same way.
- **Signed out:** they log in first and come back to the link (`AuthGate`), then the initiative's access check decides.
- The chat's ticket button (`ChatTicketLink`) uses the same link.

`?issueId={id}&tab=…` (the ticket's internal id) still works on Build, Monitor and the Developer page. Notifications about a ticket keep using it, on Build (`resolveLink` in `components/notifications/NotificationBell.tsx`); so do older links.

