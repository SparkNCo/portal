# Lead nurture emails: templates for review (SPA-783)

Five emails for leads who haven't booked a call. Each one has two versions:

- **Assessment:** for leads who took the assessment. Written from their answers and the worries they picked.
- **Landing:** for leads who filled in the landing page form. Written from the project description they typed.

Your questions to answer are at the end.

## When they go out

Each email waits a few days after the previous one was **sent**, so if one is held up for your approval, the rest move with it.

```mermaid
flowchart LR
  A["Lead created"] -->|1 day| D1["Day 1: a resource"]
  D1 -->|3 days| D4["Day 4: the core problem"]
  D4 -->|4 days| D8["Day 8: benchmark data"]
  D8 -->|6 days| D14["Day 14: a customer story"]
  D14 -->|7 days| D21["Day 21: invitation to a call"]
```

The emails stop as soon as the lead books a call (from then on they get the call reminders from SPA-411), unsubscribes, or you press **Stop emails** on the lead in Insights.

## How to read the templates

- **Plain text** is fixed: every lead gets the same words.
- **`{name}`**, **`{role}`**, **`{issue}`**, **`{project}`**, **`{stage}`** are filled in from the lead's data (see the list below).
- **`{ai: …}`** is a paragraph the AI writes for that lead. The text inside is the instruction it gets.
- **Every email with an `{ai: …}` part waits in Insights for your approval.** You see the whole email, can edit the AI part, and it goes out when you approve it.

The AI only uses what we have on the lead: for assessment leads their stage, role, the worries they picked, their answers and, if they finished, the gaps it found; for landing leads the project description, role, stage and industry. It never quotes scores or makes up figures.

## The fields

- **`{name}`:** their first name. *Maria*
- **`{role}`:** their answer to "What best describes you?". *a founder · a CTO · a product owner · someone in operations.* If they picked "Other", the sentence leaves the role out.
- **`{stage}`:** where their product is, as a phrase. *turning an idea into a first version · getting a product into users' hands · making an MVP hold up as it grows · keeping a growing system reliable*
- **`{issue}`** (assessment only): one of the worries they picked in "Are you worried your app will…". The AI picks the most relevant one given their answers, once per lead, and all five emails use it. *get hacked · go down silently · cost too much to run*
- **`{project}`** (landing only): a one-line summary of the project description they typed in the form, written by the AI. *a booking app for physiotherapy clinics*

## An example, filled in

Maria took the assessment: MVP stage, founder, worried her app will **get hacked** and **cost too much to run**. Her answers show no two-factor login for admins, so the AI picks "get hacked". Her Day 1 email:

> **Subject: About your worry that your app will get hacked**
>
> Hey Maria,
>
> Thanks for taking the Spark assessment. You told us you're worried your app will get hacked, and that's one of the most common worries we hear.
>
> *Start with who can get in: turn on two-factor login for every admin account and remove access for anyone who no longer needs it. It takes an afternoon and closes the most common way apps like yours get breached.*  ← the AI part, which you approve
>
> We wrote more about how we approach it here: **[link]**
>
> Talk soon,
> **Kabir**

---

## Day 1: a resource

### Assessment

**Subject:** About your worry that your app will {issue}

> Hey {name},
>
> Thanks for taking the Spark assessment. You told us you're worried your app will {issue}, and that's one of the most common worries we hear.
>
> {ai: 2–3 sentences. One practical tip on {issue} for {role} at their stage, something they could do this week.}
>
> We wrote more about how we approach it here: **[resource]**
>
> Talk soon,
> **Kabir**

### Landing

**Subject:** A resource for what you're building

> Hey {name},
>
> Thanks for reaching out about {project}.
>
> {ai: 2–3 sentences. One practical tip for {role} building {project} at their stage, something they could do this week.}
>
> We wrote more about how we approach it here: **[resource]**
>
> Talk soon,
> **Kabir**

---

## Day 4: the core problem at their stage

### Assessment

**Subject:** The problem we see most at your stage

> Hey {name},
>
> {ai: 1–2 sentences. The main gap their assessment answers point to, written to them ("your …"), plain and specific, no scores.}
>
> {stage problem: the fixed paragraph for their stage, below}
>
> {ai: 2–3 sentences. How that problem connects to {issue}, and the first thing worth fixing.}
>
> **Kabir**

### Landing

**Subject:** The problem we see most at your stage

> Hey {name},
>
> {stage problem: the fixed paragraph for their stage, below}
>
> {ai: 2–3 sentences. How that problem tends to show up in a project like {project}, and the first thing worth checking.}
>
> If you'd like a structured look at where you stand, our free assessment takes about 10 minutes: **[Take the assessment]**
>
> **Kabir**

### The stage paragraphs (fixed text)

- **Idea:** The most common trap at the idea stage is building too much before anyone uses it. The first version should answer one question about your users, not ten.
- **Building:** The most common trap while building is a long stretch with nothing in users' hands. The longer that gap, the more of the work rests on assumptions nobody has checked.
- **MVP:** The most common trap after an MVP is that the shortcuts that got it live start slowing every release down: no tests, manual deploys, and nobody quite sure what breaks when something changes.
- **Scaling:** The most common trap for systems that are already running is that every fix gets harder, because the knowledge of how it all fits together lives in a few people's heads.

---

## Day 8: benchmark data

### Assessment

**Subject:** How teams like yours compare

> Hey {name},
>
> A few numbers from teams {stage}:
>
> **[2–3 figures with their source: from you]**
>
> {ai: 1–2 sentences. Which of the gaps in their answers those numbers make most worth closing first. No new figures.}
>
> **Kabir**

### Landing

**Subject:** How teams like yours compare

> Hey {name},
>
> A few numbers from teams {stage}:
>
> **[the same 2–3 figures]**
>
> {ai: 1–2 sentences. What those numbers mean for {project}. No new figures.}
>
> **Kabir**

---

## Day 14: a customer story, no pitch

### Assessment

**Subject:** How {client} got there

> Hey {name},
>
> A short story that might sound familiar.
>
> {story: the fixed story for their stage, below}
>
> {ai: 1 sentence. Why this story is relevant to their worry that their app will {issue}.}
>
> There are a few more on our site: **[case studies]**
>
> **Kabir**

### Landing

**Subject:** How {client} got there

> Hey {name},
>
> A short story that might sound familiar.
>
> {story: the fixed story for their stage, below}
>
> {ai: 1 sentence. Why this story is relevant to {project}.}
>
> There are a few more on our site: **[case studies]**
>
> **Kabir**

### The stories (fixed text, from buildwithspark.co/case-studies)

- **Idea, NextMarket:** NextMarket had a marketplace idea and a tight timeline. We joined their team and helped ship the MVP: vendor and market profiles, stall listings and bookings, and payments between both sides. They can run live markets today and keep iterating on pricing and matching.
- **Building, Pursuit:** Pursuit wanted gyms to offer structured training and nutrition programs their members could follow on their own. We built the app on React Native and Expo, with progress tracking, recipe finders and grocery lists, so gyms see how engaged their members really are.
- **MVP, Rentscape:** Rentscape's leasing process ran on manual handoffs. We built the end-to-end workflow: showing scheduling, live-tour dispatch, e-sign agreements and tenant management, with an AI property finder for plain-language searches. The time from interest to signed lease got shorter.
- **Scaling, BeAssured:** BeAssured needed a platform their team could keep improving week after week. We work across their whole development cycle, from the UI and the AI features to CI/CD on GCP and Firebase, so they ship reliably and get feedback faster.

---

## Day 21: invitation to a call

### Assessment

**Subject:** Want to go through your assessment together?

> Hey {name},
>
> {ai: 1–2 sentences. The most important gap in their answers, tied to {issue}.}
>
> If you'd like, we can go through it together in a 30-minute call: what it found, what to fix first, and whether we're the right people to help. No pitch deck, no commitment. If we're not a fit, I'll tell you.
>
> **[Book a call]**
>
> Talk soon,
> **Kabir**

### Landing

**Subject:** Want a second pair of eyes?

> Hey {name},
>
> {ai: 1–2 sentences. The first thing we'd want to look at in {project} and why, so the call has a clear starting point.}
>
> If you'd like to talk it through, I'm happy to. In a 30-minute call we'll look at where you are and what a sensible next step would be. No pitch deck, no commitment. If we're not a fit, I'll tell you.
>
> **[Book a call]**
>
> Talk soon,
> **Kabir**

---

## Footer (every email)

> You're getting this because you took the Spark assessment. *(Landing: "because you reached out to Spark/Co.")*
> **[Unsubscribe]** from these emails.
> **[Spark/Co postal address]**

---

## Questions for you

1. **The text:** any changes to the emails above.
2. **Day 1:** which resource to link. Today it's the blog's main page.
3. **Day 8:** the 2–3 figures and their source. Until we have them, Day 8 isn't sent, and Day 14 and Day 21 wait behind it.
4. **Footer:** Spark/Co's postal address. Marketing emails need one by law (CAN-SPAM in the US, CASL in Canada).
5. **AI in every email:** as written, all five emails have an AI part, so each lead means five approvals for you. Should some emails (for example Day 8 and Day 14) be fully fixed, so they go out without waiting?
6. **Leads who left the assessment halfway:** their AI parts use the answers they gave so far. OK?
