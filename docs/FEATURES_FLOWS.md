# Portal Flows

Reference for how the main customer-developer collaboration flows work end to end.

---

## Roles

| Role | What they can do |
|---|---|
| `customer` | Approve tests, submit decisions, record UAT results, complete Business Review, record UAT outcome (Approved/Fixes Required), **create Linear projects** |
| `stakeholder` | Same as `customer`, plus reopening a `Done` issue back to `Development` |
| `developer` / `admin` | Create issues, ask questions, create test cases |

These permissions are derived from `profile.role` (UserContext) and evaluated as `canAnswer` (customer/stakeholder) and `canAsk` (developer/admin) inside `IssueDetailModal`.

**Editing a ticket (SPA-758, no edit modal):** the same rule wherever `IssueDetailModal` opens (Build, Dashboard, Developer, Demos, Roadmap, Monitor, Ask your app anything, similar-ticket warnings, deep links): admins and developers can always edit the title and description; customers and stakeholders only while the ticket is open (not Done, Approved or Canceled) (`canEditTicket`). Both are edited in place, together (`components/client/issue-inline-edit.tsx`): the pencil in the header's top right, next to the copy-link icon, opens the Description tab and turns the title into a field and the description into the editor; its Save (or Enter in the title) saves both in one request, its Cancel (or Escape) drops both; the pencil again saves when something changed and cancels when nothing did. An empty title isn't saved. Cycle and release are header badges with a picker, next to priority and status, for developers and admins. Each save shows right away in the ticket, while every ticket list (Build, Dashboard, Developer, Roadmap, Demos) refetches.

---

## 1. Create a Feature Request

**Entry point:** "Create Issue" button — `components/shared/create-issue.tsx`

1. User clicks **Create Issue**.
2. A type-picker dialog appears. User selects **Feature Request**.
3. The form asks for:
   - **Title** — required
   - **Description** — plain-language explanation of the feature
   - **Requirements** *(optional)* — what success looks like
   - **Project** *(optional)* — links the issue to a Linear project
   - **Priority** — Low / Medium / High / Urgent (default: Medium)
4. User clicks **Submit Issue**.
5. `POST /issues/create` is called with `{ title, description, priority, slug, projectId? }`.
6. The issue is created in Linear and returns an identifier (e.g. `SPA-42`).
7. A success toast shows the identifier. The dialog closes and resets.

> The same flow applies to **Bug Report** and **UAT Test Case** types — only the form fields differ. **Release** (a Linear milestone) goes through a separate `POST /issues/milestone` endpoint and requires a project to be selected first. **Project** goes through its own `POST /issues/project` endpoint — see section below.

**How the Project dropdown gets populated:** `CreateIssue` calls `GET /issues/projects?slug={slug}`, which reads the `linear_projects` array from `portal.customers` and fetches their names from Linear. This means the dropdown always reflects `customers.linear_projects` as the source of truth — including any projects created via the portal.

`profile.linear_slug` is only set directly on the profile for `role: "customer"` users (their `users.customer_id` points to a `customers` row, which has `linear_slug`). Stakeholders/developers don't have it at the top level — their customer associations live in `profile.assignment_id[].linear_slug`, keyed by `clientName`. Pages rendering `CreateIssue` for non-customer roles (e.g. `app/[slug]/(portal)/dashboard/page.tsx`) must compute `linearSlug` by matching `profile.assignment_id[].clientName` against the currently selected customer slug and pass it as the `linearSlug` prop — otherwise the Project dropdown stays empty for stakeholders.

---

## 1b. New Project Request *(Client Dashboard)*

**Entry point:** "New project Request" button — `components/client/request-project-dialog.tsx` — rendered next to the project filters on the Client Dashboard (`app/[slug]/(portal)/dashboard/page.tsx`).

Unlike Bug/Feature/UAT, this does **not** create anything in Linear. It notifies the agency's admins by email so they can scope and create the project manually.

1. User clicks **New project Request**.
2. A dialog opens with an info banner ("Tell us about your idea and we'll email our team the details…") and a form:
   - **Title** — required
   - **Description** *(optional)* — rich text editor (`RichTextEditor`, same component used for Feature Request descriptions)
3. User clicks **Send Request**.
4. `POST /project-requests` is called with `{ title, description?, requestedBy, slug }`.
5. Backend (`supabase/functions/project-requests/createProjectRequest.ts`) queries `portal.users` for every row with `role === "admin"` and emails each one via Resend (`sendProjectRequestMail.ts`) with the title, description, requester email, and client slug.
6. A success toast confirms the request was sent; the dialog closes and resets.

**API endpoint:** `POST /project-requests`

| Field | Required | Notes |
|---|---|---|
| `title` | ✅ Yes | Project idea title |
| `description` | No | Rich-text/markdown description |
| `requestedBy` | No | Email of the requesting user |
| `slug` | No | Customer slug, included in the email for context |

> Historical note: `components/shared/create-issue.tsx` still has a **Project** type in its type-picker that calls `POST /issues/project` to create a Linear project directly (see `handleCreateProject` in `supabase/functions/issues/createIssue.ts`). That entry point is no longer wired up anywhere in the UI — the Client Dashboard used to expose it via the "Create Issue" button, but that button was replaced by the email-based flow above.

---

## 2. Issue State Machine

Issues move through these states in order:

```
Backlog → Planning → Business Review → Development → QA → UAT → Done
```

Defined in `STATUS_ORDER` (`components/client/issues.types.ts`) — used for sorting/ordering elsewhere in the app. The Description tab has no generic "advance to next state" control. State only changes at these specific points, available to every role:

- **Business Review → Development**: a **"Complete Review"** button. It stays available even with open questions — blocking it entirely was confusing, since adding a question would make the button vanish with no explanation — but the Clarifications tab itself shows a warning icon while any question is unanswered (`unansweredDecisionsCount`; requirement updates are excluded from that count, since they're statements, not questions).
- **UAT → Done / QA**: two buttons appear while the issue is in UAT — **"Approved"** (→ `Done`) and **"Fixes Required"** (→ back to `QA`).
- **Done → Development**: a **"Move back to Development"** button reopens a completed issue.

All of the above call `PATCH /issues` with `{ issueId, stateName }`.

---

## 3. Test Cases

**Where:** Tests tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `TestsTab`).

Tests are **reusable**: a single test definition (`portal.tests` — title + steps) can be attached to more than one ticket. Each attachment gets its own row in `portal.test_executions` (expected result, status, and the accumulated QA/UAT `results[]` for that ticket specifically) — picking "the same test" on two different tickets doesn't duplicate the steps, it creates two independent executions of one shared definition.

**Full flow (per execution):**

```
draft → Stakeholder approves → Developer records QA Evidence (QA stage)
      → Stakeholder records UAT Result (UAT stage) → Stakeholder marks Passed
```

### 3a. Attaching a test to this ticket (`canManageTests`)

Allowed for:
- **Admin** — always.
- **Developer** — only while the issue's current state is **Development** or **QA**.

1. Opens an issue → **Tests** tab → **+ Add test case**, which opens `TestPicker`.
2. Typing 10+ characters searches two lists in parallel:
   - **Existing tests** — a plain title search (`ILIKE`), scoped to the ticket's `project_slug`.
   - **Similar tests** — semantic search debounced 3s after typing stops, backed by pgvector (see "Vector search (pgvector)" under §8 below). Only matches scoring ≥ 0.85 are shown: the backend filters at that value (`SIMILARITY_THRESHOLD` in `tests/index.ts`), and the frontend at the same one (`SIMILARITY_THRESHOLD` in `test-picker.tsx`), so it holds whichever is deployed first. (Raised from 0.7 to 0.8, then to 0.85.)
3. **Picking an existing test** pre-fills "Expected" from the most recent execution of that same test on any other ticket (`GET /test-executions?test_id=`), and lets the steps be edited inline **only if the test has never passed on another ticket** (`last_passed_execution_id` is null — once a test has passed somewhere, its steps become read-only everywhere, protecting a certified "recipe"). Attaching calls `POST /test-executions` with `{ test_id, issue_id, expected, created_by }`, plus `PATCH /tests/update` first if the steps were actually edited.
4. **Creating a new test**: "Create new test" waits for the similar-tests check to finish (so the matches are seen first), then is always available, also next to similar tests ("Create new test "…" anyway"). A test is shared by every ticket that uses it, so reusing one and editing its steps changes it everywhere; a new one changes nothing else. A test already attached to this ticket stays inert in the list (one instance per ticket). Choosing it opens a title/steps/expected form. Submitting calls `POST /tests` with `{ project_slug, title, steps, created_by }` to create the reusable definition, then `POST /test-executions` to attach it — same as step 3.
5. Either way, the execution is created with status **`draft`**.

**Steps editor:** one input per step, drag-to-reorder (`@dnd-kit`). Pressing **Enter** in any step inserts a new empty step right after it and focuses it, so a list can be typed out without reaching for "+ Add step" each time.

**Editing an attached execution** (same role gate, only while status is `draft`): "Edit test case" opens the same title/steps/expected form pre-filled from the execution. Save runs `PATCH /tests/update` (title/steps) and `PATCH /test-executions/update` (expected) in parallel.

**Deleting** (**admin only**, any status): a trash icon next to each execution. Confirming calls `DELETE /test-executions?execution_id=` to detach the test from this ticket, then best-effort `DELETE /tests?test_id=` to remove the reusable test entirely — the backend silently refuses that second step if the test is still attached to any other ticket, so it's safe to always attempt.

### 3b. Approving a test (Customer / Stakeholder)

1. Customer/stakeholder opens the issue → **Tests** tab.
2. Sees executions with status `draft` and an **"Approve test case"** button.
3. Clicks it → `PATCH /test-executions/approve` with `{ execution_id, approved_by }`.
4. Status moves to **`approved`**.

### 3c. Recording QA Evidence (Developer, only while issue is in QA state)

1. Issue must be in **QA** state.
2. Developer opens the issue → **Tests** tab.
3. Executions with status `draft`, `approved`, or `passed` show a **"Record QA"** button (drafts are included so a developer can attach evidence before the stakeholder has approved the test).
4. Developer clicks it, types what actually happened, optionally attaches files/images, clicks **"Save QA"**.
5. Any files are uploaded first (`POST /issues/upload` — reuses the same asset storage as issue attachments, no local DB row of its own), then `PATCH /test-executions/result` is called with `{ execution_id, result, recorded_by, kind: "qa", attachments }`.
6. The entry is appended to `execution.results[]` and rendered under a **"QA Evidence"** label, with any attached images/files shown inline. Status is unchanged by this action.

> Developers cannot record UAT results, and customers/stakeholders cannot record QA evidence — each recording action is gated to both the right role **and** the right issue stage (`canRecordResult` in `TestsTab`).

### 3d. Recording UAT Result (Customer / Stakeholder, only while issue is in UAT state)

1. Issue must be in **UAT** state.
2. Customer/stakeholder opens the issue → **Tests** tab.
3. Approved executions show a **"Record UAT"** button. Once a UAT result has been recorded, it's replaced with "UAT result already recorded." (no need to re-record after sign-off).
4. Customer/stakeholder clicks it, types what actually happened, optionally attaches files/images, clicks **"Save UAT"**.
5. `PATCH /test-executions/result` is called with `{ execution_id, result, recorded_by, kind: "uat", attachments }`.
6. The entry is appended to `execution.results[]` and rendered under a **"UAT Result"** label (older entries recorded before `kind` existed fall back to a generic "Actual" label).

### 3e. Marking a test Passed (Customer, Stakeholder or Admin — final approval)

1. Issue must be in **UAT** state and the execution must already be `approved` or `passed`.
2. The execution must have **at least one recorded UAT Result** (`results` contains an entry with `kind: "uat"`) — a test can't be marked passed without first recording a UAT result.
3. The customer, a stakeholder or an admin clicks **"Mark as Passed"** → `PATCH /test-executions/result` with `{ execution_id, passed: true }`. Status moves to **`passed`**, and the underlying test's `last_passed_execution_id` is set — locking its steps everywhere (see 3a).
4. Can be reverted via **"Revert to Approved"** → `{ execution_id, passed: false }` (this button isn't gated by the UAT-record check).

**Execution status flow:**

```
draft → approved → passed
                 → failed  (status exists in the type but not yet wired to a UI action)
```

---

## 4. Clarifications (Questions & Requirement Updates)

**Where:** **Clarifications** tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `DecisionsTab` — the component/prop names and the underlying `portal.decisions` table keep the older "decision" name; only the tab label and its user-facing copy changed).

Data is fetched from Supabase's `decisions` table on modal open. Every row still has one of two `type`s (`20260921190000_add_type_to_decisions.sql`):

- **`question`** — the original ask/answer flow (4a/4b below).
- **`requirement_update`** — a plain statement, added via the **"Update Requirement"** button. It never gets an answer: no "Submit your decision" form renders for it, it's excluded from `unansweredDecisionsCount` (so it never trips the tab's warning icon or blocks "Complete Review"), and it can't be deleted (the delete button in 4a only ever renders for `question` rows). Available to **every role**, not gated behind `canAsk`/`canAnswer` — anyone can leave a "here's what actually changed" note without it turning into a question someone has to formally answer.

### 4a. Developer asks a question

1. Developer/admin opens an issue → **Clarifications** tab → **"Ask a question"**.
2. Types the question, submits with the button, `Enter` or `Cmd/Ctrl + Enter` (not when blank); `Shift + Enter` is a new line.
3. `POST /issues` is called with `{ issueId, question, ownerEmail, type: "question" }` (`handleAddComment`, `supabase/functions/issues/updateIsste.ts`).
4. The new question appears in the list with no answer yet. Notifies the project as `decision_requested`.

**Editing and deleting a clarification** (`handleEditClarification`, `handleDeleteDecision` in `supabase/functions/issues/updateIsste.ts` enforce the same rules server-side): a pencil and a trash icon next to it.
- **Its creator** (`decisions.owner_email`, compared ignoring case) edits and deletes their own: a question while it has no answer yet, a requirement update (no answer flow) any time.
- **Admins and developers** also delete any question with no answer yet (not someone else's requirement update).
- **An answered question** is part of the record: nobody edits or deletes it (`409`).
- Edit: `PATCH /issues/clarification` with `{ decisionId, question, requesterEmail }` rewrites its text and flags the ticket updated (`markIssueUpdated(…, "decisions")`: the card's badge and the Clarifications tab's dot). Delete: `DELETE /issues/decision` with `{ decisionId, requesterEmail }`. Neither touches Linear / Jira: a clarification only goes there as a comment once a question is answered.

### 4b. Customer answers

1. Customer/stakeholder/admin opens the same issue → **Clarifications** tab.
2. Sees unanswered questions each with a **"Submit your decision"** button.
3. Clicks it, types their decision, submits with the button or `Cmd/Ctrl + Enter`.
4. `PATCH /issues/decision` is called with `{ decisionId, decision, decisionEmail }`.
5. The decision body, email, and timestamp appear under the question. Notifies the project as `decision_answered`.

### 4c. Posting a requirement update (any role)

1. Anyone opens an issue → **Clarifications** tab → **"Update Requirement"**.
2. Types a plain-text description of what changed, submits with the button or `Cmd/Ctrl + Enter`.
3. `POST /issues` is called the same way as 4a, but with `type: "requirement_update"`.
4. It appears in the list immediately, labeled "Requirement update" instead of "Question" — no answer form, no delete button, and it doesn't count toward the unanswered badge. Notifies the project as `requirement_update_added` (`FileEdit` icon, "posted a requirement update" — see `NotificationBell.tsx`).

**Unread badge:** When an issue has unanswered *questions* (requirement updates excluded) the count shows as a badge on the issue card. Opening the modal automatically calls `POST /decisions/read`, which clears the badge locally via `locallyRead` state in `PriorityTasks`.

---

## 5. CometChat (Issue Chat)

**Where:** Chat tab inside the Issue Detail Modal (`components/chat/CometChat/IssueCometChat.tsx`, rendered as `<IssueCometChat issueId issueTitle slug />`).

Each issue has its own CometChat **group** keyed to a deterministic GUID (`issue_{issueId}`) — but unlike the standalone Chat page's groups, it's created **lazily**: opening the tab only looks up whether a group already exists (from a prior message), it never creates one or adds members just for viewing.

**On open:** if a group exists, it's loaded, joined, and its recent history fetched. If not, the tab shows an empty "Start the conversation" state with no group and no members yet.

**Sending the first message:** the group is created at that point — members are resolved from the *sender's* role (customer/stakeholder pull in their assignments the same way support-chat groups do; a developer/admin sending first resolves the issue's customer from the `slug` prop instead), the group name is de-duplicated against existing group names, and ownership is transferred to a fixed staff account so the opener can leave it later. A "Creating chat and adding users…" loader shows while this happens. Every message after that behaves like a normal group chat (real-time listener, join-on-view, 50-message history).

**Layout:** Messages are shown with user initials avatars, sender name, and timestamp. The list auto-scrolls to the latest message on load and on new messages.

> Full detail on the lazy-creation logic, member resolution, and ownership handoff lives in `app/docs/CHAT_FLOWS.md` → "Issue Chat" — this section stays a summary since the mechanics are shared with the standalone Chat page's group creation.

---

## 6. Design Tab — Design Resources, Services & Diagrams

**Where:** Design tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `DesignTab`).

> The **Design** tab is hidden for Bug issues (`isBugIssue`, computed from `issue.labels.nodes` containing a label named "bug") — design resources/diagrams aren't relevant to a bug ticket, so the tab bar only shows Description / Chat / Tests / Clarifications / Demo for those. **Demo** (section 7) shows for both bugs and features — a bug fix can have a walkthrough video too.

The tab has two independent sections, stacked top to bottom: **Design Resources** (external Figma/v0 links, per issue) and **Diagrams** — Mermaid or Markdown files, versioned per service (see 6b onward). Neither depends on the other.

### 6a. Design Resources (Figma / v0 links)

A lightweight way to attach external design links to an issue — no file upload, no versioning, just a URL + optional title per link (`portal.design_resources`, scoped by `issue_id`).

1. Opening the tab loads `GET /design-resources?issue_id={issue.id}` — every link attached to this issue.
2. **"Add Link"** reveals a URL field and an optional title field.
3. The URL is validated client-side (`validateDesignResourceUrl`): a **Figma** link (`figma.com/file|design|proto|board/...`) is a `figma` resource; any other `http(s)://` URL with a real host name is a `v0` resource: a v0 link (`v0.app/...`, the old `v0.dev/...`, an app published from v0 at `v0-{name}.vercel.app`) or any other web page. Anything else (no host, `javascript:`…) is rejected with "URL must be a web page link (https://...)." If no title is given, one is auto-generated: the file/board name parsed out of the Figma URL, a "v0 App: …" label from a published app's host name, the host name for any other web page, or a "v0 Chat: …" / "v0 Template: …" / "v0 Design: …" label derived from the v0 URL's path.
4. **"Add Resource"** calls `POST /design-resources` with `{ issue_id, project_slug, resource_type, url, title, email }` (`resource_type` is `"figma"` or `"v0"`, from step 3).
5. Figma links render as an inline embedded preview (`figma.com/embed?...` in an iframe); `v0` resources render as a link card: "Open in v0" for v0 links, "Website" with "Open site" for any other page. Either can be removed via a delete button, which calls `DELETE /design-resources` with `{ id }`.

### 6b. Picking or creating a service (Diagrams)

A **Service** is a Supabase-only concept — it has no link to Linear at all (an earlier version tied it to a Linear label; that was dropped). `portal.services` rows are scoped by `project_slug`, the same customer/workspace slug used everywhere else in the portal (`document.project_slug`, the `/{slug}/dashboard/...` URL param). The Design tab reads it from `CustomerSlugContext` (`useCustomerSlug()`) rather than from the issue, which is what makes it work identically regardless of the viewer's role — customer, stakeholder, developer, or an admin previewing a customer.

Diagrams are **Mermaid** (`.mmd`/`.mermaid`) or **Markdown** (`.md`/`.markdown`) files, versioned per service, each one uploaded from a specific issue. There's no format column: the stored file's extension (`storage_path`, e.g. `diagrams/<service>/v2.md`) records which one it is (`supabase/functions/diagrams/diagramFormat.ts`); anything that isn't `.md`/`.markdown` is treated as Mermaid.

1. Opening the Design tab loads `GET /diagrams?type=services&project_slug={slug}` into the **Service** dropdown — every service belonging to the current customer.
2. Selecting **"+ Create new service"** swaps the second control to a plain text input for the new service's name. No Linear lookup involved.
3. Selecting an existing service instead turns the second control into a **version picker**, populated from `GET /diagrams?service_id={id}` (newest first, latest marked "(latest)").

**Defaulting to the last service used on this issue:** on open, the tab also calls `GET /diagrams?issue_id={issue.id}` (any service) and, if the dropdown hasn't been touched yet (`selectedServiceId` still empty), auto-selects the `service_id` of the most recent row. This only fires once per mount — picking a different service or "create new" afterward is never overridden, since `selectedServiceId` is no longer empty at that point.

For this to point at the actual most-recent upload, `GET /diagrams?issue_id=` sorts by `created_at` rather than `version` — an issue can upload to more than one service over time, and `version` is only meaningful within a single service, so `created_at` is the only field that reliably answers "what did this issue touch last." `GET /diagrams?service_id=` still sorts by `version` (that ordering is what feeds the version picker in 6b.3 above).

### 6c. Uploading a new version

1. **"Upload new version"** opens the file picker (`accept=".mmd,.mermaid,.md,.markdown,text/plain,text/markdown"`).
2. On file select, `POST /diagrams` is called as `multipart/form-data` with `file`, `project_slug`, `issue_id`, `email`, and either `service_id` (existing service) or `service_name` (new service).
3. Backend (`supabase/functions/diagrams/createDiagram.ts`):
   - If `service_id` was sent, fetches that row and validates it belongs to `project_slug` (`getService.ts`) — this stops one customer from uploading against another customer's service by guessing an id.
   - If `service_name` was sent instead, creates a brand-new `services` row directly (`createService.ts`) — no existence check needed, since the frontend only sends `service_name` when the user explicitly picked "create new" and typed a name, and `(project_slug, name)` is `UNIQUE` at the DB level as a backstop.
   - Computes the next `version` for that service (`max(version) + 1`).
   - Uploads the file to the **`diagrams_bucket`** Storage bucket (private, no public/RLS policies — only ever touched by this edge function via the service-role key, same access pattern as `downloadDocument.ts`'s signed URLs for `documents_bucket`).
   - Inserts a `diagrams` row with `service_id`, `issue_id`, `version`, `storage_path` (`v{n}.mmd` or `v{n}.md`, by the uploaded file's extension), and a cached `mermaid_source` text column holding the file's text, Mermaid or Markdown (so rendering never has to read back from Storage).
4. On success, the frontend selects the new service/version and invalidates the `diagram-services` and `diagram-versions` queries so both controls refresh.

This is how a diagram ends up linked to **both** the issue (`issue_id`) and the service (`service_id`) from a single upload, as opposed to being two separate steps. A service only ever comes into existence together with its first diagram — there's no way to create an empty service.

### 6d. Replacing the selected version's file

**"Update v{n}"** — shown once a version is selected — opens the same file picker, but instead of creating version N+1, it replaces the **currently-selected** version's content in place. Calls `PUT /diagrams` as `multipart/form-data` with `file`, `diagram_id`, `email`; the backend re-uploads the version's file and refreshes `mermaid_source`. The replacement can be the other format (`.mmd` ↔ `.md`): the file's extension changes in `storage_path` and the old file is removed. Use this to fix a version that was uploaded wrong, rather than creating a new version for a correction.

### Rendering

A Markdown version (`storage_path` ending in `.md`) renders as formatted Markdown (`react-markdown`); any ` ```mermaid ` code block inside it is drawn as a diagram, like on GitHub. A Mermaid version's `mermaid_source` is rendered client-side with `mermaid.render()` (the `mermaid` npm package) into inline SVG. This was chosen over converting Mermaid syntax into ReactFlow nodes/edges — Mermaid already does its own parsing and layout, so there was no need to reimplement that on top of ReactFlow just to reuse the same diagram widget as the rest of the app.

### API — `supabase/functions/design-resources`

| Action | Method | Body / Query |
|---|---|---|
| List an issue's design links | GET | `?issue_id=` |
| Add a design link | POST | `{ issue_id, project_slug, resource_type, url, title, email }` |
| Remove a design link | DELETE | `{ id }` |

### API — `supabase/functions/diagrams`

**`GET /diagrams`**

| Query param | Returns |
|---|---|
| `type=services&project_slug=` | All services for that customer (every row is guaranteed to have ≥1 diagram) |
| `service_id` | Version history for that service, ordered by `version` desc (newest first) |
| `issue_id` | All diagrams uploaded from that issue, across any service, ordered by `created_at` desc (most recently uploaded first — used to default the Service dropdown) |

**`POST /diagrams`** (`multipart/form-data`) — new version

| Field | Required | Notes |
|---|---|---|
| `file` | ✅ Yes | The `.mmd` or `.md` file |
| `project_slug` | ✅ Yes | Customer/workspace slug the service belongs to |
| `service_id` | One of these two | Upload a new version to an existing service |
| `service_name` | One of these two | Create a brand-new service, named by the user |
| `issue_id` | ✅ Yes | Issue the upload was triggered from |
| `email` | ✅ Yes | Uploader — resolved to `users.id` server-side for `uploaded_by` |

**`PUT /diagrams`** (`multipart/form-data`) — replace an existing version's file

| Field | Required | Notes |
|---|---|---|
| `file` | ✅ Yes | The replacement `.mmd` or `.md` file |
| `diagram_id` | ✅ Yes | Which version's content to overwrite |
| `email` | ✅ Yes | Editor — resolved server-side |

### Known gaps

- **No GitHub sync** — pushing the latest diagram version to the project's GitHub repo (from the original feature notes) hasn't been built.

---

## 7. Demo Tab — Video & Image Walkthroughs

**Where:** Demo tab inside the Issue Detail Modal (`issue-detail-modal.tsx` → `DemoTab`). Shown for both features and bugs — unlike Design (section 6), it isn't gated by `isBugIssue`.

A demo is a **versioned** record per issue (`portal.demo_videos`, `UNIQUE(issue_id, version)`) — v1, v2, v3, … A version's content is either an **uploaded media file** (video or image) or an **embed link** (e.g. Loom), tracked via `source_type: "upload" | "embed"`. Uploaded images vs. videos aren't a separate DB field — the preview picks `<img>` vs `<video>` client-side by checking `file_name`'s extension (`isImageFile`). Every version also has its own **feedback thread** (`portal.demo_video_comments`) that customers, stakeholders, and developers/admins all read and post to.

**Preview Links banner:** above all of that, `PreviewLinksBanner` (`components/client/preview-links-banner.tsx`) shows the customer's Preview Links ("Test Environments" — e.g. a link to their staging URL) as `{text}: {url}`, clickable. Fetched by `slug` (`GET /users?type=customer-preview-links&slug={clientName}`), visible to every role. Settable from Admin → Users → a customer's **Profile** → Preview Links, or inline from the banner itself for admin/developer viewers (a small "Edit"/"Add" button next to the list — see `app/docs/ADMIN_FLOWS.md`). Renders nothing at all for a customer/stakeholder viewer when the customer has none set.

### 7a. Adding a brand-new version

**"Create Version"** reveals three entry points, in this order — **Upload Media**, **Add Link**, **Select Existing** (7c below) — the first two create version **N+1** (`getNextVersion` = current max + 1 for that issue):

- **"Upload Media"** — opens a file picker (`accept="video/*,image/*"`), then `POST /demo-videos` as `multipart/form-data` with `file`, `issue_id`, `email`. Backend validates the file (whitelisted video/image MIME types, non-empty, ≤500 MB — `validateMediaFile`), stores it at `{issueId}/v{n}/{uuid}{ext}` in the private `demo-videos` Storage bucket, and inserts the row.
- **"Add Link"** — reveals a URL input; submitting calls `POST /demo-videos` as JSON with `issue_id`, `email`, `embed_url`. Backend validates the URL is `https` and stores it directly (no file involved).

Both ask for a **Title** and an optional **Description**: rich text (bold, italics, underline, lists, links; no images) written in the same `RichTextEditor` as feature descriptions and saved as markdown, up to 4,000 characters (`description` in the form / JSON; stored in `demo_videos.description`, migration `20261119120000_demo_videos_description.sql`). The description shows with its formatting (`DemoDescription`, `components/client/demo-description.tsx`, react-markdown) under the title below the video, and on the demo's card on the Demos page (first two lines). Descriptions saved as plain text before show the same. Like the title, it's set when the demo is created; attaching an existing demo ("Select Existing", 7c) copies it along with the title.

Either call fails cleanly with "Someone else just added a new version — please try again" if two uploads race for the same version number (`UNIQUE(issue_id, version)` catches the collision, `code 23505`).

### 7b. Replacing the currently-selected version's content

**"Update Version"** — only shown once a version exists — reveals the same two entry points, but they keep the **same version number**, just swapping what that version points to. Both target `currentDemo` (whichever version is selected in the dropdown):

- **"Upload Media"** — `PUT /demo-videos` (`multipart/form-data`) with `demo_id`, `email`, `file`. Uploads the new file to a fresh storage path first, updates the row, then deletes the old storage object (only if the version being replaced was itself an upload).
- **"Add Link"** — `PUT /demo-videos` (JSON) with `demo_id`, `email`, `embed_url`. Updates the row to `source_type: "embed"` and clears `file_name`/`storage_path`; if the version being replaced was an upload, the old storage object is deleted afterward.

### 7c. Attaching an existing demo (no re-upload)

Both **"Create Version"** and **"Update Version"** also offer a third entry point, **"Select Existing"** (`components/developer/demo-picker.tsx` → `DemoPicker`) — a type-to-search combobox listing every demo already uploaded anywhere in the same project (fetched via `fetchProjectDemos`, see `lib/demo-video-utils.ts`), deduplicated by actual content (`groupDemosByContent`) so a video attached to five tickets shows up once, labeled with every ticket it's already on (ticket code included, e.g. "SPA-123 — Fix login redirect") — search matches on either the title or the code.

Picking one calls `POST /demo-videos` (Create) or `PUT /demo-videos` (Update) with `source_demo_id` instead of `file`/`embed_url`, attaching it to **this** ticket only. The backend (`createDemoVideoFromExisting` / `updateDemoVideoWithExisting`) copies the source row's `source_type`/`file_name`/`storage_path`/`embed_url`/`embed_provider` onto the new/updated row — **no re-upload**, just another row pointing at the same storage object or embed link. Linking one uploaded video to *several* features/bugs at once is a separate, deliberately page-level flow — see the **Demos** sidebar page (`app/[slug]/(portal)/demos/page.tsx`, `app/docs/DEMOS_FLOWS.md`), which uploads/selects a video once and lets you check off every ticket it should apply to; the per-ticket picker here stays scoped to the ticket it was opened from.

> **Shared storage safety:** since several `demo_videos` rows can now point at the same `storage_path`, replacing or re-uploading a version no longer blindly deletes the old file — `isStoragePathInUseElsewhere` checks whether any other row still references it first (`removeOldStorageObjectIfUnused`). Without this, replacing one ticket's version could silently break playback on every other ticket sharing that same video.

### 7c-bis. Unlinking a demo from a ticket (the demo stays)

**"Unlink"** (developers and admins, next to Update Version) removes the selected version from **this ticket** without deleting the demo: `DELETE /demo-videos?id=<demo version id>&email=<user>` (`unlinkDemoVideo.ts`). Only that ticket's `demo_videos` row goes, with its feedback thread (`ON DELETE CASCADE`); the file or link, and every other ticket's version of it, are untouched.

It's only allowed while **another ticket still uses the same demo** (same `storage_path` for uploads, same `embed_url` for links). On the only ticket that has it, unlinking would be deleting it, so the server answers `409` — "This is the only ticket using this demo… Attach it to another ticket first." — and nothing changes. The tab asks to confirm first, shows "Unlinking demo…" while it runs, then selects the ticket's latest remaining version.

### 7d. Playback & embeds

- **Uploads:** `GET /demo-videos?issue_id=` signs a fresh 1-hour URL (`createSignedUrl`) for every upload-type row on every fetch — the bucket is private, so nothing is ever served from a permanent public URL.
- **Embeds:** rendered in an `<iframe>`. Loom links get rewritten from `loom.com/share/{id}` to the embeddable `loom.com/embed/{id}` form (`getEmbedIframeSrc`); other providers are embedded as-is via their share URL. `embed_provider` is derived from the URL's hostname (`detectEmbedProvider`) and shown as e.g. "loom link" in the version's metadata footer.

### 7e. Feedback per version

Switching the **Version** dropdown switches the feedback thread shown below the player — comments are scoped to `demo_video_id`, not to the issue as a whole, so feedback on v1 doesn't show up while viewing v2.

1. Anyone (customer/stakeholder/developer/admin) opens the Demo tab, picks a version, types in the feedback box, clicks **"Post feedback"**.
2. `POST /demo-videos?type=comments` with `{ demo_video_id, email, body, slug, issue_code, issue_type }`.
3. Comment appears with the author's name, role badge, and timestamp — same list for every role.
4. The relevant people get a bell notification (see 7f).

### 7f. Feedback notifications

Posting feedback on a demo version sends an in-app notification (the header bell). Who gets it depends on who commented. The version's uploader (`demo_videos.uploaded_by`, normally the developer who uploaded it) is always notified unless they wrote the comment, plus the other side of the project:

| Commenter | Notified |
|---|---|
| Admin | Uploader + the initiative's customer + its assigned stakeholders |
| Customer / Stakeholder | Uploader + every admin |
| Developer (not the uploader) | Uploader + every admin + the initiative's customer + its assigned stakeholders |
| Developer (the uploader) | Every admin + the initiative's customer + its assigned stakeholders |

- The commenter is never notified of their own comment.
- Other developers assigned to the initiative are **not** notified (unlike `demo_uploaded`, which goes to the whole project).
- "Stakeholders" means users with role `stakeholder` in `portal.assignments` for the initiative's customer.
- The notification reads *"&lt;email&gt; left feedback on a demo on SPA-123"* (action `demo_comment_added`, object type `demo_comment`, `MessageSquare` icon). The comment text (up to 200 characters) is stored as the event's `preview`.
- Clicking it opens the ticket on the **Demo** tab (`?issueId=…&tab=demo`).
- Repeat comments on the same ticket collapse into one unread notification per recipient, updated to the latest comment.
- It's sent in the background (`EdgeRuntime.waitUntil`), so it never delays or fails the comment itself. If the request has no `slug` (it's needed to build the link), the comment is saved but no notification is sent.

**Code:** `createComment.ts` decides the recipients by the commenter's role; `notifyUsers` in `supabase/functions/utils/notify.ts` resolves admins (`includeAdmins`) and the customer + stakeholders (`includeClientOf: slug`), drops the commenter, and writes the `portal.events` / `portal.notifications` rows.

### 7g. Freeing storage (admins)

Two admin-only routes find and remove the **uploaded demo files of an initiative's finished tickets**, to free space in the `demo-videos` bucket. Use the first to review, then the second to delete. Code: `supabase/functions/demo-videos/cleanupDemos.ts` (the rules: `cleanupRules.ts`).

| Method | Purpose |
|---|---|
| `GET /demo-videos?type=cleanup&slug=<initiative>&email=<admin email>[&mode=…]` | Lists what would be removed. Deletes nothing. |
| `DELETE /demo-videos?type=cleanup&slug=<initiative>&email=<admin email>[&mode=…]` | Removes it. |

`slug` is the initiative's route slug (its `clientName`, e.g. `spark-portal`); `customer_id=<id>` works instead. `email` must belong to an admin, otherwise `403`. An unknown initiative returns `404`; an unknown `mode`, `400`.

**Modes:**

| `mode` | Done tickets | Deleted tickets |
|---|---|---|
| `keep-latest` (default) | Keep their **latest** demo version; older versions go | Every version goes |
| `all` | Every version goes | Every version goes |

The latest version is the highest `version` of the ticket, uploads and links alike: if it's a link, every older upload goes.

**Which files qualify:**

1. Every ticket in the initiative's Linear projects (`customers.linear_projects`) is fetched from Linear, including archived and trashed ones (`includeArchived: true`).
2. A ticket is finished when its state is **Done** or it's **deleted** (in Linear's trash). Approved and Canceled tickets don't count. Open tickets are never touched.
3. Only `source_type = 'upload'` demos are removed — embed links (Loom, etc.) take no storage.
4. A file can be shared by several demo rows (one upload attached to several tickets, see "Attaching an existing demo"). It's only removed when **every** row using it, in this initiative or any other, may go under the mode (e.g. with `keep-latest`, not when it's some Done ticket's latest version). Files that stay are counted in `skippedInUse`.

**`GET` response:**

```json
{
  "initiative": "Spark-Portal",
  "mode": "keep-latest",
  "files": [
    {
      "storagePath": "<issueId>/v1/<uuid>.mp4",
      "sizeBytes": 48211022,
      "demoIds": ["…"],
      "title": "Login flow walkthrough",
      "tickets": [{ "issueId": "…", "identifier": "SPA-123", "title": "…", "version": 1, "reason": "older-version" }]
    }
  ],
  "skippedInUse": 2,
  "totalFiles": 1,
  "totalBytes": 48211022,
  "demoRows": 1
}
```

**`DELETE`** recomputes the same list (it never takes one from the caller), removes those files from the bucket in batches of 100, then deletes their `demo_videos` rows. Each row's feedback (`demo_video_comments`) goes with it (`ON DELETE CASCADE`). `reason` is `older-version` (Done ticket, not its latest, `keep-latest`), `done` (Done ticket, `all`) or `deleted`. Response: `{ initiative, mode, deletedFiles, freedBytes, deletedDemoRows }`. If storage removal fails partway, it stops and reports how many files were already removed; rows are only deleted after every file is gone.

**Good to know:**

- Deletion can't be undone: the demos disappear from those tickets' Demo tab, along with their feedback.
- Folders in Storage are just name prefixes, so `{issueId}/v{n}/` disappears once its last file is removed — nothing is left behind.
- Tickets Linear has permanently purged (30+ days in the trash) no longer come back from Linear, so their demos can't be tied to an initiative and aren't included.
- Old notifications about removed demos stay in the bell; clicking them opens the ticket without the demo.

### API — `supabase/functions/demo-videos`

| Method | Purpose | Body |
|---|---|---|
| `GET /demo-videos?issue_id=` | List every version for an issue, newest first, with signed `file_url` for uploads | — |
| `GET /demo-videos?type=comments&demo_video_id=` | List a version's feedback thread, oldest first | — |
| `POST /demo-videos` (multipart) | Add a new version from a file | `file`, `issue_id`, `email` |
| `POST /demo-videos` (JSON) | Add a new version from an embed link | `issue_id`, `email`, `embed_url` |
| `POST /demo-videos` (JSON) | Add a new version pointing at an already-uploaded demo — no re-upload | `issue_id`, `email`, `source_demo_id` |
| `POST /demo-videos?type=comments` | Post feedback on a version; sends feedback notifications (see 7f) | `demo_video_id`, `email`, `body`, `slug`, `issue_code`, `issue_type` |
| `PATCH /demo-videos?type=comments` | Edit your own feedback (`403` if you didn't write it). Notifies the same people as posting, as `demo_comment_edited`; replaces a recipient's still-unread feedback notification instead of adding another | `id`, `email`, `body`, `slug`, `issue_code`, `issue_type` |
| `PUT /demo-videos` (multipart) | Replace the selected version's content with a file | `demo_id`, `email`, `file` |
| `PUT /demo-videos` (JSON) | Replace the selected version's content with an embed link | `demo_id`, `email`, `embed_url` |
| `PUT /demo-videos` (JSON) | Replace the selected version's content with an already-uploaded demo — no re-upload | `demo_id`, `email`, `source_demo_id` |
| `GET /demo-videos?issue_ids=` | List every version across a *set* of issues (comma-separated ids), newest first — powers the Demos sidebar page and `DemoPicker`, not the per-ticket tab | — |
| `GET /demo-videos?type=cleanup&slug=&email=&mode=` | Admins: list an initiative's demo files that can be removed to free storage; `mode` = `keep-latest` (default) or `all` (see 7g) | — |
| `DELETE /demo-videos?type=cleanup&slug=&email=&mode=` | Admins: remove those files and their demo rows (see 7g) | — |

---

## 8. Similar Issues — Duplicate Detection

Shown as a non-blocking "Similar existing tickets" hint under the title field while filling out **Request a Feature** (`components/build/feature-request-panel.tsx`) or **Report a Bug** (`components/bugs/bug-report-panel.tsx`) — both render `TitleContinueRow` (`components/shared/issue-form-fields.tsx`), which renders `SimilarIssuesHint` (`components/shared/similar-issues-hint.tsx`) below the Title input whenever a `slug` is available.

### Frontend behavior

1. Nothing happens until the typed title reaches `MIN_QUERY_LENGTH` (7 characters) — too little text isn't meaningful to embed.
2. After a **1 second debounce** (`DEBOUNCE_MS`) with no further typing (title or description; a small loader in the title's input shows from typing until it's done), `GET /issues/similar?slug={slug}&q={title}` fires.
3. Results are filtered server-side (see "Similarity thresholds" below) — the frontend just renders whatever comes back, it no longer applies its own cutoff.
4. Up to 3 matches render as one-line rows (fetching each match's full issue via `GET /issues/by-id` for its code and status). Clicking one opens the ticket's regular detail modal. With none: "No similar tickets found". If the search fails, answers something unexpected or takes over 10 seconds (`SEARCH_TIMEOUT_MS`): "Couldn't check for similar tickets. You can still submit." with **Try again**.
5. Bugs and features are searched together, whichever panel the hint is on (SPA-644), and so is the check on submit (`similar-tickets-warning.tsx`, see `BUILD_AND_BUGS_FLOWS.md`): clients often report a missing feature as a bug, or ask for a feature that should already have worked. Each row shows the match's kind (Bug / Feature) when it has one.

### Backend — `supabase/functions/issues/similar` (routed inside `issues/index.ts`)

`handleGetSimilarIssues` (`supabase/functions/issues/updateIsste.ts`) resolves `slug` (clientName) to the customer's real `linear_slug` via `resolveLinearSlug("portal", slug)` (`supabase/functions/utils/slug.ts` — see "`clientName` vs `linear_slug`" in `PORTAL_DOCS.md` §1), then calls `queryTopIssueMatches(linearSlug, q, 6)` (`supabase/functions/lib/vector.ts`) with no `kind`, so it searches bugs, features and unlabeled tickets alike, and keeps the 3 best that still exist: the stored copies learn of a deletion late, so the matches are checked against Linear or Jira first (`withoutDeletedTickets`, `supabase/functions/lib/similarTickets.ts`). Trashed ones also lose their stored copy; ones the ticket system doesn't return are only hidden. If that check fails or takes over 3 seconds, the matches are shown unchecked. A failed search answers `502`, not an empty list.

### Vector search (pgvector)

Every vector-backed feature — issue similarity, test similarity, document search and the global query (`docs/ASK_FLOWS.md`) — goes through `supabase/functions/lib/vector.ts` (`upsertIssueVector`, `queryTopIssueMatches`, `deleteIssueVectors`, `upsertTestVector`, `embedTest`, `queryTopTestMatches`, `upsertDocumentVector`, `embedDocument`, `queryTopDocumentMatches`, `deleteDocumentVectors`, `searchProject`). It's backed by Supabase Postgres's own `vector` extension (added in `20260923100000_add_pgvector_support.sql`). Upstash Vector used to be a per-customer alternative (`customers.systems.vector`); it was removed in `20261105120000_pgvector_only.sql`.

Embeddings are computed *inside the edge function* via Supabase's built-in `Supabase.ai.Session('gte-small')` model (384 dimensions, no external API/key).

**Chunks, one table** (`20261110120000_embeddings_table.sql`). gte-small reads only ~512 tokens, so one vector per object left everything past the start of long content unsearchable. Every object is now split into chunks (`supabase/functions/lib/chunking.ts`) and each chunk is embedded on its own into **`portal.embeddings`** (`project_slug`, one of `document_id` / `test_id` / `issue_id`, `chunk_index`, `content`, `embedding vector(384)`; deleting the object deletes its chunks):

- **Splitting:** by markdown headings first (each heading stays with its text), short sections packed together up to ~300 words (`CHUNK_WORDS`), longer ones split by paragraph, and a paragraph longer than that cut into windows overlapping by 50 words. Every chunk starts with the object's title. At most 40 chunks per object.
- **Documents:** file name (as title) + category + content. **Test cases:** title + steps. **Issues:** issues have no table of their own here (they live in Linear); `portal.issue_vectors` holds one row per issue (title, `kind`, and the identifier / status / due date / creation date the global query cites), and its chunks point at that row. An issue's chunk 0 is its title alone, the rest are title + description.
- **Only changed chunks are re-embedded:** a chunk whose text is already stored keeps its vector, and chunks past the new end are removed.
- **CPU budget:** a function call has ~2 s of CPU, about 1,000 words through gte-small, so one call embeds up to 800 words (`EMBED_WORDS_PER_CALL`). A long document or test is finished by later calls of the backfill; `documents.embeddings_complete` / `tests.embeddings_complete` say whether all its chunks are in.

**Search:** one RPC, **`portal.match_embeddings`**, for every feature. It filters by source type (and optionally by issue titles only, or by issue `kind`, which leaves out the other kind but keeps unlabeled issues; nothing passes a `kind` today), scores each chunk with pgvector's `<=>` cosine distance (similarity = `1 - distance`), and returns **each object's best chunk**, best first, so one long document can't fill every result.

- It's declared `SET search_path = portal, public, pg_catalog` — the `vector` extension (and `<=>`) installs into `public`, so omitting it causes `operator does not exist: public.vector <=> public.vector` even though the column type itself resolves fine.
- The namespace passed into `lib/vector.ts` is the customer's `linear_slug`; the RPC matches `project_slug` with `ilike` (stored casing is inconsistent). The client is always chosen here, in SQL.
- Writes are best-effort: a failed embedding is logged and returns `false`, it never fails the save it's attached to.
- The older per-object columns and RPCs (`documents.embedding`, `tests.embedding`, the `issue_vectors` vectors, `match_documents` / `match_issues` / `match_tests`) are still in the database but no longer read; they're dropped once production has been re-embedded.

### Similarity thresholds

```ts
// supabase/functions/issues/updateIsste.ts and supabase/functions/tests/index.ts
const SIMILARITY_THRESHOLD = 0.8;
```

`gte-small` compresses cosine similarity into a narrow band for short/similar technical text — real logged scores for near-duplicate tickets clustered around 0.79-0.82. 0.8 is a first pass informed by that, not calibrated against a large set of real duplicates — revisit if it's too loose or starts hiding real duplicates. The frontend still has a 0.7 filter in `similar-issues-hint.tsx` and `test-picker.tsx` (left over from Upstash); it's a no-op since the backend never returns anything below 0.8. Document search uses the same 0.8 cutoff (`MIN_DOCUMENT_SIMILARITY` in `storage/fetch-storage-data.ts`).

### Short vs. long queries on issues

Short, generic queries (e.g. "roadmap") almost never matched long title+description text, even when a ticket's *description* discussed that topic — a short query's embedding sits far closer to another short title than to a long text's averaged-out embedding. That's why an issue's chunk 0 is its title alone.

`queryTopIssueMatches` picks what to search based on the query's length: **under 15 characters** ("roadmap") matches issue titles only (chunk 0); **15 characters or more** matches every chunk, since a longer query is assumed to carry descriptive detail worth matching against.

### Keeping the index in sync

Embeddings are written from three places:

- **On create** — `handleCreateIssue` (`supabase/functions/issues/createIssue.ts`) calls `upsertIssueVector` right after a successful `issueCreate`, so a brand-new ticket is searchable immediately.
- **On edit** — `handleUpdateIssue` (`supabase/functions/issues/updateIsste.ts`) re-upserts on save, so a title/description change is reflected without waiting for the daily sync below.
- **`linear-vector-sync` (daily cron, 3am UTC)** — catches edits made *directly in Linear* (bypassing this app entirely), which the two paths above can never see. Per customer, it tracks a `last_synced_at` checkpoint in `portal.vector_sync_state` and:
  1. Fetches issues **updated** since that checkpoint, oldest-first, and upserts as many as fit in a budget of **800 words embedded per run** (`MAX_WORDS_PER_RUN`; only new or changed chunks count, at least one issue per run). Embedding runs `gte-small` inside the edge function, so a run with a large backlog processes only the oldest issues that fit instead of risking a `WORKER_RESOURCE_LIMIT` failure that would silently process nothing. It also stores each issue's identifier, status, due date and creation date for the global query.
  2. Fetches issues **trashed** (deleted) since that checkpoint — Linear soft-deletes, so a deleted ticket is still queryable via `includeArchived: true`; `trashed` is requested as an output field and filtered in JS (it isn't a filterable `IssueFilter` input). Without this step, a deleted ticket could keep surfacing as a "similar" match forever.
  3. Advances the checkpoint — to `syncStartedAt` when everything pending was processed, or, if the word budget left some behind, only up to the **last processed issue's own `updatedAt`**, so the next run picks up where this one stopped. It's only advanced if every write succeeded, so a failure is retried instead of aging out of the `since` window.

  Worst-case staleness for a deletion is ~1 day (the cron interval) — accepted as a low-stakes tradeoff rather than adding a Linear webhook. The similar-tickets hint checks its matches itself, so it doesn't show them meanwhile (see above); the global query can.

### Backfilling embeddings

Anything created before chunked embeddings existed (`20261110120000_embeddings_table.sql`) has no rows in `portal.embeddings` until it's backfilled — after that migration, every existing document and test starts with `embeddings_complete = false`. Long documents or tests are also finished here when one call couldn't embed all their chunks. Each backfill endpoint handles one batch per call (embedding is CPU-heavy, 800 words per call) and only picks up what's still missing, so it's safe to call repeatedly:

| What | Endpoint | Picks up | Done when |
|---|---|---|---|
| Issues | `POST /linear-vector-sync?slug={clientName}&full=true` | Issues with no chunks, or chunks older than their last Linear edit | `remaining` is 0 |
| Test cases | `POST /tests/backfill-vectors` `{ user_id, project_slug? }` (admin) | Up to 25 tests with `embeddings_complete = false` | `remaining` is 0 |
| Documents | `POST /storage/backfill-vectors` `{ user_id, project_slug? }` (admin) | Up to 25 documents with `embeddings_complete = false` | `remaining` is 0 |

`full=true` doesn't touch the cron's checkpoint. Documents also accept `all: true` to re-embed every document (e.g. after changing what text gets extracted): pass the returned `next_after_id` back as `after_id` until it comes back `null`.

`scripts/backfill-pgvector.mjs` calls all three in a loop until each is done, for every customer or just one. A call that runs out of CPU (`WORKER_RESOURCE_LIMIT`, common on a cold start while gte-small loads) or fails with a 5xx / network error is retried up to 5 times; a 4xx (wrong key, not an admin, unknown client) stops it.

- `SERVICE_ROLE_KEY`: the **legacy** `service_role` key (a JWT starting with `eyJ`, under *Project Settings → API Keys → Legacy API Keys*). The functions verify JWTs, so the newer `sb_secret_…` keys can be rejected. Never commit it.
- `ADMIN_USER_ID`: `portal.users.id` (not `auth.users`) of a user with role `admin` (`select id, email from portal.users where role = 'admin';`).

bash:

```bash
SUPABASE_URL=https://<project>.supabase.co SERVICE_ROLE_KEY=<key> ADMIN_USER_ID=<admin users.id> \
  node scripts/backfill-pgvector.mjs [clientName]
```

PowerShell (Windows):

```powershell
$env:SUPABASE_URL = "https://<project>.supabase.co"
$env:SERVICE_ROLE_KEY = "<legacy service_role key>"
$env:ADMIN_USER_ID = "<admin portal.users.id>"
node scripts/backfill-pgvector.mjs [clientName]
```

It stops a loop early if a batch makes no progress (rows that keep failing to embed — check that function's logs).

---

## File Map

| File | Responsibility |
|---|---|
| `components/shared/create-issue.tsx` | Create Issue dialog (all types) |
| `components/client/request-project-dialog.tsx` | "New project Request" dialog — emails admins instead of creating in Linear |
| `supabase/functions/project-requests/createProjectRequest.ts` | Looks up `role === "admin"` users and triggers the notification email |
| `supabase/functions/project-requests/sendProjectRequestMail.ts` | Resend email template for project requests |
| `components/client/issues.types.ts` | Shared types, color maps, STATUS_ORDER |
| `components/client/issue-detail-modal.tsx` | Modal shell + Description / Clarifications (`DecisionsTab` — questions and requirement updates) / Tests tabs; `canManageTests`/`canRecordResult` role+stage gating, and the Steps editor (Enter-to-add-and-focus) live here; also owns `isBugIssue` (hides only the Design tab — Demo shows for bugs too) |
| `components/shared/test-picker.tsx` | Search-or-create combobox for attaching a test — existing-tests search, semantic "Similar tests" (pgvector), and the create-new fallback |
| `supabase/functions/tests/index.ts` | Reusable test CRUD — search/similar/by-id (`GET`), create (`POST`), embedding backfill (`POST /backfill-vectors`), update title+steps (`PATCH /update`, blocked once the test has passed anywhere), delete (`DELETE`, blocked while attached to any ticket) |
| `supabase/functions/test-executions/index.ts` | Per-ticket attachment CRUD — list by issue or latest-by-test (`GET`), attach (`POST`), approve (`PATCH /approve`), edit expected (`PATCH /update`), record QA/UAT + passed toggle (`PATCH /result`), detach (`DELETE`) |
| `components/client/issue-cards.tsx` | IssueCard (grid view) and IssueListRow (compact view) |
| `components/client/priority-tasks.tsx` | Main list with filters and search |
| `components/chat/CometChat/IssueCometChat.tsx` | Per-issue real-time chat |
| `components/client/design-tab.tsx` | Design tab — Design Resources (Figma/v0 links) section, service/version dropdowns, diagram upload/replace (Mermaid or Markdown), the `MermaidDiagram` SVG renderer and `MarkdownDiagram` |
| `components/client/design-resource-preview.tsx` | Renders a Figma (embedded iframe) or v0 (link card) design resource, with a delete button |
| `lib/design-resource-utils.ts` | Figma/v0 URL validation, type detection, and auto-title generation |
| `supabase/functions/design-resources/index.ts` | Router — `GET`/`POST`/`DELETE` for design resource links |
| `supabase/functions/diagrams/index.ts` | Router — `GET`/`POST`/`PUT` for diagrams, hardcoded to the `portal` schema like `users/index.ts` |
| `supabase/functions/diagrams/listDiagrams.ts` | Services-with-diagrams, version history by service, or diagrams by issue |
| `supabase/functions/diagrams/createDiagram.ts` | Uploads a `.mmd`/`.md` to `diagrams_bucket` and inserts the `diagrams` row (new version) |
| `supabase/functions/diagrams/diagramFormat.ts` | `diagramExtension` — which extension (`md` or `mmd`) a diagram file is stored with |
| `supabase/functions/diagrams/updateDiagram.ts` | Replaces an existing version's file in place (`PUT`) |
| `supabase/functions/diagrams/createService.ts` | Inserts a new `services` row (only called when the user picks "create new") |
| `supabase/functions/diagrams/getService.ts` | Fetches an existing `services` row, scoped to `project_slug` |
| `context/CustomerSlugContext.tsx` | Source of `project_slug` for the Design tab — same slug used across the portal, role-independent |
| `components/client/demo-tab.tsx` | Demo tab — version picker, upload/embed/select-existing forms (new version + replace-in-place), player, per-version feedback thread |
| `components/developer/demo-picker.tsx` | `DemoPicker` — search combobox for "Select Existing", shared by the Demo tab and (indirectly) the Demos sidebar page |
| `components/client/preview-links-banner.tsx` | Renders a customer's admin-set Preview Links as the Demos page's "Test Environments" panel — see `app/docs/ADMIN_FLOWS.md` |
| `lib/demo-video-utils.ts` | Shared `Demo`/`DemoUser` types, `groupDemosByContent` (dedupe by actual content across issues), `fetchProjectDemos` (issues + demos for a whole project) |
| `supabase/functions/demo-videos/index.ts` | Router — `GET`/`POST`/`PUT` for demo videos and their comments; routes on `source_demo_id` (attach-existing) vs. `embed_url` (new link) for POST/PUT, and `issue_ids` vs. `issue_id` for GET |
| `supabase/functions/demo-videos/createDemoVideo.ts` | Adds a new version from an upload, an embed link, or an existing demo (`createDemoVideoFromExisting`, no re-upload) — `getNextVersion` = max + 1 |
| `supabase/functions/demo-videos/updateDemoVideo.ts` | Replaces an existing version's content in place (file, embed, or another existing demo via `updateDemoVideoWithExisting`); only deletes the old storage object once nothing else references it (`removeOldStorageObjectIfUnused`) |
| `supabase/functions/demo-videos/listDemoVideos.ts` | Lists all versions for one issue, or across a whole set of issue ids (`listDemoVideosByIssueIds`), with freshly signed playback URLs |
| `supabase/functions/demo-videos/listComments.ts` / `createComment.ts` | Per-version feedback thread CRUD; `createComment` also sends feedback notifications (7f) |
| `supabase/functions/demo-videos/helpers.ts` | Video/embed-URL validation, signed URL helper, `getDemoSourceFields`/`isStoragePathInUseElsewhere` (existing-demo attach + shared-storage safety), `SCHEMA`/`BUCKET` constants |
| `app/[slug]/(portal)/demos/page.tsx` | Demos sidebar page (every role) — see `app/docs/DEMOS_FLOWS.md` |
| `components/shared/similar-issues-hint.tsx` | `SimilarIssuesHint` — debounced semantic search under the Title field on Request a Feature / Report a Bug |
| `components/build/feature-request-panel.tsx` / `components/bugs/bug-report-panel.tsx` | Render `TitleContinueRow`, which renders `SimilarIssuesHint` |
| `supabase/functions/lib/vector.ts` | Vector search over pgvector: embeds chunks via `Supabase.ai.Session('gte-small')` into `portal.embeddings` and searches them with the `match_embeddings` RPC — `upsertIssueVector`/`deleteIssueVectors`/`queryTopIssueMatches` (issues), `upsertTestVector`/`embedTest`/`queryTopTestMatches` (tests), `upsertDocumentVector`/`embedDocument`/`deleteDocumentVectors`/`queryTopDocumentMatches` (documents), `searchProject` (all three, for the global query) |
| `supabase/functions/lib/chunking.ts` | Splits an object's text into chunks (headings, ~300 words, 50-word overlap, title on every chunk); unit-tested in `tests/unit/chunking.spec.ts` |
| `supabase/migrations/20261110120000_embeddings_table.sql` | `portal.embeddings` (one row per chunk), `match_embeddings` RPC, `embeddings_complete` on documents/tests, the issue columns the global query cites |
| `supabase/migrations/20260921120000_add_systems_config_and_chat_tables.sql` | Adds `customers.systems` jsonb (chat provider switch, originally vector too) with its `CHECK` constraint |
| `supabase/migrations/20260923100000_add_pgvector_support.sql` | `CREATE EXTENSION vector`; `portal.issue_vectors` table; `embedding` columns on `documents`/`tests`; `match_documents`/`match_issues`/`match_tests` RPCs |
| `supabase/migrations/20261105120000_pgvector_only.sql` | Drops `systems.vector` (Upstash removed) from every customer, the column default and the `CHECK` constraint |
| `supabase/functions/linear-vector-sync/index.ts` | Daily cron — upserts issues updated directly in Linear since each customer's checkpoint (oldest-first, capped at `MAX_ISSUES_PER_RUN`), and deletes vectors for issues trashed since that same checkpoint; `?slug=&full=true` for a resumable one-customer backfill |
| `scripts/backfill-pgvector.mjs` | Runs the issue/test/document embedding backfills in a loop until each is done, retrying calls that run out of CPU |
| `supabase/migrations/20260812130000_create_vector_sync_state.sql` | `portal.vector_sync_state` — one row per customer, tracks `last_synced_at` for the cron above |
