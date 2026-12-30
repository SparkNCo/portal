# SparkCo Portal — Complete Documentation

> Single reference file for all portal flows, panels, and components.  
> Last consolidated from: FEATURES_FLOWS, LOGIN_FLOWS, ADMIN_FLOWS, CLIENT_DASHBOARD_FLOWS, DEVELOPER_DASHBOARD_FLOWS, ROADMAP_FLOWS, DOCUMENTS_FLOWS, CHAT_FLOWS, SETTINGS_FLOWS.

---

## Table of Contents

1. [Roles & Permissions](#1-roles--permissions)
2. [Login & Authentication](#2-login--authentication)
3. [Admin Panel](#3-admin-panel)
4. [Issue Flows](#4-issue-flows)
5. [Client Dashboard](#5-client-dashboard)
6. [Developer Dashboard](#6-developer-dashboard)
7. [Roadmap](#7-roadmap)
8. [Documents](#8-documents)
9. [Chat](#9-chat)
10. [Settings](#10-settings)
11. [Environments & Schema Routing](#11-environments--schema-routing)
12. [AI Features & Config-Driven AI Client](#12-ai-features--config-driven-ai-client)
13. [Query](#13-query)
14. [Ticket Systems (Linear / Jira)](#14-ticket-systems-linear--jira)

---

---

## 1. Roles & Permissions

The portal has four roles. Each role gets a different dashboard, a different sidebar, and different permissions inside every panel. Every user can reorder their sidebar's items by dragging them; the order is saved per user (SPA-581, see `CLIENT_DASHBOARD_FLOWS.md` → "Reordering the menu").

---

### Admin

**How accounts are created:** Directly in the **Supabase Authentication UI** — admins are not created through the portal itself.

**What they can do:**
- Access the **Admin Panel** (`/users`) to create and manage all other users (developers, customers, stakeholders).
- Assign developers and stakeholders to customers.
- Open any customer's full portal (Dashboard, Monitor, Build, Documents, Settings) by picking it from the sidebar's **Initiative** dropdown — the same picker developers use, listing every customer. Switching customer keeps the current page (e.g. `/lualink/build` → `/beassured/build`).
- Ask questions on issues (same permissions as developers). Cannot change issue state directly (see 4.2).

**Sidebar:** Initiative dropdown; the selected customer's pages (Dashboard, Monitor, Build, Demos, Documents, Chat, Query, Settings); then an **Admin** section with Users (`/admin/users`), reachable from anywhere. There is no separate Dashboards page — "Add Customer" lives on `/admin/users`.

---

### Developer

**How accounts are created:** Admin creates them via the **Add Developer** button in the Admin Panel. The developer receives an invitation email with a link to set their password and complete their profile at `/set-password`.

**What they can do:**
- View all active issues across their assigned customers.
- Ask questions on issues (Clarifications tab) and submit them to the client; also post requirement updates (any role can).
- Cannot change issue state directly — state only advances via the client's Business Review/UAT actions or QA test recording (see 4.2, 4.3).
- Create and manage test cases.
- Upload and view documents.
- Must agree to company policies on first login (Policy Approval Modal).

**Sidebar:** Developer, Build, Demos, Chat, Documents, Query

---

### Customer

**How accounts are created:** Admin creates them via the **Add Customer** button in the Admin Panel — requires email, Stripe Customer ID, and Linear Slug. The customer receives an invitation email.

**What they can do:**
- View their project's active issues in two focused lists: Business Review (needs approval) and UAT (needs testing).
- Complete Business Review, moving the issue to Development — available even with open questions (the Clarifications tab just shows a warning icon until they're answered).
- Record a UAT outcome — "Approved" (→ Done) or "Fixes Required" (→ back to QA).
- Answer questions asked by the dev team (Clarifications tab).
- Approve test cases and record UAT results.
- View project stats, SDLC metrics, roadmap, and documents.
- Manage billing and staffing in Settings.

**Sidebar:** Dashboard, Monitor, Build, Demos, Documents, Chat, Query, Settings

---

### Stakeholder

**How accounts are created:** by an **admin**, with the **Add Stakeholder** button in the Admin Panel, or by the **customer**, from **Settings → Stakeholders** on their own initiative (`components/settings/add-stakeholder-modal.tsx`; the admins get an email about it). Either way the stakeholder is created for a single customer, and receives an invitation email.

**What they can do:**
- Same portal access as a customer (Dashboard, Roadmap, Documents, Chat).
- Can approve tests, answer decisions, record UAT results, complete Business Review, and record a UAT outcome — same as Customer above.
- Can also reopen a `Done` issue back to `Development`.
- Cannot access Settings (no billing or staffing panels).
- Typically a secondary contact on the client side who reviews and approves but is not the primary account owner.

**Sidebar:** Dashboard, Monitor, Build, Demos, Documents, Chat, Query (no Settings: staffing, stakeholders and billing are the customer's and admins' — `stakeholderNavItems` in `components/sidebar.tsx`, `PAGE_ROLES` in `lib/route-access.ts`)

---

### Permissions at a glance

| Action | Admin | Developer | Customer | Stakeholder |
|---|---|---|---|---|
| Create users | ✅ | ✗ | ✗ | ✗ |
| Assign developers to customers | ✅ | ✗ | ✗ | ✗ |
| Ask questions (Clarifications tab) | ✅ | ✅ | ✗ | ✗ |
| Post a requirement update (Clarifications tab) | ✅ | ✅ | ✅ | ✅ |
| Answer questions / submit decisions | ✗ | ✗ | ✅ | ✅ |
| Complete Business Review (→ Development) | ✗ | ✗ | ✅ | ✅ |
| Record UAT outcome (Approved → Done / Fixes Required → QA) | ✗ | ✗ | ✅ | ✅ |
| Reopen a `Done` issue (→ Development) | ✗ | ✗ | ✗ | ✅ |
| Approve test cases | ✗ | ✗ | ✅ | ✅ |
| Record UAT results | ✗ | ✗ | ✅ | ✅ |
| Mark a test as Passed / Revert to Approved (UAT stage, after a UAT result) | ✅ | ✗ | ✅ | ✅ |
| Add stakeholders (to their own initiative) | ✅ | ✗ | ✅ | ✗ |
| Create test cases | ✅ | ✗ | ✗ | ✗ |
| Upload documents | ✅ | ✅ | ✅ | ✅ |
| View billing & staffing (Settings) | ✅ | ✗ | ✅ | ✗ |
| Preview any customer's dashboard | ✅ | ✗ | ✗ | ✗ |

> These permissions are derived from `profile.role` (UserContext) and evaluated as `canAnswer` (customer/stakeholder) and `canAsk` (developer/admin) inside `IssueDetailModal`. Admin/Developer no longer have any way to change issue state from this modal — that capability was removed along with the generic "Move to `<next state>`" button.

---

### `clientName` vs `linear_slug`

Every customer (`portal.customers`) carries two different identifiers that are easy to conflate:

| Field | What it is | Example | Used for |
|---|---|---|---|
| `clientName` | Display name for the initiative, set by whoever created the customer | `Spark-Portal` | Route slugs (`/{clientName}/...`, usually lowercased), UI labels, `?slug=` params on manual-trigger endpoints like `linear-vector-sync` |
| `linear_slug` | The customer's id in its ticket system: for Linear customers, the Linear initiative id (Linear's own code, not something this app generates); for Jira customers, the Jira project key (see §14) | `f12c1e4fa44b` / `SPA` | Scoping data to "this customer's stuff" wherever it has to line up with the ticket system or an external index: `GET /issues?slug=`, `documents.project_slug`, and the pgvector search scope (see §8.1 and `app/docs/FEATURES_FLOWS.md` §8, "Vector search (pgvector)") |

They're resolved separately throughout the app (see §8.1's "Resolving scope" for the Documents panel's version of this) precisely because a page's route slug (`clientName`-based) and the value needed to actually query Linear or a vector store (`linear_slug`) aren't the same string, and one can't be derived from the other — both live on the `customers` row and have to be looked up independently.

---

---

## 2. Login & Authentication

> Entry point: `app/page.tsx` → renders `<LoginForm />` from `app/login/Login.tsx`

### Authentication routes

| Route | Purpose |
|---|---|
| `/` | Login page — shown to everyone who is not authenticated |
| `/set-password` | First-time setup — new users arriving via invitation email |
| `/reset-password` | Password reset — users arriving via a "forgot password" email link |

### 2.1 Login Flow

The login page shows a centered card with the SparkCo logo, an email input (labeled "Username"), a password input, a "Forgot your password?" link, and a Login button.

**Step 1 — Supabase authentication**

When the user submits the form, `supabase.auth.signInWithPassword({ email, password })` is called. If Supabase returns an error, the error message is shown on screen and the flow stops.

**Step 2 — Fetch the user profile**

If Supabase authentication succeeds, the app calls `GET /users?email={email}` to load the user's full profile from the backend — including their role and assignment data.

**Step 3 — Role-based redirect**

| Role | Redirect destination | Condition |
|---|---|---|
| `admin` | `/admin/users` | Always |
| `customer` | `/{clientName}/dashboard` | Always |
| `developer` | `/{slug}/developer` — last initiative picked in "Working on", else their first assignment | Always |
| `stakeholder` | `/{assignment[0].clientName}/dashboard` | Requires at least one customer assignment |

> **Important:** Stakeholders with no assignment cannot log in — they see "No client assigned to this account. Contact your administrator." The admin must assign them to a customer first (see Admin Panel section).

**Admin pages carry no customer slug** — fixed paths (`/admin/*`); admins open a customer's pages from the sidebar's Initiative dropdown. Customers, stakeholders and developers land on `/{slug}/*` routes.

**Profile can't be loaded after sign-in:** no `portal.users` row → "Your account isn't set up yet. Contact your administrator."; request failed → "We couldn't load your account. Please try again." In both cases the user is signed out (login and set-password). The profile lookup by email is case-insensitive. Details: `app/docs/LOGIN_FLOWS.md` → "When the profile can't be loaded".

**Access to `/{slug}` pages:** admins can open any; customers only their own; stakeholders and developers only their assignments. Inside an initiative, `/{slug}/developer` is developers-only and `/{slug}/settings` is only for customers and admins, not stakeholders or developers ("That page isn't available for your role"). Anyone else is sent to their own home page with "You don't have access to that initiative"; users with no profile or an unrecognised role see "Your account isn't set up yet" (and login no longer sends them to `/undefined/…`). Front-end only — the API doesn't enforce it yet. Details: `app/docs/LOGIN_FLOWS.md` → "Who can open which `/{slug}` page".

**Developers with more than one assignment** land on `/{slug}/developer` for the initiative they last worked on in this browser (the "Working on" dropdown, stored in `localStorage` as `dev-selected-project`, also updated whenever they open a `/{slug}` page), if it's still one of their assignments; otherwise their first assignment; with none, `/dev/developer` ("No assigned projects yet"). The choice is per browser, and "first assignment" has no guaranteed order (the assignments query has no `order by`). Full details: `app/docs/LOGIN_FLOWS.md` → "Developers with more than one assignment".

> **Admin/developer redirect history:** admin's redirect used to be slug-based too — first `/{clientName}/admin` (broken: `clientName` only populates when a user has a `customer_id`, which admins never do, so it always resolved to `/null/admin`), then `userName` as a stand-in slug (`/{userName}/users`, requiring every admin account to have a `userName` set). Developer's redirect was similarly `/{assignment[0].clientName}/developer`. Admin's was replaced by the fixed `/admin/users`. Developer's is `/{slug}/developer` again (it was briefly the slug-less `/dev/developer`), picked by `lib/developer-routes.ts`.

### 2.2 Forgot Password Flow

**Step 1 — Open the modal**

The user clicks "Forgot your password?" on the login form. A modal appears with an email input and a "Send link" button.

**Step 2 — Request the reset email**

The app calls `POST /reset-password` with `{ email }`. On success, the modal switches to a confirmation screen ("If an account exists for [email], you'll get a password reset link shortly."). The email is only sent to portal users (`portal.users` row + Auth account); for any other address nothing is sent, with the same answer. On failure, an error appears inside the modal.

**Step 3 — User clicks the link in their email**

The email contains a link to `/reset-password` with a token embedded in the URL hash.

**Step 4 — Reset password page (`/reset-password`)**

- If the link is **expired** (`error_code=otp_expired` or `error=access_denied` in the hash) → shows "Link expired" with a back-to-login button.
- If **valid** → listens for the `PASSWORD_RECOVERY` Supabase event, then shows the new password form (min 6 chars, show/hide toggle).
- On submit → `supabase.auth.updateUser({ password })`. On success → redirects to `/` after 3 seconds.

### 2.3 First-Time Setup — New User Invitation

**Route:** `/set-password`

The invitation email link lands the user on `/set-password`. The page detects the Supabase session via `onAuthStateChange` listening for `SIGNED_IN` / `INITIAL_SESSION`. It fetches the user record from Supabase `users` table to pre-populate any fields the admin already filled in.

**Form fields:**

| Field | Required | Notes |
|---|---|---|
| Email | Read-only | Pre-filled, cannot be changed |
| First name | ✅ Yes | |
| Last name | ✅ Yes | |
| Client name / Username | ✅ Yes | Becomes the URL slug (spaces → hyphens) |
| Phone number | No | |
| New password | ✅ Yes | Min 8 characters |
| Confirm password | ✅ Yes | Must match |

**On submit:** Two sequential calls:
1. `supabase.auth.updateUser({ password })` — sets the password in Supabase Auth.
2. `PATCH /users` with `{ id, firstName, lastName, clientName, phoneNumber? }` — saves profile.

**Redirect after setup:**

| Role | Redirect |
|---|---|
| `customer` | `/{clientName}/dashboard` |
| `admin` | `/admin/users` |
| `developer` | `/dev/developer`, which forwards to `/{slug}/developer` for their first initiative |
| `stakeholder` | The dashboard of the initiative they're assigned to |

### 2.4 Error states

| Situation | What the user sees |
|---|---|
| Wrong email or password | Error message below the password field |
| Supabase session not found | "User session not found" |
| Developer / stakeholder with no assignment | "No client assigned to this account. Contact your administrator." |
| Reset email request fails | Error message inside the forgot password modal |
| Reset link is expired | "Link expired" screen with back-to-login button |
| Passwords don't match | "Passwords do not match." |
| Password too short | Minimum length error message |
| Profile save fails after password set | "Password set, but could not save your profile." |

### 2.5 File Map

| File | Responsibility |
|---|---|
| `app/page.tsx` | Entry point — renders LoginForm |
| `app/login/Login.tsx` | Login form + forgot password modal logic |
| `app/reset-password/page.tsx` | Password reset page |
| `app/set-password/page.tsx` | First-time profile + password setup |
| `context/UserContext.tsx` | Holds the authenticated profile, provides `reloadUser()` |
| `lib/supabase-client.ts` | Supabase client used for auth operations |

---

---

## 3. Admin Panel

> Main page: `app/admin/users/page.tsx` → `AdminUsersPage`

### Access & Security

Only accessible to users with `role === "admin"`. Any other role sees "Not authorized". The role comes from `UserContext`, loaded from Supabase on login.

### Page Structure

Two views toggled from a switcher:

| View | Description |
|---|---|
| **Users** | Lists every user in the system with their roles and lets you manage them |
| **Projects** | Shows each customer and which developers / stakeholders are assigned to them |

There's no top-right action-button row anymore — each role gets its own **"Add {role}"** button at the bottom of that role's section in the Users view. No "Add Admin" flow exists (admins are created directly in Supabase Auth).

### 3.1 Users View

`GET /users` loads once on mount. Rather than one filterable list, the view renders **four always-visible cards**, one per role (Admin/Developer/Customer/Stakeholder) — each showing only that role's matching users. **No colored role badge** (the card already conveys it), and **no role-filter pills** — the single text-search box (email/username, client-side) is the only filter, narrowing all four cards at once.

Row actions: **View Profile** (hover, developers only), **Edit Profile** (hover, developers only), **Assign** (hover, developers/stakeholders only), a **Resend account email** dropdown (always visible, every role — "Resend invite" / "Send password reset", `POST /users?type=resend-account-email`, never touches `users`/`customers`), and an **Expand arrow** (developers only).

**Expanding a user** is developer-only now — clicking the arrow on a developer row shows their assigned customers (join date, weekly hours) via `GET /assignments?developer={id}`, loaded on demand. Customers and stakeholders have no expand affordance here.

### 3.2 Projects View

Same assignment data, organized from the customer's perspective. Each block lists everyone assigned to that customer — **customer first, then stakeholders, then developers**. `GET /assignments?customer_id=id1,id2,...` actually fires as soon as the customer list resolves, not gated behind switching to this view.

### 3.3 Add Developer — `AddDeveloperModal`

| Field | Required | Notes |
|---|---|---|
| Email | ✅ Yes | Login identifier |
| First name | No | |
| Last name | No | |
| Username | No | Sent as `clientName` |
| Phone number | No | |
| Developer Type | ✅ Yes (defaults to Spark & Co FDE) | Toggle: **Spark & Co FDE** or **Internal** |
| Rate amount + Rate type | Only shown/required when **Internal** | Hourly / Monthly / Annual |

**Spark & Co FDE** developers are billed to customers through their (manual) Stripe subscription — unchanged. **Internal** developers are not customer-billed; instead the admin records an internal `rate_amount`/`rate_type` on the developer's `portal.developers` row, for reference only — nothing currently computes billing from it. (Hourly billing, SPA-754, uses its own per-initiative rates set in Settings → Billing — `portal.customer_hourly_rates` — not this field.)

Calls `POST /users?type=developer` with `developerType` and, for internal developers, `rateAmount`/`rateType`. `createUser.ts` upserts these onto `portal.developers` right after creating the `users` row (same table `bio`/`tech_stack` live on — §3.8 — but Developer Type/Rate are creation-time only, not yet editable from Edit Profile). The `origin` field (portal URL) is used by the backend to build the invitation email link. On success the user list refreshes.

### 3.4 Add Customer — `AddClientModal`

| Field | Required | Notes |
|---|---|---|
| Client name | ✅ Yes | Sent as `clientName` — display name seen by developers |
| Email | ✅ Yes | |
| Ticket System | ✅ Yes | `Linear` (default) or `Jira` — see §14 |
| Linear Slug / Jira project key | ✅ Yes | Sent as `linear_slug`. The customer's Linear initiative, or its Jira project key |
| Jira URL, account email, API token | Jira only | The customer's Jira site and the account the portal connects with. **Test connection** checks them; the token is stored in Vault |
| First name | No | |
| Last name | No | |
| Phone number | No | |
| Stripe Customer ID | No | Sent as `customer_id` only if non-empty — can be added later; billing isn't set up at creation time |

> "Create" is disabled until Client name, Email and the ticket system fields are filled. **Stripe Customer ID is optional** (changed from an earlier required version). `linear_slug` is critical — without it the customer won't see issues and the team can't create requests. For Jira, saving tests the connection first and nothing is created if it fails.

Calls `POST /users?type=customer`.

### 3.5 Add Stakeholder — `AddStakeholderModal`

| Field | Required | Notes |
|---|---|---|
| Email | ✅ Yes | |
| First/Last name | No | |
| Username | No | Sent as `userName` |
| Phone number | No | |

Calls `POST /users?type=stakeholder`.

Customers can add stakeholders too, from **Settings → Stakeholders** on their own initiative (`components/settings/add-stakeholder-modal.tsx`): the same fields, then `POST /assignments` with `role: "stakeholder"` assigns them to that customer, and `POST /stakeholder-notifications` emails the admins. A stakeholder belongs to a single customer.

### 3.6 Assign Developer/Stakeholder to a Customer — `AssignCustomerModal`

Opened via the **Assign** hover button on any developer or stakeholder row.

1. Shows current assignments first (already-assigned customers are disabled in the dropdown).
2. Select customer from dropdown.
3. For **developers**: enter weekly hours (`allocation`). Not shown for stakeholders.
4. Click **Assign** → `POST /assignments` with `{ user_id, customer_id, role, allocation }`.

On success: user list and expanded assignment panel both refresh.

### 3.7 View Developer Profile — `ViewDeveloperProfileModal`

Opened via the **View Profile** hover button on any `developer` row, to the left of Edit Profile. Renders the exact same `DeveloperDetailsModal` popup customers see on the Staffing tab (§10.2), so admins can preview a developer's card without leaving the Users list.

`GET /users?type=developer-profile&userId={id}` loads `bio`/`tech_stack`; name/email/role come from the row already in memory. No `joined` date is shown, since this view isn't scoped to a specific customer assignment.

### 3.8 Edit Developer Profile — `EditDeveloperProfileModal`

Opened via the **Edit Profile** hover button on any `developer` row (not shown for other roles). Lets an admin set the **bio** and **tech stack** shown on that developer's Staffing card popup (§10.2).

These fields live on `portal.developers`, not `portal.users`, and are **not** part of the Add Developer flow — the row may not exist yet, so saving upserts it.

1. On open: `GET /users?type=developer-profile&userId={id}` loads current `bio`/`tech_stack`.
2. Edit bio (textarea) and tech stack via the shared `TechStackPicker` (`components/shared/tech-stack-picker.tsx`) — type + Enter/`,` to add a plate/chip, click `×` to remove, drag a chip by its grip handle to reorder (same `@dnd-kit` sortable mechanism as the Steps editor in the issue detail modal's Tests tab, laid out as a wrapping row of pills). The same picker is used by the customer-facing Add Developer modal (§10.2).
3. **Save Changes** → `PATCH /users?type=developer-profile` with `{ userId, bio, tech_stack }`, upserted onto `portal.developers` keyed by `user_id`.

On success, the `developer-profile` and `assignments` queries are invalidated (so any open Staffing view picks up the change) and the modal closes.

### 3.9 Receiving a Spark & Co FDE Developer Request

Customers can request a Spark & Co FDE developer from their own Staffing tab (§10.2 → Add Developer → Spark & Co FDE). That flow creates no user/assignment — it's a notification only: `POST /developer-requests` emails every `role: "admin"` user (role needed, weekly hours, notes, requesting customer).

**To fulfill it:** Admin Panel → `Add Developer` (defaults to `spark_fde` type) → hover the new row → `Assign` → pick the requesting customer and set weekly hours.

### 3.10 Full Onboarding Flow

```
1. Create the Customer           → client name + email + Linear slug required (Stripe ID optional)
2. Create the Developers         → email only required
3. (Optional) Create Stakeholders
4. Assign each Developer         → Users list → hover → Assign → select customer + hours
5. (Optional) Assign Stakeholders → same flow, no allocation
6. Verify in Projects view       → customer block shows all assignees
```

### 3.11 API Endpoints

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
| Resend a user's invite or password-reset email | POST | `/users?type=resend-account-email` |
| Test a customer's Jira connection (admin session required) | POST | `/users?type=ticket-connection-test` |
| Request a Spark & Co FDE developer (customer-only, emails all admins) | POST | `/developer-requests` |

### 3.12 File Map

| File | Responsibility |
|---|---|
| `app/admin/users/page.tsx` | Main page — Users and Projects views |
| `app/admin/users/AddDeveloperModal.tsx` | Modal to create a developer |
| `app/admin/users/AddClientModal.tsx` | Modal to create a customer |
| `app/admin/users/AddStakeholderModal.tsx` | Modal to create a stakeholder |
| `app/admin/users/AssignCustomerModal.tsx` | Modal to assign developer/stakeholder to a customer |
| `app/admin/users/EditDeveloperProfileModal.tsx` | Modal to edit a developer's bio and tech stack |
| `app/admin/users/ViewDeveloperProfileModal.tsx` | Fetches a developer's bio/tech stack and renders the same popup shown on the Staffing tab |
| `components/settings/developer-details-modal.tsx` | Shared popup component — used from both Staffing (customer view) and the admin View Profile action |
| `components/shared/tech-stack-picker.tsx` | Shared drag-to-reorder tech stack chip editor |
| `supabase/functions/users/resendAccountEmail.ts` | Resends a user's invite/password-reset email without touching `users`/`customers` |
| `supabase/functions/developer-requests/` | Edge function — emails all admins when a customer requests a Spark & Co FDE developer |
| `context/UserContext.tsx` | Provides `profile.role` for access control |

---

---

## 4. Issue Flows

> Entry point: "Create Issue" button — `components/shared/create-issue.tsx`

### 4.1 Creating an Issue

The Create Issue dialog opens from any dashboard. A type-picker screen appears first:

| Type | Description | Key fields |
|---|---|---|
| **Bug Report** | Something isn't working | Steps to reproduce, expected, actual |
| **Feature Request** | Suggest an improvement | Description, requirements (optional), project (optional) |
| **UAT Test Case** | Log a test with steps & results | Test steps, expected result, actual result |
| **Project** | New project with goals | Description, due date, releases (optional) |
| **Release** | Add a release (a Linear milestone) to a project | Target date, description (optional) — requires project selection first |

On submit, all types except Release call `POST /issues/create` with `{ title, description, priority, slug, projectId? }`. Release calls `POST /issues/milestone`.

A success toast shows the Linear identifier (e.g. `SPA-42`). The dialog closes and resets.

> Note: the **Project** type's entry point above is no longer reachable from the UI. The Client Dashboard — the only page that rendered the full type-picker for `role === "customer"` — now uses a separate "New project Request" button instead (see section 5.2b).

### 4.2 Issue State Machine

```
Backlog → Planning → Business Review → Development → QA → UAT → Done
```

Defined in `STATUS_ORDER` (`components/client/issues.types.ts`) — used for sorting/ordering elsewhere in the app. The Description tab has no generic "advance to next state" control. State only changes at these specific points, available to every role:

- **Business Review → Development**: a **"Complete Review"** button, always available — it doesn't block on open questions (that used to make the button vanish with no explanation). The Clarifications tab shows no count; its orange dot flags changes the user hasn't seen.
- **UAT → Done / QA**: two buttons appear while the issue is in UAT — **"Approved"** (→ `Done`) and **"Fixes Required"** (→ back to `QA`).
- **Done → Development**: a **"Move back to Development"** button reopens a completed issue.

All of the above call `PATCH /issues` with `{ issueId, stateName }`.

### 4.3 Test Cases

**Where:** Tests tab inside the Issue Detail Modal.

**Full flow:** `draft → Customer/Stakeholder approves → Developer records QA Evidence (QA stage) → Customer/Stakeholder records UAT Result (UAT stage) → Customer, Stakeholder or Admin marks Passed`

**Creating/editing a test (`canManageTests`: Admin always, or Developer only while issue state is Development/QA)**
1. Tests tab → "+ Add test case"
2. Fill: title, steps (one per line → saved as `{ order, description }[]`), expected result
3. `POST /tests` → test created with status `draft`
4. Draft tests can be edited the same way via `PATCH /tests/update`

**Approving a test (Customer / Stakeholder)**
1. Tests tab → "Approve test case" button on any `draft` test
2. `PATCH /tests/approve` → status moves to `approved`

**Recording QA Evidence (Developer — only when issue is in QA state)**
1. Tests tab → "Record QA" on any `draft`, `approved`, or `passed` test
2. Type what actually happened → "Save QA"
3. `PATCH /tests/uat` with `{ ..., kind: "qa" }` → entry appended to `test.actual[]`, shown as "QA Evidence"

**Recording UAT Result (Customer / Stakeholder — only when issue is in UAT state)**
1. Tests tab → "Record UAT" on any `approved` test (hidden once `passed`)
2. Type what actually happened → "Save UAT"
3. `PATCH /tests/uat` with `{ ..., kind: "uat" }` → entry appended to `test.actual[]`, shown as "UAT Result"

> Each recording action is gated to both the right role *and* the right stage — developers can't record UAT, customers/stakeholders can't record QA evidence.

**Marking Passed (Customer, Stakeholder or Admin — only when issue is in UAT state, and only after at least one UAT Result is recorded)**
1. Tests tab → "Mark as Passed" on an `approved`/`passed` test that has a `kind: "uat"` entry in `actual`
2. `PATCH /tests/uat` with `{ passed: true }` → status moves to `passed`
3. Reversible via "Revert to Approved" → `{ passed: false }`

```
draft → approved → passed
                 → failed  (type exists but not yet wired to a UI action)
```

### 4.4 Clarifications (Questions & Requirement Updates)

**Where:** **Clarifications** tab inside the Issue Detail Modal (`DecisionsTab` — component/table names still say "decision", only the tab label and copy changed). Data fetched from Supabase `decisions` table on modal open, distinguished by `type`: `question` (ask/answer, below) or `requirement_update` (a plain statement, no answer needed — see `FEATURES_FLOWS.md` §4 for the full breakdown).

**Developer/admin asks a question:**
1. Clarifications tab → "Ask a question"
2. Type question, submit (button, `Enter` or `Cmd/Ctrl + Enter`; `Shift + Enter` for a new line)
3. `POST /issues` with `{ issueId, question, ownerEmail, type: "question" }`
4. Deletable (admin/developer only) while still unanswered; `409` once answered.

**Customer/stakeholder/admin answers:**
1. Clarifications tab → "Submit your decision" on any unanswered question
2. Type decision, submit (button or `Cmd/Ctrl + Enter`)
3. `PATCH /issues/decision` with `{ decisionId, decision, decisionEmail }`

**Anyone posts a requirement update:** Clarifications tab → "Update Requirement" → same `POST /issues` call as asking a question, but `type: "requirement_update"`. Not gated by role, doesn't get an answer form or a delete button, and is excluded from the unanswered count — it's a statement, not a question needing a decision.

**Unread badge:** Unanswered *questions* (requirement updates excluded) show a yellow number badge on the issue card. Opening the modal calls `POST /decisions/read`, which clears the badge locally via `locallyRead` state in `PriorityTasks`. Decision counts refetch every 30 seconds on all dashboards.

### 4.5 Issue Chat (per-issue CometChat)

**Where:** Chat tab inside the Issue Detail Modal (`IssueCometChat`).

Each issue has its own CometChat group, keyed to a deterministic GUID (`issue_{issueId}`) — but created **lazily**. On open, the tab only looks up whether that group already exists; it doesn't create one or add members just for viewing. The group is created on the **first message sent**, with members resolved from the sender's role and a "Creating chat and adding users…" loader shown meanwhile. Once a group exists, it behaves like any other group chat (real-time listener, join-on-view, 50-message history). Full detail in `app/docs/CHAT_FLOWS.md` → "Issue Chat".

Messages show user initials avatars, sender name, and timestamp. The list auto-scrolls to the latest message.

### 4.6 Design Tab — Services & Diagrams

**Where:** Design tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `DesignTab`).

> **Design** is hidden for Bug issues (`isBugIssue`, derived from a "bug" label on the issue) — the tab bar shows Description / Chat / Tests / Clarifications / Demo for those. **Demo** (4.6b below) shows for bugs and features alike.

A **Service** is a Supabase-only concept — no link to Linear (an earlier version tied it to a Linear label; that was dropped). `portal.services` rows are scoped by `project_slug`, the same customer/workspace slug used elsewhere (`document.project_slug`, the `/{slug}/dashboard/...` URL param), read via `CustomerSlugContext` — which is why it works identically regardless of the viewer's role. Diagrams are **Mermaid** (`.mmd`) files, versioned per service, each uploaded from a specific issue.

**Picking or creating a service:**
1. Opening the tab loads `GET /diagrams?type=services&project_slug=` into the **Servicio** dropdown — every service for that customer.
2. **"+ Crear servicio nuevo"** swaps the second control to a plain text input for the new service's name — no Linear lookup involved.
3. Picking an existing service instead turns the second control into a **version picker** (`GET /diagrams?service_id=`, ordered by `version` desc).

**Defaulting to the last service used on this issue:** on open, the tab also calls `GET /diagrams?issue_id=` (ordered by `created_at` desc, since one issue can upload to more than one service and `version` numbers aren't comparable across services) and auto-selects the most recent row's `service_id` — but only if the dropdown hasn't been touched yet, so it never overrides a manual pick.

**Uploading a diagram:**
1. **"Subir nueva versión"** opens a file picker (`accept=".mmd,.mermaid,text/plain"`).
2. `POST /diagrams` (`multipart/form-data`) with `file`, `project_slug`, `issue_id`, `email`, and either `service_id` (existing) or `service_name` (new).
3. Backend either fetches+validates the existing service (`getService.ts`, scoped to `project_slug`) or inserts a new one (`createService.ts`), computes the next `version`, uploads the file to the private `diagrams_bucket` (no Storage policies — access only via the edge function's service-role key), and inserts a `diagrams` row with a cached `mermaid_source` text column.
4. This links the upload to **both** the issue and the service from a single call. A service only ever exists together with its first diagram.

**Rendering:** the selected version's `mermaid_source` is rendered client-side with `mermaid.render()` into inline SVG — chosen over converting Mermaid syntax into ReactFlow nodes/edges, since Mermaid already handles its own parsing and layout.

**Known gaps:** no GitHub sync of the latest diagram version.

### 4.6b Demo Tab — Video Walkthroughs

**Where:** Demo tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `DemoTab`). Hidden for Bug issues (same `isBugIssue` gate as Design).

A demo is a **versioned** record per issue (`portal.demo_videos`, `UNIQUE(issue_id, version)`) — v1, v2, v3, … Each version is either an **uploaded video file** or an **embed link** (e.g. Loom), tracked via `source_type: "upload" | "embed"`, and has its own **feedback thread** (`portal.demo_video_comments`) shared across every role.

**Adding a brand-new version (v{n} → v{n+1}):**
1. **"Upload demo" / "Upload new version"** → file picker (`accept="video/*"`) → `POST /demo-videos` (`multipart/form-data`) with `file`, `issue_id`, `email`. Validated against a video MIME whitelist and a 500 MB cap, stored at `{issueId}/v{n}/{uuid}{ext}` in the private `demo-videos` bucket.
2. **"Add embed link"** → URL input → `POST /demo-videos` (JSON) with `issue_id`, `email`, `embed_url` (must be `https`).
3. Either path computes the next version as `max(version) + 1` for that issue; a race on the same version number fails cleanly off the `UNIQUE(issue_id, version)` constraint rather than silently colliding.

**Replacing the currently-selected version's content (version number unchanged):**
1. **"Replace v{n} with file"** → `PUT /demo-videos` (multipart) with `demo_id`, `email`, `file`.
2. **"Replace v{n} with link"** → `PUT /demo-videos` (JSON) with `demo_id`, `email`, `embed_url`.
3. Either way the new content is written first, then the old Storage object is deleted afterward — but only if the version being replaced was itself an upload.

**Attaching an existing demo (no re-upload):** both flows above also offer **"Select Existing"** — a search combobox (`DemoPicker`) listing every demo already uploaded anywhere in the project, deduped by actual content. Picking one sends `source_demo_id` instead of `file`/`embed_url`; the backend copies that row's content fields onto the new/updated row rather than uploading again. Because several rows can now share one `storage_path`, replacing/re-uploading a version only deletes the old Storage object once no other row still references it. This is also how the **Demos** sidebar page (`/{slug}/demos`, see `app/docs/DEMOS_FLOWS.md`) links one uploaded video to several features/bugs from a single upload.

**Playback:** uploads get a fresh 1-hour signed URL on every `GET` (private bucket, no public URLs). Embeds render in an `<iframe>`; Loom share links (`loom.com/share/{id}`) are rewritten to the embeddable `loom.com/embed/{id}` form, other providers embed as-is.

**Feedback:** scoped to `demo_video_id`, not the issue — switching the Version dropdown switches which thread is shown. Anyone posts via `POST /demo-videos?type=comments` with `{ demo_video_id, email, body, slug, issue_code, issue_type }`. Each comment sends a bell notification (`demo_comment_added`) to the version's uploader, plus the other side of the project: admin feedback → the customer + assigned stakeholders; customer/stakeholder feedback → every admin; developer feedback (including the uploader's own) → admins, customer and stakeholders. The commenter is never notified. Full rules: `FEATURES_FLOWS.md` §7f.

### 4.7 File Map

| File | Responsibility |
|---|---|
| `components/shared/create-issue.tsx` | Create Issue dialog (all types) |
| `components/client/issues.types.ts` | Shared types, color maps, STATUS_ORDER |
| `components/client/issue-detail-modal.tsx` | Modal shell + Description / Clarifications (questions + requirement updates) / Tests / Design / Demo tabs; owns `isBugIssue` gating |
| `components/client/issue-cards.tsx` | IssueCard (grid view) and IssueListRow (compact view) |
| `components/client/priority-tasks.tsx` | Main issue list with filters and search |
| `components/chat/CometChat/IssueCometChat.tsx` | Per-issue real-time chat |
| `components/client/design-tab.tsx` | Design tab — service/version dropdowns, Mermaid upload, and SVG renderer |
| `supabase/functions/diagrams/index.ts` | Router — `GET`/`POST` for diagrams |
| `supabase/functions/diagrams/listDiagrams.ts` | Services-with-diagrams, version history by service, or diagrams by issue |
| `supabase/functions/diagrams/createDiagram.ts` | Uploads a `.mmd` to `diagrams_bucket` and inserts the `diagrams` row |
| `supabase/functions/diagrams/createService.ts` | Inserts a new `services` row (only called for "crear nuevo") |
| `supabase/functions/diagrams/getService.ts` | Fetches an existing `services` row, scoped to `project_slug` |
| `components/client/demo-tab.tsx` | Demo tab — version picker, upload/embed forms (new version + replace-in-place), player, per-version feedback |
| `supabase/functions/demo-videos/index.ts` | Router — `GET`/`POST`/`PUT` for demo videos, `GET`/`POST`/`PATCH` for their comments, `GET`/`DELETE ?type=cleanup` for storage cleanup |
| `supabase/functions/demo-videos/createDemoVideo.ts` | Adds a new version from an upload or an embed link |
| `supabase/functions/demo-videos/updateDemoVideo.ts` | Replaces an existing version's content in place, cleaning up the old storage object if needed |
| `supabase/functions/demo-videos/listDemoVideos.ts` | Lists all versions for an issue with freshly signed playback URLs |
| `supabase/functions/demo-videos/listComments.ts` / `createComment.ts` / `updateComment.ts` | Per-version feedback thread: list, post, and edit your own; posting and editing send feedback notifications |
| `supabase/functions/demo-videos/cleanupDemos.ts` | Admin-only storage cleanup: lists (`GET ?type=cleanup`) and removes (`DELETE ?type=cleanup`) demo files of an initiative's Done/deleted tickets — see `FEATURES_FLOWS.md` §7g |
| `supabase/functions/demo-videos/helpers.ts` | Video/embed-URL validation, signed URL helper, `SCHEMA`/`BUCKET` constants |

---

---

## 5. Client Dashboard

> Main page: `app/[slug]/(portal)/dashboard/page.tsx` → `ClientDashboard`

### Who sees it

Users with `role === "customer"` or `role === "stakeholder"` after login. URL: `/{clientName}/dashboard`.

### 5.1 Data loaded on mount

**Issues** — `GET /issues?slug={slug}`: fetches all issues for the customer's Linear workspace. Slug resolved from: CustomerSlugContext → URL param → `profile.linear_slug`.

**Decision counts** — `GET /decisions/counts?user_email={email}`: unanswered questions per issue. Refetches every 30 seconds.

**SDLC Metrics** — `GET /get-dora-metrics?linear_name={slug}`: engineering performance metrics.

### 5.2 Project filter

A row of filter buttons at the top — one "All" button plus one per unique project found in the issues list. Multiple projects can be selected. Filter is local state only (no API call). All four cards respect the active filter.

### 5.2b New project Request

The **New project Request** button (`components/client/request-project-dialog.tsx`), next to the project filters, opens a dialog with a Title field and an optional rich-text Description. It does **not** create anything in Linear — submitting calls `POST /project-requests`, which looks up every `portal.users` row with `role === "admin"` and emails each one the request via Resend (`supabase/functions/project-requests/`). A success toast confirms the email was sent.

### 5.2c Ask your app anything

At the top of the Dashboard, `AskProject` (`components/dashboard/ask-project.tsx`) answers a plain-text question from this client's documents, test cases and issues, citing them, or says nothing relevant was found (`POST /ask`, SPA-582). Customers, stakeholders and admins ask from here; developers from the bottom of their Developer page. Who may ask is checked by the backend. See `docs/ASK_FLOWS.md`.

### 5.3 Dashboard Cards (2-column grid)

**Project Progress — `ProgressPieChart`**  
Donut chart of issues by status with legend, total task count, and completion percentage. Computed entirely client-side from `allIssues`.

**SDLC Metrics — `SoftwareKPIs`** *("SDLC Metrics" is the user-facing name only — the table (`dora_metrics`), edge functions (`dora/`, `get-dora-metrics/`), and internal types/keys (`DoraMetric`, `dorametrics_id`, the `["dora-metrics"]` query key) are still named after the original "DORA metrics" feature and haven't been renamed.*

| Metric | What it measures |
|---|---|
| Deploy Frequency | Count of `feat/`/`fix/` merges whose squash commit is confirmed reachable on `main` (last 30/90 days) |
| Lead Time for Changes | Avg hours from branch creation to squash-merge, `feat/` branches only |
| MTTR | Avg hours from (the last `feat/` branch's close time before this fix) to (this `fix/` branch's completion) — not literally "recovery from a production incident" despite the classic DORA name, but does track how long the system was left in a broken state |
| Change Failure Rate | % of non-hotfix deployments immediately followed by a hotfix deployment |
| Feature Cycle Time | Avg hours from branch creation to squash-merge, `feat/` branches only — currently the same underlying computation as Lead Time (Lead Time hasn't yet been redefined to "time from staging→main merge" per the newer spec, so for now the two tiles report the same number) |
| Fix Cycle Time | Avg hours from branch creation to squash-merge, `fix/` branches only — how long a dev takes to ship a bug fix once they start it. Distinct from MTTR: MTTR measures how long the system was left broken (from the last `feat` branch's close time to this fix's completion), Fix Cycle Time measures only the fix branch's own lifetime |
| Defect Escape Rate | `total fix/ branches / (total fix/ + total feat/ branches)`, counted over all of `dora_branch_events` history — share of merged work that was a bug fix rather than a new feature |
| Code Coverage | Entered by hand by an admin or developer via `PATCH manual-metrics` (0–100%) — never computed |
| Sonar Quality Gate | Entered by hand by an admin or developer via `PATCH manual-metrics` (`pass`/`fail`) — never computed |

**How SDLC metrics are calculated** (`supabase/functions/dora/`, plus manual entry for the last two)

The first seven metrics are computed from Git branch and commit history via the GitHub API (`base=main`) — **no GitHub issues are used anywhere in this flow.** Full internal pipeline: `supabase/functions/dora/diagrams/dora-flow.mmd`.

**Lead Time for Changes** (`leadTime.ts`) and **MTTR** (`mttr.ts`) share the same join logic in `lifecycle.ts`. A PR only qualifies if its **title** (`pr.title`, not `pr.head.ref`) starts with `feat/` (Lead Time) or `fix/` (MTTR) and contains a Linear id, e.g. `feat/SPA-123-add-login`. It's checked against the title specifically because every PR here is opened staging→main, so `pr.head.ref` is always the literal string `"staging"` and carries no branch identity — the convention that makes title-matching work is that the original working branch is created with the same name that later becomes the PR title:

- **Dev start** (`branch_created_at`) comes from `portal.dora_branch_events`, populated by the `github-webhook` function (GitHub `create` event) or, when no webhook is registered on the repo, by `dora/events.ts` polling `GET /repos/{repo}/events` for `CreateEvent`s. If neither caught it (event window expired, or it predates both), it falls back to the earliest commit's author date on the PR — marked `dev_start_source: "first_commit_fallback"` in the raw result.
- **Dev completion** is the merge timestamp, counted only once `isSquashMergeForPR` confirms the merge commit has exactly one parent and a SHA not matching any of the PR's own commits (rules out regular merge commits and rebases).
- The metric is `dev_completed_at - branch_created_at` in hours, averaged across all qualifying branches of that type.

Branches without a `feat/`/`fix/` prefix, without a parseable Linear id, or whose merge doesn't look like a squash, are excluded — the card shows `null` for that metric if nothing qualifies.

**Deploy Frequency** (`deployFreq.ts`) uses the same `feat/`/`fix/` branch-name qualification, then confirms via GitHub's compare API (`GET /repos/{repo}/compare/main...{sha}`) that the squash commit is reachable on `main`. There is no CI-status gate. Each deployment record carries `linear_issue_id`/`branch_type` for traceability.

**Change Failure Rate** (`cfr.ts`) is the one metric still based on **all** merged PRs (not just `feat/`/`fix/`) and on PR title/commits rather than a qualifying branch prefix — unchanged by the Git-history migration. A PR is a "hotfix" if its title, labels, or commit messages start with one of `ERROR_SIGNALS` in `supabase/functions/dora/github.ts` (`revert`, `hotfix`, `rollback`, `bugfix`, `fix/`, `fix:`), or the title matches `fix: SPA-<id>`, **or** the title itself is a qualifying `fix/`-type title (`parseQualifyingBranch(pr.title)?.type === "fix"` — added once `fix/` PRs became first-class qualifying work for the other three metrics, so CFR still counts them as "reactive work" even without any other hotfix signal). A non-hotfix deployment counts as "failed" if the next chronological deployment is a hotfix.

**Feature Cycle Time** (`featureCycleTime.ts`) and **Fix Cycle Time** (`fixCycleTime.ts`) use the same `branch_created_at → dev_completed_at` join logic as Lead Time/MTTR, scoped to `feat/` and `fix/` branches respectively — today Feature Cycle Time is computationally identical to Lead Time, and will diverge once Lead Time gets redefined to "staging→main merge time" as planned.

**MTTR** (`mttr.ts`) does **not** use the fix branch's own `branch_created_at`. Instead it looks up the `closed_date` of the last `feat` branch that shipped before this fix (`getLastFeatClosedBefore` in `db.ts`) as `incident_start`, and measures `this fix's dev_completed_at - incident_start` — i.e. "how long was the system left broken since the last feature shipped," not "how long did this fix take to write" (that's Fix Cycle Time).

**Defect Escape Rate** (`defectEscape.ts`) is `total_fix / (total_fix + total_feat)`, counted via `getBranchTypeCount` (`db.ts`) over all of `portal.dora_branch_events` history for that repo — not windowed by `since` like the metrics above.

**Code Coverage and Sonar Quality Gate** are not computed at all — neither tool is integrated with the portal. Code Coverage is the test-coverage % from whatever coverage tool the customer's own repo uses (Jest/Vitest + a coverage reporter, Istanbul, etc.); Sonar Quality Gate is the pass/fail result of that repo's SonarQube/SonarCloud Quality Gate check. Someone (an admin or developer) has to look at the customer's coverage report / Sonar dashboard themselves and type the value in — there's no webhook or API pull from either tool. A separate endpoint, `supabase/functions/manual-metrics/`, lets them `PATCH` that value directly onto `dora_metrics.code_coverage_details`/`sonar_quality_gate_details` — the entry point in the UI is the "Edit" link on each tile in `SoftwareKPIs`, visible only to admin/developer roles. It only ever touches those two columns, so a scheduled `dora` cron run can never overwrite a manually-entered value, and this endpoint never affects any computed metric. A row must already exist for that customer (i.e. `dora`'s cron must have run at least once) before a value can be set.

**How `dora` gets triggered & how metrics accumulate over time**

`dora` runs on its **own cron**, independent of `issueMetrics` — `POST /dora { method: "allCustomers" }` → `handleAllCustomers`, iterating every customer with a `linear_slug` and non-empty `project_url`. This is deliberate: GitHub's API is slower/more rate-limited than Linear's, so it shouldn't share a run or timeout budget with Linear-only metrics. `issueMetrics/index.ts` no longer triggers `dora` at the end of its own run (an older comment to that effect still lives in `supabase/functions/users/createCustomerFlow.ts`, but the code it describes is gone) — so creating a new customer today only kicks off `issueMetrics` immediately; that customer's SDLC numbers populate on the next scheduled `dora` cron run, not instantly. Each `dora` run starts by polling GitHub's events feed (`pollBranchCreationEvents`) before computing the seven Git-derived metrics.

**Since-window, per customer:** each run looks back at least 90 days (`MIN_LOOKBACK_DAYS`), extending further back if that customer's stored `dora_metrics.last_called` is older than 90 days — the window self-heals to cover however long it's actually been since that customer last ran successfully, rather than trusting a fixed short window that could silently and permanently drop merges from a missed run.

- **Change Failure Rate** and **Defect Escape Rate** are recomputed from scratch on every run — CFR always re-fetches the most recent `limit` merged PRs (default 100, no date filter), and Defect Escape Rate re-counts all branch-event history; neither is a cumulative store.
- **Lead Time, MTTR, Deploy Frequency, Feature Cycle Time, and Fix Cycle Time** are cumulative and stored in `dora_metrics`. Each run only fetches PRs merged within the since-window above and appends new, deduped entries (by `pr_number`) to the existing lists — it never overwrites or drops old entries, so the averages reflect *all* accumulated samples, not just the current run's window.
- **Code Coverage and Sonar Quality Gate** are untouched by any `dora` run — they only change when someone manually `PATCH`es them via `manual-metrics`.

**Business Review — `PriorityTasks` (Business Review)**  
Issues in Business Review state, sorted by unanswered question count. Client reviews and approves user stories here.

**Acceptance Testing — `PriorityTasks` (UAT)**  
Issues in UAT state, sorted by question count. Client records test results here.

### 5.4 Opening chat from a card

The chat icon on each card (hover to reveal) navigates to the chat page with the issue pre-selected:

```
/acme/dashboard  →  /acme/chat?newChat=SPA-42%20Issue%20title
```

### 5.5 Data flow

```
User lands on /{slug}/dashboard
  ├── AuthGate → session check
  ├── GET /issues?slug  → allIssues, businessReviewIssues, uatIssues
  ├── GET /decisions/counts  (refetches every 30s)
  └── GET /get-dora-metrics
```

### 5.6 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/dashboard/page.tsx` | Main client dashboard page |
| `app/[slug]/(portal)/layout.tsx` | Shared layout — AuthGate, Sidebar, ConsentProvider |
| `components/client/progress-pie-chart.tsx` | Project Progress donut chart |
| `components/roadmap/software-kpis.tsx` | SDLC Metrics card |
| `components/client/priority-tasks.tsx` | Issue list (Business Review + Acceptance Testing) |
| `components/client/issue-detail-modal.tsx` | Issue detail modal |
| `components/client/request-project-dialog.tsx` | "New project Request" dialog — emails admins instead of creating in Linear |
| `supabase/functions/project-requests/createProjectRequest.ts` | Looks up `role === "admin"` users and triggers the notification email |
| `supabase/functions/project-requests/sendProjectRequestMail.ts` | Resend email template for project requests |

---

---

## 6. Developer Dashboard

> Main page: `app/[slug]/(portal)/developer/page.tsx` → `DeveloperDashboard`, at `/{slug}/developer`

### Who sees it

Users with `role === "developer"` after login, at **`/{slug}/developer`** for the initiative selected in "Working on". Developers use the same `/{slug}/…` routes as customers and admins, for the initiative selected in the sidebar's **"Working on"** dropdown (`lib/developer-routes.ts`). The URL decides the initiative; switching it in the dropdown moves to the same page for the new one. Old `/dev/developer`, `/dev/build`, `/dev/bugs`, `/dev/documents`, `/dev/demos` and `/dev/chat` links redirect to the matching `/{slug}/…` page, keeping their query string (`components/dev-route-redirect.tsx`, `components/chat/chat-route-redirect.tsx`).

### Key difference from Client Dashboard

A developer can be **assigned to multiple customers at once**. The dashboard merges issues from all assigned customers into a single view, with a project filter to switch between them.

### 6.1 Data loaded on mount

**Issues** — parallel `GET /issues?slug={clientName}` per assignment using `Promise.all`. Each issue is tagged with `_project = clientName` for filtering. Results merged into `allIssues`. Done issues filtered out.

**Decision counts** — same as client dashboard, refetches every 30 seconds.

### 6.2 Policy Approval Modal

On load, checks `GET /agreePolicies/check?user_id={id}`. If `approved: false`, a **blocking modal** appears — cannot be dismissed without agreeing.

- "View Policies" → opens Notion doc in new tab.
- "I Agree" → `POST /agreePolicies/approve` with `{ userId, notionUrl }`. On success the modal closes.

### 6.3 Issue pre-processing pipeline

```
allIssues
  1. Filter out Done
  2. Sort by question count DESC
  3. Apply project filter (_project === selectedProject)
  4. Apply status filter (selectedStatuses[])
  5. Apply sort (updatedAt DESC or Priority order)
```

### 6.4 Controls

**Project filter** — only shown if assigned to 2+ customers. "All Projects" or per-customer buttons.

**Sort:**

| Mode | Behavior |
|---|---|
| Last Updated *(default)* | `updatedAt` descending |
| Priority | Urgent → High → Medium → Low → No priority |

**Status filter** — built into PriorityTasks filterState. Pill toggles per status derived from current data.

### 6.5 Dashboard Sections

**Row 1 — Quick Links & Tool Shortcuts**

| Quick Link | Purpose |
|---|---|
| Daily Tracker | Airtable form for daily work logging |
| PTO Request | Time off request form |
| Client Escalation | Escalate issues to management |

| Tool Shortcut | Purpose |
|---|---|
| JumpCloud | SSO / device management |
| PostHog | Product analytics |
| GitHub | Code repository |

> Tool Shortcut URLs are currently `#` placeholders — configure in `tool-shortcuts.tsx`.

**Row 2 — All Tasks**  
Full-width `PriorityTasks` with all active issues. Title changes to the selected customer name when a project filter is active.

**Row 3 — Ask your app anything**
The global query panel (§5.2c) for the initiative selected on the page. See `docs/ASK_FLOWS.md`.

> The CreateIssue button is currently commented out.

### 6.6 Data flow

```
User lands on /{slug}/developer
  ├── AuthGate → session check
  ├── profile.assignment_id[] → projects list
  ├── Promise.all → GET /issues per customer (parallel)
  ├── GET /decisions/counts  (refetches every 30s)
  └── GET /agreePolicies/check
        → if false → PolicyApprovalModal (blocking)
```

### 6.7 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/developer/page.tsx` | Main developer dashboard |
| `components/developer/quick-links.tsx` | Quick Links card |
| `components/developer/tool-shortcuts.tsx` | Tool Shortcuts card |
| `components/client/priority-tasks.tsx` | Issue list with filter/sort |
| `components/ui/PolicyApprovalModal.tsx` | Blocking policy agreement modal |

---

---

## 7. Roadmap

> Main page: `app/[slug]/(portal)/monitor/page.tsx` → `RoadmapPage`

### Who sees it

`customer`, `stakeholder`, and `admin` (when previewing a customer). Not in the developer sidebar.

### Layout

Top to bottom: **Delivery Quality Metrics** (one card: its heading, minimized until opened, with both panels inside it once open — each still pinnable on its own; open or closed is kept per user in `portal.user_layout` as `monitor:delivery_quality`; SDLC Metrics only fetches once it's open, SPA-759), Releases, Projects Timeline, Metrics.

### 7.1 Data loaded on mount

Three independent fetches: `GET /issues?slug=` (feeds `ProgressPieChart`/"Project Progress", same as the Client Dashboard — not merged with the data below), `GET /roadmap/?slug={slug}` (initiative + projects + milestones, **plus the initiative's team-wide cycle list**), and `GET /issueMetrics/?slug=` (7.4). A fourth, `GET /roadmap?cycleId=`, fires on demand when a cycle cell is clicked (7.3), not on mount.

```
{
  initiative: { id, projects: { nodes: [
    { name, targetDate, createdAt, currentProgress, progress, ...,
      projectMilestones: { nodes: [
        { name, status, progress, targetDate, createdAt,
          currentProgress { scopeCount, scopeEstimate, ... },
          issues: { nodes: [ /* first 25 only */ ], pageInfo } }
      ] } }
  ] } },
  cycles: { nodes: [ { id, number, name, startsAt, endsAt, isActive } ], pageInfo }
}
```

`cycles` is resolved separately (cycles belong to a **team**, not a project — the backend looks up the first project's team, then that team's cycles) and is what drives the Projects Timeline's columns (7.3) — an axis independent of the milestones' own dates. A `useEffect` flattens all milestones into `allMilestones[]`, injecting `projectName` onto each, and builds a `projectIdsByName` map used by the cycle drill-down.

The `roadmap` function goes through the ticket-system wrapper (§14). For a Jira customer, the same shape comes from Jira: epics are the projects, versions the milestones, sprints the cycles (see `docs/TICKET_SYSTEMS.md` → "Roadmap").

### 7.2 Software KPIs (SDLC Metrics) — `SoftwareKPIs`

**Data:** `GET /get-dora-metrics?linear_name={slug}` → cached row from `portal.dora_metrics`.

Nine tiles from `averages` in a 3x3 grid: **Deploy Frequency**, **Lead Time for Changes** (`feat/` branches), **Mean Time to Restore** (`fix/` branches), **Change Failure Rate**, **Feature Cycle Time** (`feat/` branches), **Fix Cycle Time** (`fix/` branches), **Defect Escape Rate**, **Code Coverage**, **Sonar Quality Gate**. See 5.3 for what each one measures and how it's calculated.

The first seven are derived from Git branch/commit history in the `dora` edge function — **no GitHub issues involved**. A PR only qualifies if its **title** (not `pr.head.ref`, which is always `"staging"` here since every PR is opened staging→main) starts with `feat/` or `fix/` and contains a Linear id. Dev start = branch creation (webhook, or a GitHub-events poll / first-commit-date fallback when no webhook is registered); dev completion = confirmed squash merge; deployment = squash commit confirmed reachable on `main`. Runs on its own cron, decoupled from `issueMetrics` (see 5.3 for the since-window/accumulation details). Code Coverage and Sonar Quality Gate are manual entry only, via `manual-metrics` (also 5.3). Full pipeline: [supabase/functions/dora/diagrams/dora-flow.mmd](../supabase/functions/dora/diagrams/dora-flow.mmd).

### 7.3 Projects Timeline — `RoadmapTimeline`

Rebuilt around Linear **cycles**, not calendar months — no more year-at-a-glance view.

**Cycle-column navigation** — x-axis is a window of 5 cycles (2 before/after the active one), pooled from every project's shared team and centered on whichever cycle is active by default. Left/right arrows slide the window across cycle history.

**Collapsed view (default) — `ProjectSummaryBar`**  
Each cycle cell is highlighted if any milestone has an issue whose `cycle.id` matches — real membership, not date-range math (many milestones have no `targetDate`). Hovering shows which milestone(s) fall in that cycle.

**Expanded view — `MilestoneRow`**  
Per-milestone cycle cells, colored by actual completion + due date (not Linear's `status` field):

| Condition | Color |
|---|---|
| `progress >= 1` | Green |
| Open, past `targetDate` | Orange (overdue) |
| Open, not yet due | Blue/accent |
| No issue that cycle | Uncolored |

**Cycle drill-down panel** — clicking any cell opens a panel showing the *real, complete, team-wide* issue list for that cycle (`GET /roadmap?cycleId=`, optionally scoped by project/milestone; a cycle's column header opens every ticket of the customer in that cycle, `&slug=`, narrowed to the initiative's projects), paginated, with client-side search + status/priority filters. Clicking an issue card opens `IssueDetailModal`, where it's edited in place (SPA-758; each save invalidates the `roadmap` query).

### 7.4 Metrics Panel — `MetricsPanel`

**Data:** `GET /issueMetrics/?slug={slug}` → `{ issue_metrics[], cycle_metrics[] }`

**Filters:**
- Project selector (defaults to first project)
- Cycle selector (newest first; selecting a cycle auto-fills the date range)
- Date range (From / To) with a "Clear" link

**Cycle Scope vs Completed — `CycleBarChart`**  
Grouped bar chart: Scope vs Completed per cycle. Shows whether the team consistently completes what they plan.

**Issues by Status — `IssueMetricsView`**  
Stacked area chart driven by `cycle_metrics.issues_averages` — a day-by-day array of status-count snapshots accumulated across `issueMetrics` runs. Normally scoped to the selected cycle, but if the date range (not the cycle picker) was the last control the user directly edited, it instead merges every cycle's snapshots in that range into one series (heading switches to "— All cycles in range"). `Backlog` is excluded (this chart is always cycle-scoped, and Backlog issues never belong to a cycle). Mobile has a collapsible legend.

**Known gap:** a project with zero active cycles on a given day gets no `cycle_metrics` row at all that day (looks like the pipeline stopped, when it actually ran with nothing to report) — see `app/docs/TICKET_CYCLE_METRICS_PLACEHOLDER.md` for a drafted-but-reverted fix.

**Components available but not currently rendered:**  
`CycleHistoryChart`, `CycleTable`, `UncompletedIssuesList` — imported in `metrics-panel.tsx` but not rendered in the current UI.

Every panel on this page (Project Progress, SDLC Metrics, Timeline, Metrics) has a `PinButton` in its corner — pins that panel onto the viewer's own dashboard (`portal.pinned_panels`, `hooks/use-pinned-panels.ts`). Cross-page feature (also on Build/Bugs), not fully written up here.

### 7.5 Data flow

```
User lands on /{slug}/monitor
  ├── GET /issues?slug → ProgressPieChart ("Project Progress")
  ├── GET /roadmap/?slug → projects+milestones flattened, cycles pooled → RoadmapTimeline
  ├── GET /get-dora-metrics?linear_name= → SoftwareKPIs (9 SDLC tiles, 3x3 grid)
  ├── GET /issueMetrics/?slug → MetricsPanel (CycleBarChart + IssueMetricsView)
  └── (on cycle-cell click) GET /roadmap?cycleId= → drill-down panel
```

### 7.6 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/monitor/page.tsx` | Main page — fetches issues/roadmap data |
| `components/client/progress-pie-chart.tsx` | "Project Progress" donut, shared with Client Dashboard |
| `components/roadmap/software-kpis.tsx` | Software KPIs — fetches/renders the 9 SDLC tiles |
| `components/roadmap/roadmap-timeline.tsx` | Timeline shell — cycle windowing, drill-down fetch/state |
| `components/roadmap/ProjectRow.tsx` | Collapsed/expanded project row, per-milestone cycle membership |
| `components/roadmap/ProjectSummaryBar.tsx` | Summary bar + `MilestoneRow` cycle cells |
| `components/roadmap/TimelineHeader.tsx` | Cycle-window prev/next + column labels |
| `components/dashboard/pin-button.tsx` / `hooks/use-pinned-panels.ts` | Per-panel pin/unpin (cross-page) |
| `components/metrics/metrics-panel.tsx` | Metrics filter bar + chart grid |
| `components/metrics/cycle-metrics.tsx` | CycleBarChart + unused chart components |
| `components/metrics/issues-metrics.tsx` | Issues by Status area chart |
| `components/client/issue-inline-edit.tsx` | In-place editing in the ticket modal (SPA-758) |
| `supabase/functions/roadmap/index.ts` | Backend: `?slug=` (projects/milestones/cycles) and `?cycleId=` (paginated team-wide cycle issues) |
| `supabase/functions/dora/` | Backend: computes 7 of the 9 SDLC metrics from Git history, see [dora-flow.mmd](../supabase/functions/dora/diagrams/dora-flow.mmd) |
| `supabase/functions/get-dora-metrics/` | Read-only endpoint `SoftwareKPIs` calls |
| `supabase/functions/manual-metrics/` | `PATCH` endpoint for the 2 manually-entered SDLC metrics (Code Coverage, Sonar Quality Gate) |

---

---

## 8. Documents

> Customer/stakeholder (and admin previewing a customer): `app/[slug]/(portal)/documents/page.tsx`
> Developers use the same `/{slug}/documents` page; old `/dev/documents` links redirect there

See `app/docs/DOCUMENTS_FLOWS.md` for the full write-up — this section is a summary.

### Who sees it

`customer`, `stakeholder`, `developer`, and `admin` (while previewing a customer). The page differs sharply by role now, not just per-document permissions (see 8.1).

### 8.1 Role-based panels

| Panel | Customer / Stakeholder | Developer / Admin |
|---|---|---|
| "Wiki — coming soon" banner + Request dialog | ✅ | — |
| Their own requests (read-only) | ✅ | — |
| Requests they can fulfill (`canManage`) | — | ✅ |
| Project Documents list | ✅ full width | ✅ 2/3 width |
| Upload Document panel | — | ✅ 1/3 width |

Customers/stakeholders no longer upload directly — they submit a **Document Request** and a developer/admin fulfills it (uploads + auto-shares in one step). See 8.2.

**Resolving scope:** `slug` (clientName-based) comes from the previewed customer → URL param → profile → assignment fallbacks. `projectSlug` (the actual Linear slug used to scope storage) is resolved separately — admins via a `customers` lookup (they're never in anyone's `assignment_id`), everyone else via `profile.assignment_id.find(clientName === slug)?.linear_slug` falling back to their own `profile.linear_slug`.

### 8.2 Document Requests

**Source:** `use-document-requests.ts`, `request-document-dialog.tsx`, `document-requests-list.tsx`, `developer-document-requests.tsx`, `fulfill-document-request-modal.tsx`. Backend: `supabase/functions/document-requests/*`, table `portal.document_requests`.

1. **Request** (customer/stakeholder): title, optional Linear project, optional link to a past request, optional rich-text details (`RichTextEditor`, markdown-backed) in an expandable dialog → `POST /document-requests` → notifies assigned developers + admins.
2. **View**: split into pending "Document Requests" and completed "Documents Received" panels, 3-at-a-time with Show More. Scoping differs by role — customer/stakeholder see their own customer's; admin sees whichever customer they're previewing; **developer sees every customer they're assigned to**, not just the one project the Documents list itself is scoped to.
3. **Claim** (developer/admin): `PATCH { action: "claim" }` — optimistic lock, `409` if already claimed by someone else (shows a "Claimed by" badge to everyone else).
4. **Fulfill**: one modal, one file, three calls — `POST /storage` (upload) → `POST /storage/share` (grants the requester `read` access) → `PATCH /document-requests` (mark done; blocked with `409` if claimed by someone else and the caller isn't `admin`).
5. **Edit / Delete** (requester only, no admin bypass): Pencil/Trash2 buttons appear only for the person who created the request, and only while it's still unclaimed and not done. `PATCH { action: "edit" }` reopens the same dialog prefilled; `PATCH { action: "delete" }` removes it after a confirmation dialog. Both are re-validated server-side (`403`/`400`), not just hidden in the UI. See `app/docs/DOCUMENTS_FLOWS.md` §3–4 for the full permission rationale.

### 8.3 Project Documents — `DocumentsList`

**Data:** `GET /storage?user_id={documentsOwnerId}&project_slug={projectSlug}` — `documentsOwnerId` (`usePinnedPanelsOwnerId()`) is the previewed customer's id when one is set, otherwise the caller's own — needed so an admin/developer previewing a customer sees *that customer's* documents, not their own.

| Field | Purpose |
|---|---|
| `id` | Unique identifier |
| `file_name` | Display name, used to derive file format icon |
| `category` | Reports / Technical / Design |
| `created_at` | Shown as formatted date |
| `size` | File size string |
| `permission` | `"owner"`, `"write"`, or `"read"` |
| `project_slug` | Groups document under a project folder |

**Search** — AI-powered (SPA-513-Cycle20): debounced query sent to `GET /storage?...&search=`, ranked server-side by vector similarity against each document's vectorized title/category/content — pgvector, scoped by `project_slug` (see `FEATURES_FLOWS.md` §8) — with a plain filename/category substring fallback for anything the vector index missed. See `docs/DOCUMENTS_FLOWS.md` for the full breakdown, including the admin backfill for documents uploaded before this shipped.

**Category filter** — All / Reports / Technical / Design pills.

**Project grouping** — documents grouped by `project_slug`, header resolved to a human-readable name (from assignment/profile data, or the `customers` list for admins) rather than the raw slug. If 2+ projects, shows collapsible folder headers; if only one, folders hidden.

**Known gaps:** a `?id=` search param is included in the query cache key but doesn't actually filter results; category-only edits don't re-vectorize the document.

### 8.4 Document Row Actions

Actions appear on hover:

| Action | Who | What |
|---|---|---|
| **Open** | Everyone | `GET /storage/download?document_id=...&inline=true` → signed URL → new tab |
| **Download** | Everyone | `GET /storage/download?document_id=...` → signed download URL → new tab |
| **Share** | Anyone with access, admins | Opens ShareDocumentModal |
| **Category** | Anyone with access, admins | Popover with category options → `PUT /storage` |
| **Delete** | Anyone with access, admins | Confirmation, then `DELETE /storage`: a **soft delete** (the file stays in storage; the document disappears everywhere) → list refreshes |

There are no owners: a user has access to a document or doesn't. Documents uploaded from now on are visible to everyone on the initiative while they're on it (customer, stakeholders, developers, including people who join later); the uploader and, for a requested document, the requester always have it. Older documents keep the access they had. See `docs/DOCUMENTS_FLOWS.md` → "Access model".

### 8.5 Share Document Modal

A list of emails typed or pasted (comma-separated), each shown as a pill; people on the initiative are suggested while typing → `POST /storage/share` with `{ document_id, emails[], user_id }`. Portal users get access (skipping anyone who already has it) and a notification; any other email gets the file by email, attached up to 10 MB, otherwise a 7-day download link. See `docs/DOCUMENTS_FLOWS.md` → "Share Document Modal".

### 8.6 Upload Document — `UploadDocument`

Only rendered for developer/admin (`canUpload`) — see 8.1.

**Two ways to select:** drag & drop onto the dashed zone, or click to open file picker. Multiple files upload in parallel immediately on selection.

**Per-file status:** uploading spinner → complete checkmark → error X.

**Upload call:** `POST /storage` as `multipart/form-data`:

| Field | Value |
|---|---|
| `file` | Raw file |
| `bucket` | `"documents_bucket"` |
| `path` | `"uploads/{timestamp}-{filename}"` |
| `user_id` | Supabase auth UID |
| `email` | User email |
| `project_slug` | The page-resolved `projectSlug` (8.1) — not the raw route slug |

### 8.7 Permission model

| Permission | Open | Download | Share | Change Category | Delete |
|---|---|---|---|---|---|
| `read` | ✅ | ✅ | ✗ | ✗ | ✗ |
| `write` | ✅ | ✅ | ✅ | ✅ | ✗ |
| `owner` | ✅ | ✅ | ✅ | ✅ | ✅ |

### 8.8 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/documents/page.tsx` | Page shell — slug/projectSlug resolution, role-based panel composition |
| `app/dev/documents/page.tsx` | Redirect from the old `/dev/documents` to `/{slug}/documents` |
| `components/documents/documents-list.tsx` | Document list with search, filter, grouping |
| `components/documents/document-list-panel.tsx` | Document rows with all actions |
| `components/documents/ShareDocumentModal.tsx` | Share modal |
| `components/documents/upload-document.tsx` | Upload panel (developer/admin only) |
| `components/documents/update-document-entry.ts` | `useUpdateDocument` + `useDeleteDocument` mutations |
| `components/documents/use-document-requests.ts` | Shared `useDocumentRequests` hook + type |
| `components/documents/request-document-dialog.tsx` | Customer/stakeholder request dialog — also the edit dialog, rich-text description, enlarge toggle |
| `components/documents/document-requests-list.tsx` | Pending/done panels, detail modal, claim button, requester-only Edit/Delete |
| `components/documents/developer-document-requests.tsx` | Role gate + scoping wrapper for developer/admin |
| `components/documents/fulfill-document-request-modal.tsx` | Upload-and-share-in-one-step fulfillment modal |
| `supabase/functions/document-requests/*` | Create / claim / release / edit / delete / mark-done endpoints |

---

---

## 9. Chat

> Customer/stakeholder page: `app/[slug]/(portal)/chat/page.tsx` → `CometChatPage`
> Every role uses `/{slug}/chat`; `app/dev/chat/page.tsx` and `app/admin/chats/page.tsx` only redirect old links there

All three render the same `ChatLayout`. See `app/docs/CHAT_FLOWS.md` for the full write-up — this section is a summary.

### Who sees it

`customer`, `developer`, `stakeholder`, and `admin`. All roles open chat at `/{slug}/chat`, scoped to the initiative in the URL (admins: Initiative dropdown; developers: "Working on"). Admins' New Chat is locked to that customer. Old `/admin/chats` and `/dev/chat` links redirect to the right `/{slug}/chat` (see `app/docs/CHAT_FLOWS.md`).

Two distinct chat surfaces exist:
- **The standalone page** — full chat with a sidebar and conversation view. Admins open the same `/{slug}/chat` page of whichever initiative they're browsing, scoped to that customer.
- **Issue Chat** (`IssueCometChat`) — the Chat tab inside the Issue Detail Modal, scoped to one issue (see Issue Flows section).

### 9.1 CometChat Initialization — `initCometChatUser`

Shared by both the standalone page's `useCometChat` and `IssueCometChat`:

1. `CometChat.init(APP_ID, settings)` — initialise SDK.
2. `supabase.auth.getUser()` — get the Supabase UID.
3. Login to CometChat using the Supabase UID:
   - Already logged in as same user → reuse session.
   - Logged in as different user → logout, then login.
   - UID not found in CometChat → auto-create user (name = email), then login.

### `useCometChat(customerId?)` — group fetching

Paginates `GroupsRequestBuilder` (50/page, up to 20 pages). Admins fetch every public group; everyone else, joined-only. An optional `customerId` filters the result to groups whose `customerId` metadata matches — used when scoped to one customer (see 9.2).

**Leaving a chat** (`leaveGroup`) calls `CometChat.leaveGroup` — a real membership removal, not just a local hide. Admins can't leave chats at all (`canLeaveChats` is false for that role) so they stay readable/auditable.

### 9.2 Page Layout — `ChatLayout`

Two-panel split: sidebar (left) + chat area (right).

**Mobile:** one panel at a time. Sidebar by default; selecting a chat hides it. A "Back to chats" button returns to the sidebar.

**Scoping to one customer:** the inbox is always the URL's initiative. Admins: `useCustomerSlug()` + `usePinnedPanelsOwnerId()` resolve the slug to the customer's user id, passed as `controlledCustomerId` (no separate customer filter inside chat anymore). Developers: the assignment matching the slug. Customers/stakeholders: their own chats.

**Auto-open `CreateChatModal`** when `ready` fires **only** if the URL has `?newChat={title}` — there is no longer an auto-open for "customer with no chats".

### 9.3 Sidebar — `ChatSideBar`

**Group chats** — rows with avatar (initials) and group name. If groups span multiple `projectSlug` values (from group metadata), they are grouped into collapsible sections by project. When `canLeaveChats`, hovering a row shows ✕ to actually leave that chat (removes CometChat membership).

**Direct chats (AI Agent)** — the UI and `DirectChat.tsx` conversation view both still work, but nothing in the current app creates a new entry in this list — functionally dead, not removed.

**New Chat button** — always at the bottom of the sidebar; also in the header for customers only.

### 9.4 Creating a Group Chat — `CreateChatModal`

User types a title and clicks Create. `createSupportGroup(title, customerId?, projectSlug?)` assembles members automatically:

**If customer:** `GET /assignments?customer_id={profile.id}` → adds all assigned developers + stakeholders.

**If stakeholder:** `GET /assignments?developer={profile.id}` → finds the assigned customer, then `GET /assignments?customer_id={customerId}&onlyDev=true` → adds that customer's developers.

**If admin/developer creating on behalf of a previewed customer:** the customer's id is passed in directly (`customerId` arg) instead of derived from the creator.

For any UID not yet in CometChat → `CometChat.createUser()` is called first. Group GUID: `customer_{profile.id}_{timestamp}`, type `PUBLIC`. Metadata: `{ customerId, projectSlug }`. **Ownership is transferred** to a fixed staff account (`NEXT_PUBLIC_COMET_ADMIN_UID`) right after creation, so the creator can leave later without CometChat's `ERR_OWNER_EXIT_FORBIDDEN`.

### 9.5 Opening chat from an issue card

```
/acme/dashboard  →  /acme/chat?newChat=SPA-42%20Issue%20title
```

The `?newChat` param pre-fills the modal title and opens it automatically.

### 9.6 Issue Chat — lazy group creation

Unlike the standalone page, `IssueCometChat` never creates a group or adds members just for opening the tab — it only looks up the deterministic GUID `issue_{issueId}`. The group (and its members, resolved from whoever's role sends first — including a customer-lookup-by-slug path for a developer/admin sending first) is only created on the first message, with a "Creating chat and adding users…" loader and the same staff-ownership handoff as 9.4. See `app/docs/CHAT_FLOWS.md` for full detail.

### 9.7 Data flow

```
User lands on /{slug}/chat
  ├── initCometChatUser() → init, resolve Supabase user, login/create-if-missing
  ├── customerId = customerSlug ? resolve-slug-to-id : undefined
  ├── fetchGroups(customerId) (paginated; joined-only unless admin; filtered if customerId set)
  ├── ready = true → UI renders
  ├── if ?newChat → CreateChatModal auto-opens
  └── User selects group → GroupChat renders with real-time listener
```

### 9.8 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/chat/page.tsx` | Customer/stakeholder entry (and admin previewing a customer) — reads `?newChat`, passes `fallbackProjectSlug` |
| `app/dev/chat/page.tsx`, `app/admin/chats/page.tsx` | Redirect old links to `/{slug}/chat` |
| `components/chat/CometChat/ChatLayout.tsx` | Two-panel layout, customer scoping/filter, selection state, auto-open logic |
| `components/chat/CometChat/ChatSideBar.tsx` | Sidebar — groups, direct chats (unreachable), projectSlug grouping, admin customer filter |
| `components/chat/CometChat/useCometChat.ts` | Group fetch/pagination, group creation, `leaveGroup` |
| `components/chat/CometChat/initCometChatUser.ts` | Shared SDK init + login/create-user logic |
| `components/chat/CometChat/CreateChatModal.tsx` | New chat modal |
| `components/chat/CometChat/GroupChat.tsx` | Standalone-page group conversation view |
| `components/chat/CometChat/DirectChat.tsx` | AI agent direct conversation — currently unreachable |
| `components/chat/CometChat/IssueCometChat.tsx` / `getOrCreateIssueGroup.ts` / `IssueGroupChat.tsx` | Embedded issue chat — lazy group creation on first message |
| `components/chat/CometChat/constants.ts` | APP_ID, REGION, AUTH_KEY |

---

---

## 10. Settings

> Main page: `app/[slug]/(portal)/settings/page.tsx`

### Who sees it

`customer` via their sidebar. `admin` when viewing a specific customer's panel.

### Admin viewing a customer's settings

`CustomerSlugContext` provides the customer slug. `SettingsTabs` detects this and fetches the customer list to resolve the correct `userId` and `customer_id` (Stripe ID) for that customer, so the admin sees the same data the customer would.

### 10.1 Tab structure

| Tab | Content |
|---|---|
| **Staffing** *(default)* | The team assigned to this customer |
| **Billing** | Stripe subscription, invoices, and payment method |

> A `"documents"` tab case exists in the code but has no tab button — it is unreachable in the current UI.

### 10.2 Staffing Tab

**Data:** `GET /assignments?customer_id={userId}` → all assigned developers and stakeholders. The edge function also looks up each `user_id` in `portal.developers` and attaches `bio`/`tech_stack`/`developer_type` to the row, plus the assignment's own `id` (as `assignment_id`).

Each team member card shows: avatar (initials), name, email, role badge (always "active"), join date, weekly hours (`allocation`).

**Developer Details popup — `DeveloperDetailsModal`** — clicking a team member card opens a dialog with name, email, role/position, date added, bio (falls back to "No bio provided yet."), and tech stack as badges (falls back to "No tech stack listed yet."). Purely presentational — it just renders the `bio`/`tech_stack` already on the assignment row. Admins edit these values from the Admin Panel (§3.8 Edit Developer Profile).

An **Edit** button appears in the popup header only when `profile.role === "customer"` **and** the developer's `developer_type` is `"internal"` — i.e. one the customer added themselves (see Add Developer below). Not shown for `spark_fde` developers or to admins. Clicking it opens `EditInternalDeveloperModal`.

**Add Developer button — `AddDeveloperModal`** (customer-facing, `components/settings/add-developer-modal.tsx`) — shown only when `profile.role === "customer"`. A toggle lets the customer either:
- **Internal** — fill in email (required), name, phone, weekly hours (required), and optional bio/tech stack (shared `TechStackPicker`), then immediately create the developer (`POST /users?type=developer` with `developerType: "internal"`, optionally `PATCH /users?type=developer-profile` for bio/tech stack) and assign them (`POST /assignments`). The Staffing list refreshes right away.
- **Spark & Co FDE** — fill in role needed (required), optional weekly hours, optional notes, then `POST /developer-requests`, which emails every `admin` user the request. No account/assignment is created — an admin assigns an actual developer manually afterward.

Internal developers created this way are indistinguishable from admin-created ones in the Admin Panel — same `users` row, same `role: "developer"` — so admins can View/Edit Profile and re-assign them normally (§3.1).

**Editing an Internal developer — `EditInternalDeveloperModal`** (`components/settings/edit-internal-developer-modal.tsx`) — pre-fills from the team member row already in memory (no extra fetch). Editable: first/last name, phone, weekly hours (required), bio, tech stack. On save: `PATCH /users` (name/phone) → `PATCH /users?type=developer-profile` (bio/tech stack) → `PATCH /assignments` (weekly hours, via the new `updateAssignment.ts` handler — `POST /assignments` only creates/no-ops on an existing pair, it never updates `allocation`). Invalidates `["assignments", customerId]` on success.

**Request Change button** — opens a Cal.com booking link in a new tab, pre-filled with the first assigned developer's email. Lets the customer book a call to request staffing changes.

### 10.3 Billing Tab

**Data:** `GET /stripe/client?customer_id={stripeCustomerId}` — full Stripe snapshot:

| Field | Content |
|---|---|
| `subscription` | Stripe subscription (including `status`) |
| `upcomingInvoice` | Next scheduled invoice date and amount |
| `invoices[]` | Historical invoice list |
| `paymentMethod` | Card brand, last 4, expiry |

**Outstanding Balance — `PendingBalancePanel`**  
Sum of `amountDue - amountPaid` across all invoices. Green if zero, warning yellow if positive.

**Next Invoice — `NextPaymentPanel`**
- Active subscription → shows next date and estimated amount.
- Canceled subscription → "Subscription canceled" message + **Renew Subscription** button → Stripe Customer Portal.
- No upcoming invoice → "No upcoming invoice scheduled."

**Invoice History — `InvoicesPanel`**  
Lists invoices with date, amount, and status badge (paid=green, open=yellow, void=grey, failed=red). Shows 5 by default with a "Show all N invoices" toggle. Each invoice with a PDF has a download button.

**Payment Method — `PaymentMethodPanel`**  
Shows card brand, last 4 digits, expiry. "Add Card" or "Update Card" button calls `POST /stripe/create-customer-portal` → Stripe-hosted portal URL opened in new tab.

**Admin billing controls** (admins only, above the panels; details in `docs/SETTINGS_FLOWS.md` → Tab 2 — Billing): Stripe Customer ID, invoicing mode (automatic/manual) and **invoice settings**, all through `stripe-edit`, which needs the admin's own session token. Invoice settings (SPA-754) are a **Flat rate / Charge hourly** toggle plus the client's **currency** (default USD):

- **Flat rate:** an amount every N day/week/month/year, charged by the Stripe subscription.
- **Charge hourly:** pauses the subscription's collection. The admin sets the invoice frequency and an hourly rate for each developer assigned to the initiative (pre-filled). A **Generate invoice** button opens a modal that asks for each developer's hours worked and shows hours × rate and the total. Confirming creates a Stripe invoice (one line per developer) and has Stripe email it to the client. The period is the frequency's length, starting the day after the last invoice's period (the first one asks for its start date). Each period can only be invoiced once.

### 10.4 Data flow

```
User lands on /{slug}/settings
  ├── if admin viewing customer:
  │     GET /users?type=customers → resolve effectiveUserId + effectiveCustomerId
  ├── GET /stripe/client?customer_id → billing data
  ├── Staffing tab (default):
  │     GET /assignments?customer_id → team members
  └── Billing tab:
        GET /stripe-edit?customer_id → billing mode, flat/hourly, currency, amount, frequency
        admins: Stripe ID + invoicing mode + invoice settings
          (hourly: GET /stripe-edit?view=hourly → rates, last invoice, next period;
           Generate invoice → POST /stripe-edit?action=generate-invoice)
        PendingBalance + NextPayment + Invoices + PaymentMethod
```

### 10.5 API Endpoints

| Action | Method | Endpoint |
|---|---|---|
| List team members for a customer (includes `bio`/`tech_stack`/`developer_type`) | GET | `/assignments?customer_id={userId}` |
| Create a developer (used for customer-added Internal developers) | POST | `/users?type=developer` |
| Update a user's name/phone (used to edit an Internal developer) | PATCH | `/users` |
| Get/update a developer's bio + tech stack | GET / PATCH | `/users?type=developer-profile` |
| Assign a developer to a customer | POST | `/assignments` |
| Update an assignment's weekly hours | PATCH | `/assignments` |
| Request a Spark & Co FDE developer (emails all admins, no record created) | POST | `/developer-requests` |
| Get Stripe billing snapshot | GET | `/stripe/client?customer_id={stripeCustomerId}` |
| Open Stripe Customer Portal (add/update card, renew) | POST | `/stripe/create-customer-portal` |
| Get/set billing mode and invoice settings (flat or hourly, currency, amount, frequency, developer rates); editing is admin only | GET / PATCH | `/stripe-edit?customer_id={customerId}` |
| Hourly: developers' rates, last invoice, next period (admin only) | GET | `/stripe-edit?customer_id={customerId}&view=hourly` |
| Hourly: generate and email an invoice from the hours worked (admin only) | POST | `/stripe-edit?action=generate-invoice` |

### 10.6 File Map

| File | Responsibility |
|---|---|
| `app/[slug]/(portal)/settings/page.tsx` | Page shell |
| `components/settings/settings-tabs.tsx` | Tab switcher, ID resolution for admin |
| `components/settings/staffing-section.tsx` | Team list + Cal.com button |
| `components/settings/developer-details-modal.tsx` | Popup shown when a team member card is clicked |
| `components/settings/add-developer-modal.tsx` | Customer-facing Add Developer modal (Internal creation + Spark & Co FDE request) |
| `components/settings/edit-internal-developer-modal.tsx` | Customer-facing edit modal for their own Internal developers |
| `components/shared/tech-stack-picker.tsx` | Shared drag-to-reorder tech stack chip editor |
| `components/settings/billing-section.tsx` | Billing layout — assembles all panels, plus the admin billing controls (invoice settings: flat or hourly) |
| `components/settings/hourly-billing.tsx` | SPA-754: developer rate inputs, hourly summary, Generate invoice modal |
| `lib/hourly-billing.ts` | Currencies, money formatting, period preview |
| `supabase/functions/stripe-edit/` | Billing settings endpoint; `hourly.ts` (rates, invoice generation) and `hourlyBilling.ts` (pure: periods, rates, invoice lines) |
| `components/settings/billing-panels/pending-balance.tsx` | Outstanding balance |
| `components/settings/billing-panels/next-payment-panel.tsx` | Next invoice + canceled state |
| `components/settings/billing-panels/invoices-panel.tsx` | Invoice history |
| `components/settings/billing-panels/payment-method-expand.tsx` | Card display + Stripe portal redirect |
| `context/CustomerSlugContext.tsx` | Customer slug for admin preview |

---

---

## 11. Environments & Schema Routing

There is a single schema, **`portal`**, used everywhere — local dev and production alike. The old `portal`/`portaldev` split (and the `x-portal-schema` header / `resolvePortalSchema` mechanism that picked between them) has been removed entirely; `supabase/functions/utils/schema.ts` no longer exists, and `.env.development.local` (which used to set `NEXT_PUBLIC_SUPABASE_SCHEMA="portaldev"`) has been deleted.

- `supabase/functions/*/index.ts` — every edge function hardcodes `const schema = "portal";` right after parsing the request, threaded down into every handler.
- Components that query Supabase directly with the anon key (not through an edge function) — `use-issue-update-badge.ts`, `use-document-requests.ts`, `use-pinned-panels.ts`, `issue-detail-modal.tsx`, `set-password/page.tsx` — call `supabase.schema("portal").from(...)` directly; there is no more `PORTAL_SCHEMA` export from `lib/supabase-client.ts`.
- `lib/api-headers.ts` (`API_HEADERS`/`API_JSON_HEADERS`, used for edge-function `fetch()` calls) no longer attaches an `x-portal-schema` header.

When creating new tables (e.g. `services`/`diagrams`, see [section 4.6](#46-design-tab--services--diagrams)), they only need to exist in the `portal` schema now.

### 11.1 File Map

| File | Responsibility |
|---|---|
| `lib/supabase-client.ts` | Anon-key Supabase client (`supabase`); no longer exports a schema constant |
| `lib/api-headers.ts` | `API_HEADERS`/`API_JSON_HEADERS` for edge-function requests — no schema header |
| `supabase/functions/client.ts` | Service-role Supabase client shared by all edge functions (bypasses RLS) |
| `supabase/functions/*/index.ts` | Each hardcodes `const schema = "portal";` |

---

## 12. AI Features & Config-Driven AI Client

Every edge function that calls an LLM goes through one shared client, **`supabase/functions/lib/aiClient.ts`** (SPA-514). Provider, model, base URL and key all come from env vars, so switching providers (Google Gemini, OpenAI, Hugging Face router, self-hosted vLLM, Ollama, or anything else OpenAI-compatible) is a config change, not a code change. It's used by suggested features, the debounce analyzers (called by the marketing site, see 12.5), Query (§13) and the global query "Ask your app anything" (`docs/ASK_FLOWS.md`).

### 12.1 Environment variables

Set these as Supabase Edge Function secrets (`supabase secrets set ...`), or in `supabase/functions/.env` for local development.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `AI_API_KEY` | **Yes** | — | Bearer token sent to the provider. **If unset, AI features are off** (see 12.3) |
| `AI_MODEL` | **Yes** | — | Model id sent as `model`, e.g. `gemini-3.8-flash`, `gpt-4.1-mini`, or `Qwen/Qwen2.5-Coder-3B-Instruct` on the HF router |
| `AI_BASE_URL` | **Yes** | — | OpenAI-compatible base URL (for OpenAI itself: `https://api.openai.com/v1`). Requests go to `{AI_BASE_URL}/chat/completions`. **If unset, AI features are off** |
| `AI_PROVIDER` | No | `openai` | Label only, used as the prefix of error messages (e.g. `gemini error: ...`). It does **not** change the request format |
| `AI_FALLBACK_MODEL` | No | — | Another model on the same provider, tried when `AI_MODEL` still answers "busy" (429/5xx, e.g. Gemini's 503 "high demand") after the retries. Busy answers are retried twice with backoff by the OpenAI SDK under aisuite; if they stay busy, callers get "The AI model is busy right now…" (Query shows it as is) |

`AI_REASONING_EFFORT` is **no longer read** (aisuite drops `reasoning_effort`). Models that "think" by default (Gemini flash, gpt-oss) use their default effort, so calls can be slower than before.

Current configuration (since November 2026): Hugging Face Inference Providers router, with the team lead's account (needs prepaid credits or PRO: Hugging Face stopped giving Free accounts monthly credits in October 2026, and without them every call fails with "You have no remaining credits"). `AI_MODEL` can be any chat model the router serves; append `:provider` (e.g. `:fastest`) to pin one. Leave `AI_FALLBACK_MODEL` **unset** unless the provider serves it: a fallback model from another provider would 404.

```
AI_PROVIDER=huggingface
AI_BASE_URL=https://router.huggingface.co/v1
AI_MODEL=Qwen/Qwen2.5-Coder-3B-Instruct
AI_API_KEY=hf_...
```

Small models (3B) follow instructions loosely: in Query they may write the explanation in Chinese or get complex SQL wrong. A larger one (`Qwen/Qwen2.5-Coder-32B-Instruct`, `meta-llama/Llama-3.3-70B-Instruct`) is more reliable, if the router's providers support forced tool calls for it.

Previous configuration, Google Gemini through its OpenAI-compatible endpoint, on the free tier (rate-limited; the limits per project are in Google AI Studio). Key from https://aistudio.google.com → Get API key. (It used `AI_REASONING_EFFORT=low` to keep Query answers to a few seconds; that variable is no longer read.)

```
AI_PROVIDER=gemini
AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
AI_MODEL=gemini-3.8-flash
AI_FALLBACK_MODEL=gemini-2.5-flash
AI_API_KEY=AIza...
```

On Gemini's free tier, Google may use what's sent (prompts) to improve its products. For Query that means questions and database structure, never rows. Consider a paid tier before using it with client databases.

> **Migration note:** before SPA-514 the debounce analyzers read `OPENAI_API_KEY` and hardcoded `gpt-4.1-mini` against OpenAI's `/v1/responses` endpoint, and `generateSuggestion.ts` was hardcoded to Hugging Face. `OPENAI_API_KEY` is **no longer read by anything**. To keep the previous behavior, set `AI_API_KEY` to the old OpenAI key and `AI_MODEL=gpt-4.1-mini`, with `AI_BASE_URL=https://api.openai.com/v1`.

### 12.2 How it works

`requestJson<T>(prompt, { name, schema })`:

1. Throws immediately if `AI_API_KEY`, `AI_BASE_URL` or `AI_MODEL` is missing. No network call is made.
2. Calls `client.chat.completions.create` from the `aisuite` package (`npm:aisuite@0.1.1`, its `openai` provider with `baseURL: AI_BASE_URL`), model `openai:{AI_MODEL}`, a single `user` message containing the prompt, and one tool `respond` with `strict: true` and `parameters: schema`, forced with `tool_choice`.
3. On a provider error it throws `"{AI_PROVIDER} error: {message}"` (or `AiBusyError` when it stays busy), and on an empty completion it throws `"{AI_PROVIDER} returned no content"`.
4. Parses the `respond` call's arguments (or `message.content` if the model ignored the tool) with `parseJsonContent` and returns it typed as `T`. Some Hugging Face providers wrap the JSON in ```` ```json ```` fences or add a `<think>…</think>` block before it; both are stripped.

`aiEnabled()` returns whether `AI_API_KEY` and `AI_BASE_URL` are set, for callers that want to check up front.

Why a forced tool call instead of `response_format`: aisuite's OpenAI adapter only forwards a fixed list of fields and drops `response_format` and `reasoning_effort`, but it passes `tools` and `tool_choice` through, and every caller depends on strict schema-enforced JSON. The chosen model/provider must therefore support tool calling with a forced `tool_choice`. aisuite's `anthropic` provider drops `tool_choice`, so only the `openai` provider is used, with any OpenAI-compatible endpoint.

### 12.3 Behavior when AI is disabled or fails

| Caller | On error or no key |
|---|---|
| `debounce` → `analyze-build` | Catches the error and returns all-false flags (`audience/problem/solution: false`), with status **500**. A marketing-site form that only reads the flags sees "nothing filled in" (see 12.5) |
| `debounce` → `analyze-streamline` | Same pattern: all-false flags (`process/impact/idea: false`), status 500 |
| `debounce` → `analyze-scale` | Same pattern: all-false flags (`team/system/limitations: false`), status 500 |
| `suggested-features` → `generate` | Returns a `500` with the error message |
| `suggested-features` → `generate-all` (cron) | Each project's failure is logged and counted in `failed`. The run continues and creates no suggestions |
| `query` | No key: `503` "AI isn't configured for the portal". A provider error: `500` with the provider's message, shown on the Query page |

### 12.4 AI-driven files

| File | What it uses AI for |
|---|---|
| `supabase/functions/lib/aiClient.ts` | The shared client: env config, `requestJson`, `aiEnabled` |
| `supabase/functions/debounce/index.ts` | Router: `POST /debounce?type=build` / `?type=streamline` / `?type=scale` |
| `supabase/functions/debounce/analyze-build.ts` | Classifies a new-product message for audience / problem / solution (schema `build_analysis`) |
| `supabase/functions/debounce/analyze-streamline.ts` | Classifies a process-optimization message for process / impact / idea (schema `streamline_analysis`) |
| `supabase/functions/debounce/analyze-scale.ts` | Classifies an existing-product message for team / system / limitations (schema `scale_analysis`) |
| `supabase/functions/suggested-features/generateSuggestion.ts` | Prompt + one suggested feature per Linear project (schema `suggested_feature`: `title`, `description`, `milestoneId`) |
| `supabase/functions/suggested-features/generateAllSuggestions.ts` | Weekly cron loop that calls `generateSuggestionForProject` for every customer's projects |
| `supabase/functions/query/prompt.ts` | Turns a plain-text question into SQL from a client database's structure (schema `sql_query`: `answerable`, `sql`, `explanation`). See §13 |
| `supabase/functions/ask/prompt.ts` | Answers a question about a project from its matched documents, tests and issues (schema `project_answer`: `found`, `answer`, `sources`). See `docs/ASK_FLOWS.md` |
| `supabase/functions/suggested-features/query.ts` | `PROJECT_CONTEXT_QUERY`: the Linear context fed into the suggestion prompt |
| `supabase/migrations/20260929120000_schedule_suggested_features_cron.sql` | Schedules the weekly AI generation run (Mon 06:00 UTC) |

### 12.5 Debounce analyzers (used by the marketing site)

The `debounce` edge function is **not called by the portal**: its callers are the forms on the **marketing site**, a separate project. Before a prospective client can send their message, the form posts the text here and the AI checks it covers what the form asks for. Nothing in this repo references it, so it's easy to mistake for dead code: don't remove it or change its responses without checking the marketing site.

| Request | Who it's for | Checks whether the message describes | Response |
|---|---|---|---|
| `POST /functions/v1/debounce?type=build` | Customers building a new product (hire us to develop it) | **audience** (who the product is for), **problem** (the problem they're fixing), **solution** (how they intend to fix it) | `{ audience, problem, solution }` |
| `POST /functions/v1/debounce?type=streamline` | Businesses optimizing current processes (hire us as their tech team) | **process** (the process they're trying to automate), **impact** (the impact on their business), **idea** (their thoughts on how to optimize it) | `{ process, impact, idea }` |
| `POST /functions/v1/debounce?type=scale` | Businesses with an existing product and team that need AI efficiency (FDEs or a platform license) | **team** (who is currently working on their product), **system** (the system they're working on), **limitations** (the obstacles they're facing) | `{ team, system, limitations }` |

Request body for all three: `{ "message": "<the text the user typed>" }`. Each flag is `true` when the message clearly covers it; the form decides from them whether to let the user send. A missing or non-string `message` gets a `400 { error: "Invalid message" }`; any other `type` (including the old `idea` and `current-state` values), or a method other than `POST`, gets `404`.

**Which AI it uses:** whatever the project's `AI_*` secrets point at (12.1), through `requestJson` in `lib/aiClient.ts`, the same as suggested features and Query. There's no separate model or key for it, so changing `AI_MODEL` or the provider changes how these forms judge messages too. After switching models, try each form with a message that should pass and one that shouldn't: a small model (e.g. a 3B one) can answer `false` for messages that do cover a point, which blocks real prospective clients.

**When the AI fails** (provider down, out of credits, no `AI_API_KEY`, invalid JSON), the function answers **500 with every flag `false`**, the same shape as "nothing covered". A form that only reads the flags then tells the user their message is incomplete when the problem is on our side. The status code is the only way to tell the two apart.

**Auth:** it runs with JWT verification on (only `cometchat` is exempt), so the marketing site sends a Supabase key in `Authorization`. If the marketing site ever points at another Supabase (for example a self-hosted one), it needs that instance's URL and anon key.

Files: `supabase/functions/debounce/index.ts` (router), `analyze-build.ts`, `analyze-streamline.ts`, `analyze-scale.ts`.

The rest of the Suggested Features flow (cards, accept/decline, project/milestone overrides) doesn't call the AI and is documented in `docs/BUILD_AND_BUGS_FLOWS.md` → *Suggested Features*.

The vector/semantic search features (similar issues, similar tests, document search) use embeddings through pgvector (`supabase/functions/lib/vector.ts`) and **do not** go through `aiClient.ts` or these env vars. The global query uses both: pgvector to find the sources, then `aiClient.ts` to write the answer.

---

## 13. Query

See `docs/QUERY_FLOWS.md` for the full write-up — this section is a summary.

**What:** anyone on the client's pages connects one of its own databases (SPA-487 to SPA-492; one adapter per engine in `data-sources/engines.ts`): PostgreSQL and MySQL today; SQL Server / Azure SQL is written but shown as "coming soon" until Supabase's edge runtime reaches Deno 2.7 (see `QUERY_FLOWS.md` → Database engines), the portal reads and stores its structure, and anyone on the page can then ask it questions in plain text. The AI writes the SQL from the structure, and the portal runs it read-only and shows the rows. The client's rows are never copied into Supabase.

**Where:** `/{slug}/query`, the **Query** item in every role's menu. Everyone who can open the client's pages uses it: admins (any client), its customer, and the stakeholders and developers assigned to it.

| | Admin | Customer, stakeholder, developer |
|---|---|---|
| Ask, rerun, edit the SQL (anyone's past queries) | Yes | Yes |
| Past queries | The client's, with who asked | The client's, with who asked |
| Connect a database, see the connections (all but the password) and their structure | Yes | Yes |
| Edit, delete, refresh the structure | Any connection | Only the ones they added |

The backend checks it too: both edge functions (`data-sources`, `query`) resolve the caller from the session token, and `canQueryCustomer` (`data-sources/clientAccess.ts`, the same rule as Ask's `canAsk`) decides about the client the connections belong to; changing one also needs `canManage`: an admin, or `data_sources.created_by` is the caller (`401` / `403` otherwise). Since the SQL can be edited, whoever asks can read anything the connection's database user can: connect with a user that only reads the tables meant to be seen.

**Connections:** stored in `portal.data_sources`, with the password in Supabase Vault (one secret per connection, removed by trigger when the connection is deleted). Each save is tested first ("Test connection" can be run on its own). Cards can be edited (an empty password keeps the stored one) and deleted after a confirmation, by an admin or whoever added them.

**Structure:** read from `pg_catalog` after every save or edit, or with Refresh structure. It covers tables, views, columns and types, keys and enum values, only what the connecting user can read. It's stored as JSON in the private bucket `data_source_schemas` (`{customer_id}/{data_source_id}.json`), and the cards show it under "View structure".

**Questions:** `POST /query` asks every good connection (structure read, no `schema_error`) at once. For each, the AI (§12) returns one `SELECT`; anything else is refused before it's sent. It runs in a `READ ONLY` transaction with a 15 s timeout and at most 500 rows. The page shows one response: a single table with every connection's rows, a `Connection` column saying which database each row came from, plus which ones couldn't answer and why.

| File | Purpose |
|---|---|
| `app/[slug]/(portal)/query/page.tsx` | The page |
| `components/query/*` | Connection form, cards, structure viewer, question panel |
| `supabase/functions/data-sources/` | Connections and structure |
| `supabase/functions/query/` | Questions → SQL → rows |
| `supabase/migrations/20261014120000_add_data_sources.sql`, `20261015120000_data_sources_delete_vault_secret.sql` | Table, Vault functions and trigger, bucket |

---

## 14. Ticket Systems (Linear / Jira)

> Full reference: `docs/TICKET_SYSTEMS.md`.

Each customer's tickets live either in Spark & Co's **Linear** workspace (the default) or in the customer's own **Jira**. It's chosen per customer in Add/Edit Customer (§3.4). The portal sends ticket requests through one wrapper (`supabase/functions/lib/tickets/provider.ts`), which routes each one to the customer's system. Both adapters return the same shapes, so the pages don't branch.

**Stored:** `customers.systems.tickets` (`"linear"` / `"jira"`; missing = Linear), `customers.systems.jira = { base_url, email }`, the Jira API token in Supabase Vault (`ticket_token:{customer_id}`), and the Linear slug or Jira project key in `customers.linear_slug`. No new tables or columns.

**Covered so far:** the `issues` function (Build and Bugs pages, ticket detail) and the `roadmap` function. Other Linear callers (dashboard panels, metrics, suggested features, chat, demo videos, vector sync…) still call Linear directly, so for Jira customers they're empty or show an error. File attachments aren't supported for Jira yet.

**Jira in short:** project key = customer; epics = projects; versions = milestones; sprints = cycles; issue type Bug/Story = the `bug`/`feature` labels the pages filter by. A Jira status with the same name as a portal state (Business Review, QA, UAT…) is that state; anything else goes by category (to do → Backlog, in progress → Development, done → Done).

| File | Purpose |
|---|---|
| `supabase/functions/lib/tickets/` | Wrapper, ids, Linear and Jira adapters |
| `supabase/functions/users/ticketSystemSettings.ts` | Validate, test and save a customer's ticket system |
| `components/shared/ticket-system-fields.tsx`, `lib/ticket-systems*.ts` | Ticket system fields in Add/Edit Customer |
| `supabase/migrations/20261101120000_ticket_system_vault_token.sql` | Vault token functions |
