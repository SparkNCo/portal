# Lead email cadence (SPA-783)

Follow-up emails for leads who came in through the marketing site and haven't booked a call. The AI writes each email, an admin approves it in Insights → Leads, and then it goes out at its time. **Nothing is sent without approval.**

> **Status: TEST MODE.** Only leads whose email belongs to the team are in the cadence (see [Test mode](#test-mode)).

## The steps

They're rows of `marketing.followup_cadence_meta`, not code. A change applies to the emails written from then on.

| Column | What |
|---|---|
| `order` | The email's position |
| `delay` | Days to wait after the previous email was **sent** (the first: after the lead was created) |
| `content` | What the email is about. It's the prompt the AI writes it from |
| `required_resources` | `blogs`, `case-studies`, `benchmarks` or null: what to pick for the lead and link |
| `intake` | Where the lead came from: `landing` or `assessment` |

Both intakes start with the same five steps:

| order | delay | content | required_resources |
|---|---|---|---|
| 1 | 1 | Helpful article for lead from our website | `blogs` |
| 2 | 3 | Primary issue the user may be facing | |
| 3 | 4 | Benchmark data relevant to the user | `benchmarks` |
| 4 | 6 | Similar customer success story | `case-studies` |
| 5 | 7 | Tie in to booking a call | |

**A new source of leads** needs its rows in the table, a way to tell its leads apart (`intakeOf` in `followups.ts`) and, ideally, a line describing it to the AI (`INTAKE` in `generate.ts`).

## Pieces

| Where | What |
|---|---|
| `supabase/functions/lead-cadence/index.ts` | The run, and `POST /lead-cadence/unsubscribe { token }` |
| `…/lead-cadence/followups.ts` | Who is in the cadence, `TEST_MODE`, and sending one email |
| `…/lead-cadence/generate.ts` | The AI request that writes an email |
| `…/lead-cadence/resources.ts` | The articles, case studies and benchmark figures, and the AI pick of the most relevant |
| `…/lead-cadence/facts.ts` | `leadSnapshot`: everything collected about the lead, for the AI |
| `…/lead-cadence/templates.ts` | The email's design, links, signature and footer |
| `supabase/functions/lead/adminFollowups.ts` | `GET` / `POST /lead/admin-followups`: list, edit, approve, send now |
| `supabase/functions/lead/adminCadence.ts` | `POST /lead/admin-cadence { lead_id, stop }`: stop or resume a lead's emails |
| `components/admin/insights/followups-card.tsx` | The review card |
| `supabase/migrations/20261229120000_followup_cadence.sql` | Both tables, the steps and the cron (`20261229130000_followup_benchmarks.sql` adds `benchmarks` to step 3) |
| marketing site `src/pages/unsubscribe.astro` | The unsubscribe page the emails link to |

`marketing.lead_emails` and `technical_reviews.cadence_summary` belong to the first version and aren't used anymore. The emails already sent were copied to `marketing.followup_emails`.

## How it works

pg_cron calls `lead-cadence` every 15 minutes. Each run:

1. **Sends** the approved emails whose time has come.
2. **Writes the next email** for each lead with none waiting, and leaves it as `pending`. A lead has at most one unsent email.
   - The first is written 2 hours after the lead came in, so they can finish the assessment. A lead who is more than 2 days late for the first email doesn't start.
   - The AI gets the step's `content`, the lead's snapshot (below), the emails they already got and, if the step needs one, the article or case study picked for them.
   - The first email someone gets opens by thanking them, for the assessment or for reaching out about their project (`FIRST_LINE` in `generate.ts`).
   - **The cadence is per email address, not per lead.** Every assessment or form creates a new lead: it goes on from the step after the last email sent to that address, and the AI sees all the previous ones. A draft the older lead had waiting is replaced by a new one, written 2 hours after the new lead came in. Someone who already got every email doesn't start again.
   - If the calculated time already passed, it's set to a day from then.

**The lead's snapshot** (`leadSnapshot`): one object with everything collected, built the same way for every intake: name, company, industry, role, stage, project (description, scale, features, budget, timeline) and assessment (worries, answers, scores, flags, gaps). It joins every lead and assessment with that email; the newest value wins, and what's missing is null. The email address, IDs, tokens and booking states aren't sent to the AI. The budget, timeline and scores are, but it's told never to mention them.

**Who's in** (`activeLeads`): leads with an email, `cadence_eligible = true`, not stopped, created in the last 90 days, and with no call booked (`booking_status = 'confirmed'`) on any lead with that email. With several leads on one email, only the newest. An email waiting for a lead who is no longer in disappears from the list and isn't sent, even if approved; it comes back if the emails are resumed.

**Reviewing** (Insights → Leads → Follow-up emails):

- The subject, the text and the time can be edited until it's sent. A new time must be in the future. An approved email stays approved after an edit.
- The links, the "Book a call" button, the signature and the footer are added when it's sent and can't be edited.
- If its time passes without approval, it isn't sent: pick a new time and approve it, or use **Send now**.
- If sending fails, it goes back to needing approval, with the error shown.

**Benchmark data:** the AI picks one of the figures in `BENCHMARKS` (`resources.ts`), each checked at its original source, and names the source in the text. The link to the source is shown in Insights, to check the figure, but isn't in the email yet. It's a fixed list until the AI can search the web. Pending: choosing a search service with Kabir.

## Stopping it

- **An admin:** Insights → Leads → open the lead → **Stop emails** (or **Resume emails**). It applies to every lead with the same email.
- **The lead:** the **Unsubscribe** link in every email opens `buildwithspark.co/unsubscribe?token=…` (`leads.cadence_token`). The page asks before stopping, because mail scanners open links on their own. It can't be resumed.
- **Booking a call** takes them out.

## Test mode

While `TEST_MODE = true` in `lead-cadence/followups.ts`, only leads whose email belongs to a portal user with `sla_alerts = true` are in the cadence.

**To read all the emails now**, without waiting or approving, call this with the email of a portal user:

```
curl.exe "https://<project-ref>.supabase.co/functions/v1/test-smtp-email?template=lead-cadence&to=<your email>" -H "Authorization: Bearer <anon key>"
```

The AI writes them on the spot from what the leads with that email told us, and nothing is saved. Add `&intake=landing` or `&intake=assessment` to pick the track, and `&steps=3` or `&steps=3,4` to write only those (all five may not fit in the function's time limit). It uses the same code as the real run, so deploy `test-smtp-email` too when that changes.

To test the real flow:

1. Make sure your portal user has the flag:
   ```sql
   update portal.users set sla_alerts = true where email = '<your email>';
   ```
2. Fill in the landing page form or the `/assessment` with that email, **without booking a call**.
3. To skip the 2-hour wait, move the lead back and run the function:
   ```sql
   update marketing.leads set created_at = now() - interval '3 hours'
   where email = '<your email>' and cadence_eligible;
   ```
   ```
   curl -X POST https://ozybsusoollnomaaxkcy.supabase.co/functions/v1/lead-cadence -H "Authorization: Bearer <SERVICE_ROLE_KEY>"
   ```
4. The draft appears in Insights → Leads. **Send now** sends it, and the next run writes the following one.

To have a draft written again, delete its row from `marketing.followup_emails`.

**Going live:**

1. Add Spark/Co's postal address to the footer (`layout` in `templates.ts`): CAN-SPAM and CASL require it.
2. Publish the marketing site's `/unsubscribe` page.
3. Set `TEST_MODE = false` and deploy `lead-cadence` and `lead` (both use it).
4. To start only with leads created from then on:
   ```sql
   update marketing.leads set cadence_eligible = false where created_at < now();
   ```
