# Admin Panel — Flows & How It Works

> Reference file for the portal's administration panel.  
> Main page: `app/admin/users/page.tsx` → `AdminUsersPage`

---

## Access & Security

The admin panel is only accessible to users with `role === "admin"`.  
If anyone tries to open it with a different role, the component renders a "Not authorized" message and stops there.  
The role comes from the global `UserContext`, which loads the user profile from Supabase on login.

> Admin accounts are created directly in the **Supabase Authentication UI** — not through the portal itself.

---

## Page Structure

The page has **two views** toggled from a switcher at the top: **Users** and **Projects**.

There is no top-right "Add X" button row anymore — each role gets its own **"Add {role}"** dashed-border button at the bottom of that role's own section in the Users view (see below). There's no "Add Admin" — that role has no creation flow in this UI at all (admins are created directly in Supabase Auth).

---

## Users View

### Layout

`GET /users` loads every registered user once, on mount. Rather than one combined, role-filterable list, the view renders **four separate, always-visible cards** — one per role (Admin, Developer, Customer, Stakeholder), each listing only that role's matching users. There's no way to hide a role section; the single **text search** box (by email or username, client-side, no extra API calls) narrows the members shown within all four simultaneously. There is no separate role-filter control — search is the only filter.

Each user row shows an initials avatar (from the email) and their email — **no colored role badge**, since which card a row is under already conveys the role.

### Row actions

- **View Profile** (developers only) — opens `ViewDeveloperProfileModal`, to the left of Edit Profile.
- **Edit Profile** (developers only) — opens `EditDeveloperProfileModal`.
- **Profile** (customers) — opens `EditClientModal`. Unlike the developer's separate View/Edit pair, this is a single modal: it opens read-only, with an **Edit** button in the header (same outline/orange treatment as the developer profile modal's own Edit button) to switch into editing — see "Customer Profile" below.
- **Profile** (stakeholders) — opens `ViewStakeholderModal` / `EditStakeholderModal`, the same separate View/Edit pair as the developer profile — see "Stakeholder Profile" below.
- **Assign** (developers and stakeholders only) — opens `AssignCustomerModal`.
- **Resend account email** (📧 icon, every role) — a dropdown with **"Resend invite"** and **"Send password reset"**. See below.
- **Expand arrow** (developers only) — see "Expanding a user" below. Customers and stakeholders have no expand affordance in this view at all (a customer's assignees are only visible via the Projects view instead).

On screens `sm` and up, View Profile/Edit Profile/Profile/Assign only appear on row hover; the Resend-email and Expand buttons are always visible.

### Resend Account Email

**Source:** `supabase/functions/users/resendAccountEmail.ts`, `PATCH`-less action: `POST /users?type=resend-account-email` with `{ id, emailType: "invite" | "reset" }`.

Lets an admin re-trigger the account-setup email for **any existing user of any role** without touching `users`/`customers` at all — it only re-resolves the Supabase Auth user and re-sends the email, so (unlike the old workaround of re-running customer creation with the same email) it can never create a duplicate record. Useful when a user's original 24h invite link expired before they opened it. The admin picks which copy to send (invite vs. password-reset copy); both redirect to the same `/set-password` page under the hood. A toast confirms which email address it was sent to, or shows the error if the user's auth account couldn't be resolved.

### Expanding a user

Clicking the arrow on a **developer** row opens a panel showing the customers they're assigned to, with join date and weekly hours (`GET /assignments?developer={id}`, loaded on demand, not prefetched). This is developer-only now — customer and stakeholder rows have no expand button in the Users view.

---

## Projects View

This view presents the same assignment data but organized **from the customer's perspective**.

Each block represents a **customer** and lists everyone assigned to them, **customer first, then stakeholders, then developers** — email, role, join date, and weekly hours (weekly hours only shown for developers).

If a customer has no one assigned, the block shows "No assignees."

`GET /assignments?customer_id=id1,id2,...` (all customer ids collected first, one batched request) actually fires as soon as the customer list is known — it isn't gated behind switching to this view, so by the time an admin clicks over to Projects the data has often already loaded.

---

## Add Developer — `AddDeveloperModal`

**Opened by:** `Add Developer` button in the page header.

The admin fills in:

| Field | Required | Notes |
|---|---|---|
| Email | ✅ Yes | Used as the login identifier |
| First name | No | |
| Last name | No | |
| Username | No | Sent as `clientName` |
| Phone number | No | |
| Developer Type | ✅ Yes (defaults to Spark & Co FDE) | Toggle: **Spark & Co FDE** or **Internal** |
| Rate amount + Rate type | Only shown/required when **Internal** | Rate type is Hourly, Monthly, or Annual |

**Developer Type** determines billing treatment: **Spark & Co FDE** developers are billed to customers through their Stripe subscription (unchanged, still fully manual). **Internal** developers are not customer-billed — instead the admin sets an internal `rate_amount`/`rate_type`, stored for record-keeping only. This is purely a categorization + data field right now; no billing/invoice computation reads it yet. Hourly billing (SPA-754) has its own rate per developer per initiative, set in the client's Settings → Billing (`portal.customer_hourly_rates`) — see `docs/SETTINGS_FLOWS.md`.

On confirm, calls `POST /users?type=developer` with `{ email, role: "developer", origin, developerType, ...(internal && { rateAmount, rateType }), ...optionalFields }`.  
The `origin` field is the portal's URL (e.g. `https://app.sparkco.io`), which the backend uses to build the invitation link in the welcome email.

**Backend side-effect:** `createUser.ts` upserts a `portal.developers` row (`user_id`, `developer_type`, `rate_amount`, `rate_type`) right after the `users` row is created — `rate_amount`/`rate_type` are only persisted when `developer_type = "internal"`. This is the same table `bio`/`tech_stack` live on (see Edit Developer Profile below), but Developer Type/Rate are only set at creation time — not currently editable from `EditDeveloperProfileModal`.

The new user receives an **invitation email** with a link to set their password and access the portal.  
On success, the user list refreshes automatically.

---

## Add Customer — `AddClientModal`

**Opened by:** `Add Customer` button in the page header.

This is the most complete flow because a customer requires two external integrations:

| Field | Required | Notes |
|---|---|---|
| Client name | ✅ Yes | Sent as `clientName` — display name seen by developers, and the "who's this row" fallback used across the portal wherever a customer name is shown |
| Email | ✅ Yes | |
| Ticket System | ✅ Yes | `Linear` (default) or `Jira` — where this customer's tickets live. See `docs/TICKET_SYSTEMS.md` |
| Linear Slug / Jira project key | ✅ Yes | Sent as `linear_slug`. The label follows the ticket system: the Linear initiative slug, or the Jira project key (the letters before ticket numbers, e.g. `ACME`) — needed to create and list issues |
| Jira URL | Jira only | e.g. `https://acme.atlassian.net` |
| Jira account email | Jira only | The account the portal connects with (ideally a bot user), not the customer's portal login |
| API token | Jira only | That account's Atlassian API token. Stored in Supabase Vault, never shown again |
| First name | No | |
| Last name | No | |
| Phone number | No | |
| Stripe Customer ID | No | Sent as `customer_id`, only included in the request at all if non-empty. Used for billing once set — a customer can be created without one and have it added later |

> **Important:** The "Create" button stays disabled until Client name, Email and the ticket system fields are filled in. **Stripe Customer ID is not required to create a customer** — this changed from an earlier version where it was mandatory.

**Test connection** (Jira only) checks the email and token, then that the project exists and the account can see it, and shows "Connected as {name} · {project}" or what failed. Saving runs the same check first: if it fails, nothing is created.

On confirm, calls `POST /users?type=customer` with all fields.  
The customer receives an invitation email, just like developers.

The `linear_slug` is critical: without it the customer won't see their issues in the portal, and the team won't be able to create requests under their workspace.

**Backend side-effects (`createCustomerFlow`, `supabase/functions/users/createCustomerFlow.ts`):**

0. Resolves the ticket system (`resolveTicketSystem` in `ticketSystemSettings.ts`). For Jira, it validates the fields and tests the connection before anything is created.
1. Creates the `customers` row with `linear_slug`, `clientName`, and the Stripe ID. For Jira, it then saves `systems.tickets = "jira"` and `systems.jira = { base_url, email }`, and stores the token in Vault (`portal.set_ticket_token`); if that fails, the Auth user and `customers` row are removed again.
2. **Linear customers only:** looks up the Linear initiative identified by `linear_slug`, collects its projects (`linear_projects`), and for each project scans its issues' attachments for a linked GitHub issue/PR to derive the repo's GitHub URL (`project_url`). Both are saved back onto the `customers` row. This step is best-effort — if Linear lookups fail or return nothing, customer creation still succeeds.
3. Upserts the `users` row for the customer and sends the invite email.
4. If `linear_projects`/`project_url` were successfully populated, fires `POST /functions/v1/issueMetrics` (no body) to immediately compute Linear cycle/issue metrics for the new customer. This **no longer** cascades into SDLC metrics — `issueMetrics` and `dora` were decoupled onto separate crons (GitHub's API is slower/more rate-limited than Linear's), so this customer's SDLC metric tiles stay empty until the next scheduled `dora` cron run picks them up, not immediately. See `app/docs/ROADMAP_FLOWS.md` for how `dora`'s own cron and since-window work.

---

## Add Stakeholder — `AddStakeholderModal`

**Opened by:** `Add Stakeholder` button in the page header.

A stakeholder is someone on the client side who can view the portal and approve things, but is not the primary contact. The flow is identical to adding a developer:

| Field | Required | Notes |
|---|---|---|
| Email | ✅ Yes | |
| First name | No | |
| Last name | No | |
| Username | No | Sent as `userName` |
| Phone number | No | |

On confirm, calls `POST /users?type=stakeholder` with `{ email, role: "stakeholder", origin, ...optionalFields }`.

**Not only admins:** the customer can add stakeholders too, from **Settings → Stakeholders** on their own initiative (`components/settings/add-stakeholder-modal.tsx`). It creates the user, assigns them to that customer (`POST /assignments`, `role: "stakeholder"`) and emails the admins (`POST /stakeholder-notifications`). A stakeholder belongs to a single customer.

---

## Assign a Developer or Stakeholder to a Customer — `AssignCustomerModal`

**Opened by:** The **Assign** button that appears on hover over any `developer` or `stakeholder` row in the user list.

This is the step that **connects** a team member to a customer. Without this assignment, the developer won't see the customer's issues and won't appear in their portal.

### What the modal shows

First it loads and displays the user's **current assignments** — the customers they're already linked to, with weekly hours. Already-assigned customers appear disabled in the dropdown to prevent duplicates.

### Creating a new assignment

1. Select the customer from the dropdown.
2. If assigning a **developer**, enter the weekly hour commitment (`allocation`). This field does not appear for stakeholders.
3. Click **Assign**.

Calls `POST /assignments` with `{ user_id, customer_id, role, allocation }`.

On success:
- The user list refreshes
- The expanded assignment panel for that user also updates
- The modal closes

---

## View Developer Profile — `ViewDeveloperProfileModal`

**Opened by:** The **View Profile** button that appears on hover over any `developer` row, immediately to the left of **Edit Profile**.

Renders the exact same popup customers see on the Staffing tab — `DeveloperDetailsModal` (`components/settings/developer-details-modal.tsx`) — so admins can preview what a developer's card looks like without leaving the Users list.

On open, calls `GET /users?type=developer-profile&userId={id}` to load `bio`/`tech_stack` and feeds them into `DeveloperDetailsModal` along with the row's name/email/role already in memory (no `joined` date, since this view isn't scoped to a specific customer assignment). The dialog opens immediately and fills in bio/tech stack once the fetch resolves.

---

## Edit Developer Profile — `EditDeveloperProfileModal`

**Opened by:** The **Edit Profile** button that appears on hover over any `developer` row in the user list (not shown for other roles).

Lets an admin set the **bio** and **tech stack** shown to customers on the developer's Staffing card popup (see `SETTINGS_FLOWS.md` → Developer Details popup). These fields live on `portal.developers`, not `portal.users`, and are **not** part of the Add Developer flow — a developer's `portal.developers` row may not exist yet, so the save upserts it.

### What the modal shows

On open, calls `GET /users?type=developer-profile&userId={id}` to load the developer's current `bio` and `tech_stack`. While loading, the form shows a loading state.

### Editing

- **Bio** — free-text textarea.
- **Tech Stack** — type a technology and press Enter (or `,`) to add it as a plate/chip; click the `×` on a chip to remove it; **drag a chip by its grip handle to reorder** the stack. Rendered by the shared `TechStackPicker` (`components/shared/tech-stack-picker.tsx`, same `@dnd-kit` sortable-list mechanism as the Steps editor in the issue detail modal's Tests tab, laid out as a wrapping row of pills instead of a stacked list). This same picker is also used by the customer-facing Add Developer modal (`SETTINGS_FLOWS.md` → Add Developer button). The saved order is what's shown on the Staffing card popup.

### Saving

Click **Save Changes** → `PATCH /users?type=developer-profile` with `{ userId, bio, tech_stack }`. The backend upserts onto `portal.developers` keyed by `user_id` (`onConflict: "user_id"`), so it works whether or not a row already exists for that developer.

On success, the `developer-profile` and `assignments` queries are invalidated so any open Staffing views pick up the change, and the modal closes.

---

## Customer Profile — `EditClientModal`

**Opened by:** The **Profile** button on any `customer` row.

The only editable place for a customer's own contact/identity fields and Linear routing — previously customer rows had no edit affordance at all (Add Customer was the only touch point). Opens **read-only** by default (`ProfileField` rows: First/Last Name, Client Name, Email, Phone, Linear Slug, Preview Links) with an **Edit** button in the header (outline, orange border/text, `Pencil` icon — matching the developer profile modal's own Edit button) to switch into editing; **Cancel** while editing discards the draft and drops back to the read-only view rather than closing the dialog. The dialog also widens automatically the moment editing starts (same breakpoints as the expand toggle), since the edit form has more fields than comfortably fit at the read-only width.

### Editing

- **First/Last Name, Phone** — `portal.users` fields.
- **Client Name, Linear Slug / Jira project key** — `portal.customers` fields; both required, non-empty.
- **Ticket System and Jira connection** — the same fields as Add Customer (shared `TicketSystemFields`). The read-only view shows the ticket system, and for Jira the URL and account email. When editing, a blank API token keeps the stored one; **changing the Jira URL requires the token again**. Saving tests the Jira connection first. Switching back to Linear deletes the stored token. Admin-only.
- **Email** — changes the user's actual login email (Supabase Auth), not just a display field.
- **Preview Links** — see below.

**Stripe Customer ID is deliberately not here** — it has its own dedicated flow (`components/settings/billing-section.tsx`, which also makes real Stripe API calls via `stripe-edit`), so it isn't duplicated into this generic profile form. The same goes for how the client is charged (flat rate or hourly, currency, developer rates, generating hourly invoices): that's in the client's Settings → Billing.

### Saving

Two sequential `PATCH` calls, both with the admin's real session token attached (`supabase.auth.getSession()` — the anon key API_JSON_HEADERS ships by default isn't a real session, and the backend needs to verify the caller is actually an admin):

1. `PATCH /users?type=customer` — `{ customer_id, clientName, ticket_system, linear_slug, jira?: { base_url, email, api_token? }, preview_links }`.
2. `PATCH /users` (generic) — `{ id, email, firstName, lastName, phoneNumber }`.

On success both `users` and `customers` queries are invalidated and the modal closes.

### Preview Links

An array of `{ url, text }` pairs stored on `portal.customers.preview_links` (jsonb) — e.g. a link to the customer's test environment. Shown at the top of **every one of that customer's issues' Demo tab** (`components/client/preview-links-banner.tsx` → `PreviewLinksBanner`, fetched via `GET /users?type=customer-preview-links&slug={clientName}`), for **every role** (customer, stakeholder, developer, admin) — not just here. Also shown at the top of the Demos sidebar page (`/{slug}/demos`, `app/[slug]/(portal)/demos/page.tsx`; see `app/docs/DEMOS_FLOWS.md`).

- **Admin/developer-only to set** — `updateCustomer.ts` rejects a `preview_links` write from anyone whose resolved caller role isn't `admin` or `developer`, even though a customer is otherwise allowed to touch their own record (clientName) through this same endpoint. A developer's write is additionally scoped to a preview-links-only body (no `clientName`/`linear_slug`/`stripe_customer_id` alongside it) — developers have no `customerId` of their own to check ownership against, so widening the bypass to the whole endpoint would let one edit an unrelated customer's identity fields too.
- **Inline editor** — `PreviewLinksBanner` itself now renders a small "Edit"/"Add" affordance for admin/developer viewers (Demo tab, Demos dashboard), not just `EditClientModal` — same validation, same `PATCH /users?type=customer` call, just saved from wherever they're already looking at the customer's tickets instead of navigating to Admin → Users.
- **Validated server-side**: each entry needs both a non-empty `text` and a `url` that parses as an actual `http(s)` URL; a row left completely blank in the UI is silently dropped rather than blocking the save, but a half-filled one (only `text` or only `url`) is rejected with a clear error.
- Rendered as `{text}: {url}`, clickable, opening in a new tab.

---

## Stakeholder Profile — `ViewStakeholderModal` / `EditStakeholderModal`

**Opened by:** The **Profile** button on any `stakeholder` row — opens `ViewStakeholderModal` (read-only), same separate View/Edit pair as the developer profile (not the customer's single-modal toggle). Its **Edit** button (header, outline/orange, same treatment as `DeveloperDetailsModal`'s) swaps to `EditStakeholderModal` for the actual form (First/Last Name, Username, Email, Phone — all `portal.users` fields). Which initiative a stakeholder is assigned to stays out of both modals; that's still the separate **Assign** button/`AssignCustomerModal` flow.

### Saving

`PATCH /users` (generic) with `{ id, email, firstName, lastName, userName, phoneNumber }` — also needs the admin's real session token (not just the anon key) since changing `email` triggers the same login-email-change check `updateUser.ts` applies everywhere.

---

## Receiving a Spark & Co FDE Developer Request

Customers can request a Spark & Co FDE developer for their own initiative from the Staffing tab of their Settings page (see `SETTINGS_FLOWS.md` → Add Developer button → Spark & Co FDE). That flow does **not** create a user or assignment — it's a notification only.

When a customer submits the request, `POST /developer-requests` looks up every `role: "admin"` user in `portal.users` and emails each one (role needed, weekly hours if given, notes, and which customer requested it).

**To fulfill a request:** go to the Admin Panel → `Add Developer` (creating a `spark_fde`-type developer, the default) → then hover their row → `Assign` → select the requesting customer and set the weekly hours.

---

## Full Flow: Onboarding a New Client

Recommended order when bringing a new customer into the system:

```
1. Create the Customer
   → Requires email + ticket system (Linear slug, or Jira URL + account + token + project key); Stripe ID optional
   → Customer receives an invitation email

2. Create the Developers who will work on the project
   → Only requires email
   → Each developer receives an invitation email

3. (Optional) Create additional Stakeholders on the client side
   → People who approve things but are not the main contact

4. Assign each Developer to the Customer
   → From the Users list, hover → Assign
   → Select the customer and set the weekly hours (h/week)

5. (Optional) Assign Stakeholders to the same Customer
   → Same flow, no allocation field

6. Verify in the Projects view
   → The customer's block should show all assignees correctly
```

---

## API Endpoints

| Action | Method | Endpoint |
|---|---|---|
| List all users | GET | `/users` |
| Create developer | POST | `/users?type=developer` |
| Create customer | POST | `/users?type=customer` |
| Create stakeholder | POST | `/users?type=stakeholder` |
| List assignments for multiple customers | GET | `/assignments?customer_id=id1,id2,...` |
| List assignments for a developer/stakeholder | GET | `/assignments?developer={id}` |
| List assignments for a customer | GET | `/assignments?customer_id={id}` |
| Create assignment | POST | `/assignments` |
| Get a developer's bio/tech stack | GET | `/users?type=developer-profile&userId={id}` |
| Update a developer's bio/tech stack | PATCH | `/users?type=developer-profile` |
| Update a customer's clientName/linear_slug/preview_links (admin session required for clientName/linear_slug/stripe; admin or developer for a preview_links-only save) | PATCH | `/users?type=customer` |
| Get a customer's Preview Links by slug (any role) | GET | `/users?type=customer-preview-links&slug={clientName}` |
| Update any user's name/username/phone/email (admin session required if changing email) | PATCH | `/users` |
| Resend a user's invite or password-reset email | POST | `/users?type=resend-account-email` |
| Test a Jira connection before saving (admin session required; a blank token uses the customer's stored one, for the same URL only) | POST | `/users?type=ticket-connection-test` |
| Request a Spark & Co FDE developer (customer-only, emails all admins) | POST | `/developer-requests` |

---

## File Map

| File | Responsibility |
|---|---|
| `app/admin/users/page.tsx` | Main page — Users and Projects views |
| `app/admin/users/AddDeveloperModal.tsx` | Modal to create a developer |
| `app/admin/users/AddClientModal.tsx` | Modal to create a customer |
| `app/admin/users/AddStakeholderModal.tsx` | Modal to create a stakeholder |
| `app/admin/users/AssignCustomerModal.tsx` | Modal to assign a developer/stakeholder to a customer |
| `app/admin/users/EditDeveloperProfileModal.tsx` | Modal to edit a developer's bio and tech stack |
| `app/admin/users/ViewDeveloperProfileModal.tsx` | Fetches a developer's bio/tech stack and renders the same popup shown on the Staffing tab |
| `app/admin/users/EditClientModal.tsx` | Customer Profile — read-only view + edit toggle, contact/identity fields, and the Preview Links manager |
| `app/admin/users/ViewStakeholderModal.tsx` | Read-only Stakeholder Profile view — Edit button hands off to EditStakeholderModal, same pair pattern as the developer profile |
| `app/admin/users/EditStakeholderModal.tsx` | Stakeholder Profile edit form — contact fields (First/Last Name, Username, Email, Phone) |
| `components/settings/developer-details-modal.tsx` | Shared popup component — used from both Staffing (customer view) and here (admin preview) |
| `components/shared/tech-stack-picker.tsx` | Shared drag-to-reorder tech stack chip editor — used by Edit Developer Profile and the customer-facing Add Developer modal |
| `components/shared/expandable-dialog-chrome.tsx` | Shared accent-bar + expand/shrink toggle — used by Customer Profile among others |
| `components/client/preview-links-banner.tsx` | Renders a customer's Preview Links as the Demos page's "Test Environments" panel |
| `lib/demo-video-utils.ts` | `fetchPreviewLinks` and other Demo-tab/Demos-page data helpers |
| `supabase/functions/users/updateCustomer.ts` | Validates and writes `clientName`/`linear_slug`/`preview_links` and the ticket system onto `portal.customers` |
| `supabase/functions/users/ticketSystemSettings.ts` | Validates, tests and saves a customer's ticket system (Linear / Jira + Vault token); backs Test connection |
| `components/shared/ticket-system-fields.tsx` | Ticket System dropdown and Jira fields, shared by Add Customer and Customer Profile |
| `lib/ticket-systems.ts`, `lib/ticket-systems-api.ts` | Ticket system options, form state and the Test connection call |
| `supabase/functions/users/resendAccountEmail.ts` | Resends a user's invite or password-reset email without touching `users`/`customers` |
| `supabase/functions/developer-requests/` | Edge function — emails all admins when a customer requests a Spark & Co FDE developer |
| `context/UserContext.tsx` | Provides `profile.role` for access control |
