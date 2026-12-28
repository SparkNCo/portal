# Lead email cadence (SPA-783)

Nurture emails for leads who came in through the marketing site (the `/assessment` or the landing page form) and haven't booked a call. Five emails; each waits a number of days after the previous one was sent (the first, after the lead was created):

| Step | Waits | Day, if nothing is late | Topic |
|---|---|---|---|
| `day1` | 1 day after the lead | 1 | Related resource |
| `day4` | 3 days after `day1` | 4 | Core problem at their stage |
| `day8` | 4 days after `day4` | 8 | Benchmark data |
| `day14` | 6 days after `day8` | 14 | Customer story, no pitch |
| `day21` | 7 days after `day14` | 21 | Evaluation bridge: invitation to a call |

Each email has two versions: one for leads who took the `/assessment` (with an AI summary of their review) and one for leads from the landing page form. The dynamic parts are the first name, role, stage and, for the assessment, the summary.

> **Status: TEST MODE.** Until Kabir approves the copy, the emails only go to the team (see [Test mode](#test-mode)). No real lead gets them.

## Pieces

| Where | What |
|---|---|
| `supabase/functions/lead-cadence/index.ts` | The daily run, and `POST /lead-cadence/unsubscribe { token }` |
| `supabase/functions/lead-cadence/templates.ts` | The copy of the 10 emails (draft) and their layout |
| `supabase/migrations/20261222120000_lead_email_cadence.sql` | Columns on `marketing.leads`, `technical_reviews.cadence_summary`, the `marketing.lead_emails` table, and the daily cron |
| `supabase/functions/lead/adminCadence.ts` | `POST /lead/admin-cadence { lead_id, stop }`: an admin stops or resumes it |
| `components/admin/insights/leads-panel.tsx` | Insights → Leads: "Emails" column, and per lead the five emails, when each went out, and Stop / Resume |
| marketing site `src/pages/unsubscribe.astro` | The unsubscribe page the emails link to |

## How a run works

pg_cron calls `lead-cadence` every day at 15:00 UTC (10:00 in Toronto). For each lead:

1. **Who's in:** leads with an email, `cadence_eligible = true`, not stopped (`cadence_stopped_at` empty), created in the last 90 days.
   - `cadence_eligible` is false for every lead that existed when the migration ran: only new leads get the cadence.
   - Anyone whose email booked a call (`booking_status = 'confirmed'` on any of their leads) is out.
   - Several leads with the same email (the assessment makes one per run): only the newest one gets emails.
2. **Which email:** the first step not sent yet, once its wait since the previous email's `sent_at` has passed. At most one per lead per run. The first email goes out at most 2 days late; after that, a lead who never got it doesn't start the cadence.
3. **Which version:** `assessment` if the lead has a technical review (or `discovery_state = 'technical_review'`), otherwise `landing`. The stage comes from the review, else from the lead.
4. **AI summary** (assessment, from day 4): generated once with `lib/aiClient.ts` and kept in `technical_reviews.cadence_summary`. Without it, the email reads fine.
5. **Send once:** a row in `marketing.lead_emails` (unique per lead and step) is written before sending. If sending fails, the row is deleted and the next run retries.
6. **Draft copy is never sent:** an email whose text still has `[TODO` is skipped (reported in `skipped`). No email has one today: day 8 goes out with general points (`BENCHMARKS` in `templates.ts`) until Kabir picks the figures.

The response lists what happened: `{ testMode, candidates, sent, skipped, failed }`.

## Stopping it

- **An admin:** Insights → Leads → open the lead → **Stop emails** (or **Resume emails**). It applies to every lead with the same email, so a newer lead doesn't start it again. `cadence_stopped_by` keeps the admin's email.
- **The lead:** the **Unsubscribe** link in every email opens `buildwithspark.co/unsubscribe?token=…` (`leads.cadence_token`, not the lead id). The page asks before stopping, because mail scanners open links on their own. `cadence_stopped_by = 'unsubscribed'`.
- **Booking a call** takes them out on the next run.

## Test mode

While `TEST_MODE = true` in `lead-cadence/index.ts`, the cadence runs as it will in production, but **only for leads whose email belongs to a portal user with `sla_alerts = true`**, the same flag as the urgent-ticket emails. Every other lead is ignored, and nothing is recorded for them.

**To test it:**

1. Make sure your portal user has the flag:
   ```sql
   update portal.users set sla_alerts = true where email = '<your email>';
   ```
2. Fill the landing page form or the `/assessment` on the marketing site with that email, **without booking a call** (a booked call takes you out).
3. To get a step without waiting days, move the date it counts from back, then run the function by hand:
   ```sql
   -- the first email: the lead's creation date, 1 day back
   update marketing.leads set created_at = now() - interval '1 day'
   where email = '<your email>' and cadence_eligible;
   -- the next ones: when the previous email went out, e.g. day1 3 days back → the day 4 email
   update marketing.lead_emails set sent_at = now() - interval '3 days'
   where step = 'day1' and lead_id in (select lead_id from marketing.leads where email = '<your email>');
   ```
   ```
   curl -X POST https://ozybsusoollnomaaxkcy.supabase.co/functions/v1/lead-cadence -H "Authorization: Bearer <SERVICE_ROLE_KEY>"
   ```
4. Check what was sent in Insights → Leads, or:
   ```sql
   select step, track, subject, sent_at from marketing.lead_emails
   where lead_id in (select lead_id from marketing.leads where email = '<your email>');
   ```
   To send a step again, delete its row from `marketing.lead_emails`.

**Going live** (once Kabir approves the copy):

1. Apply Kabir's changes to the copy, including the day 8 figures if he has picked them (`BENCHMARKS` in `templates.ts`).
2. Add Spark/Co's postal address to the email footer (`layout` in `templates.ts`): CAN-SPAM and CASL require it in marketing emails.
3. Set `TEST_MODE = false` and deploy `lead-cadence`.
4. Leads created before going live but after the migration are already `cadence_eligible`. To start only with leads created from go-live on, turn the earlier ones off:
   ```sql
   update marketing.leads set cadence_eligible = false where created_at < now();
   ```

## Open questions (for Kabir)

- Where the copy comes from: the text in `templates.ts` is a draft written from the ticket's topics. The day 14 stories come from buildwithspark.co/case-studies.
- Day 8: which benchmark figures, and their source. General points with no numbers go out until then.
- Day 1: which resource to link. The current drafts link the first of `BLOG_POSTS` in templates.ts; the new templates (LEAD_EMAIL_TEMPLATES.md) let the AI pick one of them. Never link buildwithspark.co/blog itself: there's no blog index page (404).
- Sender: emails go out from the `FROM_EMAIL` address and are signed "Kabir".
