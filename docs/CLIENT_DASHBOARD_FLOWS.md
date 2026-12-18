# Client Dashboard — Flows & How It Works

> Reference for the client-facing dashboard and everything it renders.  
> Main page: `app/[slug]/(portal)/dashboard/page.tsx` → `ClientDashboard`

---

## Who sees this dashboard

The client dashboard is the landing page for users with `role === "customer"` or `role === "stakeholder"` after login. Both roles see the same page and the same data.

### Whose panels these are

The pinned panels (which ones, their order and full width) are kept per **owner** in `portal.pinned_panels`, and an initiative's Dashboard belongs to its **customer** (`usePinnedPanelsOwnerId`, `hooks/use-pinned-panels.ts`):

| Role | Whose panels | Can change them |
|---|---|---|
| `customer` | Their own | Yes: pin / unpin (from Monitor, Build), reorder, full width, "Add default panels" |
| `admin` (viewing the initiative) | The customer's (the layout passes the initiative's slug) | Yes, the same — changes show for the customer too, and the other way round |
| `stakeholder` | The customer of the initiative in the URL (from their own assignment for it; a stakeholder can have several) | **No, read-only** (`useDashboardReadOnly`): no drag / width / unpin buttons, no "Add default panels", and no Pin to Dashboard buttons on Monitor or Build. Viewing and approving is their part; the dashboard is the customer's |

What is per user for everyone: the sidebar order (`user_layout.nav_order`) and the expand button of the panels on Build / Monitor (`user_layout.expanded_panels`, see "Expanding panels on other pages").

> The stakeholder reads the customer's `pinned_panels` rows from the browser (as admins already do), so the table's RLS has to allow that read. Its policy isn't in this repo's migrations.

The URL follows the pattern `/{clientName}/dashboard`, where `clientName` is the slug stored on the user's profile (e.g. `/acme/dashboard`).

---

## Layout & Navigation

Every page inside the portal (client, developer, admin, roadmap, etc.) shares the same shell defined in `app/[slug]/(portal)/layout.tsx`. That layout wraps all content with two things:

- **AuthGate** — checks that a valid Supabase session exists. If not, redirects to the login page (`/`), remembering this page so login brings the user back here after they log in. See `LOGIN_FLOWS.md` → "Signed out on a portal page".
- **Sidebar** — the left navigation panel (60px wide on desktop, slide-in drawer on mobile).

### Sidebar nav items per role

The sidebar renders a different set of links depending on the logged-in user's role:

| Role | Navigation items (default order) |
|---|---|
| `customer` | Dashboard, Monitor, Build, Demos, Documents, Chat, Settings |
| `stakeholder` | Dashboard, Monitor, Build, Demos, Documents, Chat (no Settings: staffing, stakeholders and billing are managed by the customer and admins) |
| `developer` | Developer, Build, Demos, Chat, Documents |
| `admin` | The selected initiative's pages (the customer's, plus Query), then an **Admin** section with Users |

The active link is highlighted based on the current URL path. On mobile, the sidebar closes automatically when a link is clicked.

### Reordering the menu (SPA-581)

Every user can put the menu items in their own order by **dragging** them: each item has a grip handle on its right (shown on hover on desktop, always shown in the mobile drawer). The keyboard works too: focus the handle, `Space` to pick it up, arrow keys to move, `Space` to drop. For admins, the initiative's pages can be reordered; the **Admin** section keeps its place.

- The order is saved per user in **`portal.user_layout.nav_order`** (`20261112120000_user_layout.sql`): the items' keys (`dashboard`, `build`, …) in their order. `user_layout` is one row per user for their own screen layout (also the widened panels, see "Expanding panels on other pages" below). RLS lets each user read and write only their own row (`portal.current_portal_user_id()`, since `portal.users.id` isn't the auth user's id). It follows the user to any browser or device.
- Applied by `orderNavItems` (`lib/user-layout.ts`): saved items first, in the saved order; any item the saved order doesn't list (a page added later, or never moved) keeps its default place after them; saved keys for pages the user doesn't have are ignored.
- Saving is optimistic: the menu changes at once, and if saving fails it goes back to the previous order with a "Couldn't save the menu order" toast (`hooks/use-user-layout.ts`).
- Built with `@dnd-kit` (`SortableNavList` / `SortableNavItem` in `components/sidebar.tsx`), the same library as the Dashboard's panels. Only the handle starts a drag (after 5 px of movement), so clicking an item still just opens it.

### Build's ticket panels

Build's ticket panels (Input Required, Verification Required, Awaiting Deployment, Bugs, Recently Created, Deployed, Unscheduled) are pinned one by one (`BUILD_TICKET_PANEL_IDS`, `lib/pinnable-panels.ts`), and can be moved and resized like any other panel. Their tickets come from `dashboardTicketPanels` (`components/dashboard/pinned-panel-renderer.tsx`), with Build's filters and sorting, and each renders with Build's `TicketPanel`. There's no search on the Dashboard (it's on Build). The drag / width / unpin buttons sit next to each panel's "View all", in the same group (`SortablePinnedPanel` hands them to the panel's header). Each panel's "View all" is saved as `dashboard:<panel id>:all`.

### Expanding panels on other pages

The Dashboard's panels have an expand button (full width ↔ half), saved in `pinned_panels.full_width`. The two-column panels on **Monitor** (Project Progress, SDLC Metrics) have the same button, next to their pin, through `PagePanel` (`components/dashboard/page-panel.tsx`). So do the two charts inside **Metrics** (Cycle Scope vs Completed, Issues by Status), on Monitor and when Metrics is pinned to the Dashboard; they can't be pinned on their own, so they have no pin, and their grid only goes two-column from `lg`, so the button shows from there. Panels that already take the full width (Build's ticket panels, the Roadmap, Metrics itself) don't need it.

- Saved per user and **per page** in `portal.user_layout.expanded_panels` as `page:panel` (e.g. `build:build_backlog`), so widening a panel on Build doesn't change it on the Dashboard, and developers (who can't pin) get it too.
- Like on the Dashboard, the button only shows from the `md` breakpoint up, where the grid has two columns.
- Optimistic like the menu order; a failed save goes back with a "Couldn't save the panel size" toast.

The bottom of the sidebar always shows the user's email, **Connected apps** for customers and stakeholders where MCP is on (connect Claude, revoke connected apps; `MCP_FLOWS.md` → "Connected apps panel"), a **Light mode / Dark mode** toggle (see "Light mode" below), and a **Logout** button that calls `supabase.auth.signOut()` and redirects to `/`.

### Light mode (SPA-615)

The portal is dark by default. **Light mode** in the sidebar (`components/theme-toggle.tsx`, under the email) switches every page to a light look, and the button then reads **Dark mode** to switch back.

- **Saved per browser, not per user:** `next-themes` (`ThemeProvider` in `app/layout.tsx`, `defaultTheme="dark"`, themes `dark` / `light`) keeps the choice in `localStorage` and puts the `light` class on `<html>`. Another browser or device starts dark again.
- **The OS / browser preference isn't followed** (`enableSystem={false}`); only the toggle changes it.
- **Colors** (`app/globals.css`, `html.light`): the brand black and cream swap places (`#111111` ↔ `#f7f4f0`), and the neutrals built on them (muted, border, sidebar, the `--surface-*` depth layers, chart grid / axis / tooltip) invert with them. The primary orange, the chart series and destructive / warning / success stay the same.
- **Panels are darker than the page** in light mode (`--surface`), with white cards on them (`--surface-raised`); in dark mode each layer is lighter than the one under it.
- **Form fields and menus are white** with dark text in light mode: inputs, textareas, select triggers and inline pickers take `FIELD_LIGHT_CLASSES`, dropdown lists `MENU_LIGHT_CLASSES` (`components/ui/field-classes.ts`, `[.light_&]:` Tailwind variants). New fields should use them too.
- **Dropdowns scroll with the mouse wheel inside modals.** Popovers (`components/ui/popover.tsx`, used by `InlineSelect` and every picker) are portaled to `<body>`, outside an open Dialog, whose scroll lock would swallow wheel/touch scrolling there; `PopoverContent` stops those events from reaching it. Select and DropdownMenu handle their own scroll lock and never had the problem.
- **Ticket cards** (`.light-card*` in `globals.css`) are built on the `--surface-*` tokens, so they follow the theme without changes.
- The toggle only renders once mounted (the theme is only known in the browser), so the server's label can't differ from the client's.

---

## Data loaded on mount

When `ClientDashboard` mounts, two separate queries fire:

### 1. Issues — `GET /issues?slug={slug}&ticket_statuses={...}`

Fetches all issues belonging to the customer's Linear workspace identified by `slug`. The slug is resolved in this order of priority:
1. `CustomerSlugContext` (set when an admin or developer is previewing a customer's dashboard)
2. `urlSlug` from the URL params
3. `profile.linear_slug` from the user's profile

The full list of issues is stored as `allIssues` and used by all four dashboard cards.

### 2. Decision counts — `GET /decisions/counts?user_email={email}`

Fetches the number of **unanswered questions** per issue for the logged-in user. This powers the yellow badge shown on issue cards when a developer has asked a question that hasn't been answered yet.

This query **refetches automatically every 30 seconds** so the badges stay up to date without a manual refresh.

---

## Project filter

At the top of the dashboard there is a row of **project filter buttons** — one for "All" and one per unique project found across the issues list (extracted from `issue.project.id / issue.project.name`).

- Clicking a project button toggles it on/off. Multiple projects can be selected at once.
- Clicking **All** clears the filter and shows every issue.
- The filter is local state only — no API call is made when switching.
- When a filter is active, all four dashboard cards only show issues that belong to the selected project(s).

---

## New project Request button

To the right of the project filters sits the **New project Request** button (`components/client/request-project-dialog.tsx`). Unlike the Build/Bugs pages, the Dashboard does not use `CreateIssue` — this button opens its own lightweight dialog instead:

- A blue info banner explains the flow: *"Tell us about your idea and we'll email our team the details — no need to set anything up yourself."*
- **Title** — required
- **Description** *(optional)* — rich text editor (same `RichTextEditor` used for Feature Request descriptions), so the client can format their idea

On submit, it calls `POST /project-requests` with `{ title, description?, requestedBy, slug }`. The backend (`supabase/functions/project-requests/`) does **not** touch Linear — it fetches every `portal.users` row with `role === "admin"` and emails each one the request details via Resend. A success toast confirms the email was sent and the dialog resets.

See `docs/FEATURES_FLOWS.md` (section "New Project Request") for the full flow, including the API contract.

---

## Ask your app anything

At the top of the page, above the cards: `AskProject` (`components/dashboard/ask-project.tsx`, `hero`): a title and the question box, centered, nearly the height of the screen, so the first card only peeks in below. Once asked, they move to the top and the answer shows under them. A plain-text question about this client's documents, test cases and issues, answered in plain text with the sources it came from, or "not found". It calls `POST /ask` only when the user asks, not on page load. Full write-up: `ASK_FLOWS.md`.

Below it, above the pinned panels, "View your dashboard" with two down arrows (animated, unless reduced motion is on) and a divider: there's more to scroll to.

---

## Dashboard Cards

The main content area is a **2-column grid** (stacks to 1 column on mobile) with four cards:

### 1. Project Progress — `ProgressPieChart`

**Source:** `components/client/progress-pie-chart.tsx`

Displays a donut chart showing how many issues are in each status (Backlog, Planning, Development, QA, UAT, Done, etc.). Each status slice has a distinct color.

Below the chart, a two-column legend lists every status with its count next to the name. At the bottom there are two summary numbers:
- **Total Tasks** — the total count of all issues
- **Completion** — the percentage of issues in `Done` or `Completed` status

The chart is computed from `allIssues` entirely on the client — no extra API call.

### 2. SDLC Metrics — `SoftwareKPIs`

**Source:** `components/roadmap/software-kpis.tsx`

> "SDLC Metrics" is the user-facing name only — the table (`dora_metrics`), edge functions (`dora/`, `get-dora-metrics/`, `manual-metrics/`), and internal identifiers (`DoraMetric`, `dorametrics_id`, the `["dora-metrics"]` query key) still say "dora"; that rename hasn't happened.

Shows nine **engineering metrics** for the customer's team in a 3x3 grid, fetched from `GET /get-dora-metrics?linear_name={slug}` (plus two manually-entered ones):

| Metric | What it measures |
|---|---|
| **Deploy Frequency** | Count of `feat/`/`fix/` merges whose squash commit is confirmed reachable on `main`. Shows last 30-day and 90-day counts |
| **Lead Time for Changes** | Average hours from branch creation to squash-merge, `feat/` branches only |
| **MTTR** (Mean Time to Restore) | Average hours from (the last `feat/` branch's close time before this fix) to (this `fix/` branch's completion) — despite the classic DORA name, this is not literally "recovery from a production incident," but it does measure how long the system was left in a broken state, which is distinct from Fix Cycle Time below |
| **Change Failure Rate** | % of non-hotfix deployments immediately followed by a hotfix deployment |
| **Feature Cycle Time** | Average hours from branch creation to squash-merge, `feat/` branches only — currently the same computation as Lead Time for Changes (Lead Time hasn't yet been redefined to "staging→main merge time" per the newer spec) |
| **Fix Cycle Time** | Average hours from branch creation to squash-merge, `fix/` branches only — how long the fix itself took to write once started, distinct from MTTR above |
| **Defect Escape Rate** | `total fix/ branches / (total fix/ + total feat/ branches)`, counted over all branch-event history — the share of merged work that was a bug fix rather than a new feature |
| **Code Coverage** | Entered by hand by an admin or developer via `PATCH manual-metrics` (0–100%) — never computed |
| **Sonar Quality Gate** | Entered by hand by an admin or developer via `PATCH manual-metrics` (`pass`/`fail`) — never computed |

Each tile is color-coded green/yellow/red against a per-metric good/mid/bad threshold (`KPI_THRESHOLDS` in `software-kpis.tsx`), linearly interpolated so in-between values render as in-between shades.

If no metrics are available yet, the card shows "No metrics available."

**The first seven are not derived from GitHub issues.** They come from Git branch and commit history in `supabase/functions/dora/`. Full pipeline diagram: `supabase/functions/dora/diagrams/dora-flow.mmd`. Code Coverage and Sonar Quality Gate come from `supabase/functions/manual-metrics/` instead — see below.

**Calculation notes — Lead Time for Changes / MTTR:** a PR only counts if its **title** (`pr.title`, not `pr.head.ref`) starts with `feat/` (Lead Time) or `fix/` (MTTR) and contains a Linear id, e.g. `feat/SPA-123-add-login`. It's checked against the title because every PR here is opened staging→main, so `pr.head.ref` is always the literal string `"staging"` and carries no branch identity — the working branch is created with the same name that later becomes the PR title, which is what makes title-matching work. For each qualifying merged PR:
- **Dev start** (`branch_created_at`) — the branch-creation timestamp recorded in `portal.dora_branch_events`, captured by the `github-webhook` function (GitHub `create` event) or, when no webhook is registered, by `dora/events.ts` polling GitHub's events feed. If neither caught it, it falls back to the earliest commit date on the PR (`dev_start_source: "first_commit_fallback"` in the raw result).
- **Dev completion** — the merge timestamp, only counted once `isSquashMergeForPR` confirms the merge actually landed as a squash commit (a regular merge commit or rebase is excluded).
- The metric value is `dev_completed_at - branch_created_at` in hours, averaged across all matching branches.

See `supabase/functions/dora/lifecycle.ts` (shared by `leadTime.ts` and `mttr.ts`).

**Calculation notes — Deploy Frequency:** same title-based `feat/`/`fix/` qualification as above, plus confirmation via GitHub's compare API that the squash commit is reachable on `main` (`isCommitOnMain`). There is no CI-status gate. See `supabase/functions/dora/deployFreq.ts`.

**Calculation notes — Change Failure Rate:** the only metric that still looks at **all** merged PRs (not just `feat/`/`fix/`) and at PR title/commits/labels rather than a qualifying-branch check. A PR is treated as a "hotfix" when its title, labels, or commit messages start with `revert`, `hotfix`, `rollback`, `bugfix`, `fix/`, or `fix:`, or the title matches `fix: SPA-<id>`, **or** the title is itself a qualifying `fix/`-type title (added once `fix/` PRs became first-class qualifying work for the other three metrics, so CFR still flags them as "reactive work" even without any other hotfix signal). A non-hotfix deployment counts as "failed" if the next chronological deployment is a hotfix. See `supabase/functions/dora/cfr.ts` (`ERROR_SIGNALS`, `isHotfix` in `github.ts`) — unchanged by the Git-history migration.

**Calculation notes — Feature Cycle Time / Fix Cycle Time:** same `branch_created_at → dev_completed_at` join logic as Lead Time/MTTR above, just scoped to `feat/` (`featureCycleTime.ts`) and `fix/` (`fixCycleTime.ts`) branches respectively. Feature Cycle Time is, today, computationally identical to Lead Time for Changes — they'll diverge once Lead Time is redefined to "staging→main merge time."

**Calculation notes — MTTR vs. Fix Cycle Time:** these look similar but measure different things. MTTR (`mttr.ts`) does **not** use the fix branch's own creation time — it looks up the `closed_date` of the last `feat` branch that shipped before this fix (`getLastFeatClosedBefore` in `db.ts`) as the "incident start," then measures time until this fix completes. Fix Cycle Time (`fixCycleTime.ts`) measures only the fix branch's own lifetime (its own `branch_created_at → dev_completed_at`), i.e. how long the developer took to write the fix once they started it.

**Calculation notes — Defect Escape Rate:** `total_fix / (total_fix + total_feat)`, computed via `getBranchTypeCount` (`db.ts`) over all of that repo's `portal.dora_branch_events` history — not scoped to the run's since-window like the metrics above. See `supabase/functions/dora/defectEscape.ts`.

**Calculation notes — Code Coverage / Sonar Quality Gate:** not computed at all, and neither tool is integrated with the portal. Code Coverage is the test-coverage % from whatever coverage tool the customer's own repo uses (Jest/Vitest + a coverage reporter, Istanbul, etc.); Sonar Quality Gate is the pass/fail result of that repo's SonarQube/SonarCloud Quality Gate check. An admin or developer reads the value off the customer's coverage report / Sonar dashboard themselves and types it in — there's no webhook or API pull from either tool. `supabase/functions/manual-metrics/` exposes a `PATCH` that writes directly onto `dora_metrics.code_coverage_details`/`sonar_quality_gate_details`; the entry point in the UI is the "Edit" link on each tile in `SoftwareKPIs`, shown only to admin/developer roles. It only ever touches those two columns, so a scheduled `dora` cron run can never overwrite a manually-entered value, and vice versa this endpoint never affects any computed metric. The customer must already have a `dora_metrics` row (i.e. the `dora` cron has run at least once for them) before a value can be set.

**How `dora` is triggered:** on its **own cron**, decoupled from `issueMetrics` — `POST /dora { method: "allCustomers" }` iterates every customer with a `linear_slug` and `project_url`, since GitHub's API is slower/more rate-limited than Linear's and shouldn't share a run/timeout budget with it. (`issueMetrics` no longer triggers `dora` at the end of its own run — a stale comment to that effect still lives in `createCustomerFlow.ts`, but the code it describes is gone, so a newly created customer's SDLC numbers populate on the next `dora` cron run, not immediately.) Each run also polls GitHub's events feed for new branch-creation events before computing metrics. CFR and Defect Escape Rate are recomputed from scratch each run (CFR is a sliding window over the last `limit` merged PRs; Defect Escape Rate re-counts all branch-event history). Lead Time, MTTR, Deploy Frequency, Feature Cycle Time, and Fix Cycle Time are cumulative: each run fetches PRs merged within a since-window that's always **at least 90 days**, extended further back if that customer hasn't run successfully in longer than that — a self-healing floor that replaced an earlier fixed 24h window which could permanently drop merges from a missed run. Code Coverage and Sonar Quality Gate are untouched by any `dora` run.

### 3. Business Review — `PriorityTasks` (Business Review)

**Source:** `components/client/priority-tasks.tsx` + `components/client/issue-detail-modal.tsx`

Shows all issues currently in the **Business Review** state. These are issues where the team has written the user stories and acceptance criteria and is waiting for the client to review and approve them before development starts.

Issues are sorted by question count — those with the most unanswered questions appear first.

Clicking any issue card opens the **Issue Detail Modal** with up to six tabs: Description, Chat, Tests, Clarifications, Design, and Demo (Design is hidden for Bug issues; Demo shows for both). See `app/docs/FEATURES_FLOWS.md` for the full interaction flows inside the modal.

The **chat icon** on each card navigates to the Chat page with that issue pre-selected (via `?newChat=...` query param).

### 4. Acceptance Testing — `PriorityTasks` (UAT)

**Source:** `components/client/priority-tasks.tsx` + `components/client/issue-detail-modal.tsx`

Shows all issues currently in the **UAT** state. These are issues that have been built, passed internal QA, and are now ready for the client to test and sign off on.

Same interaction model as the Business Review card — clicking an issue opens the modal where the client can record UAT test results in the Tests tab.

Issues are also sorted by question count descending.

---

## Opening the chat from a card

Each issue card has a small chat icon button (visible on hover). Clicking it navigates to the chat page and opens a new conversation pre-titled with the issue identifier and name. The routing logic strips the last segment of the current URL and replaces it with `/chat`:

```
/acme/dashboard  →  /acme/chat?newChat=SPA-42%20Fix%20login%20bug
```

---

## Full data flow on page load

```
User lands on /{slug}/dashboard
          │
          ├── AuthGate checks Supabase session → if invalid, redirect to /
          │
          ├── Sidebar renders with role-based nav
          │
          ├── GET /issues?slug={slug}
          │     → allIssues populated
          │     → projects list extracted
          │     → businessReviewIssues filtered (state === "Business Review")
          │     → uatIssues filtered (state === "UAT")
          │
          ├── GET /decisions/counts?user_email={email}  (refetches every 30s)
          │     → questionCounts map populated
          │     → badge numbers shown on issue cards
          │
          └── GET /get-dora-metrics?linear_name={slug}
                → SDLC metrics card populated
```

---

## File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/dashboard/page.tsx` | Main client dashboard page |
| `app/[slug]/(portal)/layout.tsx` | Shared layout — AuthGate, Sidebar, ConsentProvider |
| `components/sidebar.tsx` | Sidebar with role-based navigation, drag-to-reorder items (SPA-581), and logout |
| `lib/user-layout.ts` / `hooks/use-user-layout.ts` | Each user's screen layout (`portal.user_layout`): menu order and widened panels — how they're applied, and reading/saving them |
| `components/dashboard/page-panel.tsx` | `PagePanel`: a Build / Monitor panel with the expand button and the pin |
| `components/headerDashboard.tsx` | Sticky top header with title, subtitle, and mobile menu toggle |
| `components/client/progress-pie-chart.tsx` | Project Progress donut chart |
| `components/roadmap/software-kpis.tsx` | SDLC Metrics card |
| `components/dashboard/ask-project.tsx` | "Ask your app anything" panel at the top (global query, `ASK_FLOWS.md`) |
| `supabase/functions/manual-metrics/` | `PATCH` endpoint for the 2 manually-entered SDLC metrics (Code Coverage, Sonar Quality Gate) |
| `components/client/priority-tasks.tsx` | Reusable issue list — used for both Business Review and Acceptance Testing |
| `components/client/issue-detail-modal.tsx` | Issue detail modal with Description / Chat / Tests / Clarifications / Design / Demo tabs |
| `components/client/issue-cards.tsx` | Individual issue card and list row components |
| `components/client/request-project-dialog.tsx` | "New project Request" dialog — emails admins instead of creating in Linear |
| `supabase/functions/project-requests/createProjectRequest.ts` | Looks up `role === "admin"` users and triggers the notification email |
| `supabase/functions/project-requests/sendProjectRequestMail.ts` | Resend email template for project requests |
| `context/UserContext.tsx` | Provides `profile` (role, email, id, linear_slug) |
| `context/CustomerSlugContext.tsx` | Provides the active customer slug when admin/dev is previewing a customer |
