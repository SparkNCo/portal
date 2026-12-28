// @ts-nocheck
// SPA-783: the nurture cadence's emails, one per step, in two versions: for
// leads who took the /assessment and for those who came through the landing
// page form. Awareness track: educate and build trust, no pitch until the
// last one.
//
// DRAFT COPY, for Kabir to review. Anything still marked [TODO: …] is not
// sent: the function skips an email whose text has one (see hasTodo), so a
// half-written email can't reach a lead.
//
// Same look as the call reminders (lead-reminders/templates.ts).

export type Track = "assessment" | "landing";
export type StepId = "day1" | "day4" | "day8" | "day14" | "day21";
export type Stage = "idea" | "building" | "mvp" | "scaling";

// The steps. `day` is the day of the cadence it would fall on: each waits
// the difference from the previous step after that email was actually sent
// (the first: `day` days after the lead was created).
export const STEPS: { id: StepId; day: number; label: string }[] = [
  { id: "day1", day: 1, label: "Related resource" },
  { id: "day4", day: 4, label: "Core problem" },
  { id: "day8", day: 8, label: "Benchmark data" },
  { id: "day14", day: 14, label: "Customer story" },
  { id: "day21", day: 21, label: "Evaluation bridge" },
];

export type CadenceFields = {
  firstName: string;
  role: string | null;
  stage: Stage | null;
  // Assessment only: the AI summary of their answers (1–2 sentences).
  summary: string | null;
  unsubscribeUrl: string;
};

export const SITE = "https://buildwithspark.co";
export const BOOKING_URL = "https://cal.com/kabir-malkani-glnivq/discovery";

// Blog posts the Day 1 email can link to (buildwithspark.co/blog/<slug>).
// The AI picks the one that fits the lead; the first is the default. Never
// link buildwithspark.co/blog itself: there's no blog index page (404).
// `covers` is what the AI knows of the post: its points, so the Day 1 text can
// lead into it, and the situations it's closest to. Update it with the post.
export const BLOG_POSTS: { slug: string; title: string; covers: string }[] = [
  {
    slug: "why_linting_alone_wont_govern_your_ai_agents",
    title: "Why Linting Alone Won't Govern Your AI Agents",
    covers:
      "Linters only see one file at a time, so they miss problems that span a system, like an unvalidated input reaching a database query. Find the ~20% of the code that carries real risk (auth, billing, customer data) and check it more deeply before it ships. Scan dependencies and catch secrets in commits. Code quality adds up: duplicate logic and unclear ownership slow later changes. Closest to: security, data leaks, breaking when features are added, code that's messy or hard to hand over, failing a technical review.",
  },
  {
    slug: "shared_memory_is_the_next_must_have_for_ai_teammates",
    title: "Shared Memory Is the Next Must-Have for AI Teammates",
    covers:
      "AI features that forget everything between sessions don't become durable products; give them a structured store of the business's real objects. Decide on paper who can see what before connecting an agent to a CRM, docs or chat. Control cost early: cheap models for routine work, expensive ones only for hard reasoning. Example: CoreWeave's launches, where agents took over form-filling and manual triage. Closest to: running costs, access to confidential data, manual work between teams, operations.",
  },
  {
    slug: "why-humans-belong-on-not-in-the-ai-loop",
    title: "Why Humans Belong 'On,' Not 'In,' the AI Loop",
    covers:
      "Speed without an agreed definition of 'good' leaves a product nobody can safely change. Three hidden debts: technical, cognitive (the team no longer understands the system) and intent (nobody wrote down why). Write down what production-ready means, treat automated tests and CI/CD as the trust layer, watch leading signals (failure rates, security scans, performance and load tests) and record decisions. Closest to: launch readiness, downtime, slowness under load, compliance, slow releases, handing over to a new developer, investor diligence.",
  },
  {
    slug: "ai_agent_guardrails_arent_optional",
    title: "When Your AI Agent Can Act, Guardrails Aren't Optional",
    covers:
      "Once an AI agent can call tools, tool access is production access, and a prompt is not a security control. List each action with a risk level, tie permissions to who is asking, validate inputs, require a person's approval for risky or irreversible actions, and log blocked attempts. A ten-row spreadsheet is a fine first version. Closest to: AI that acts or answers wrongly, permissions, getting hacked, abuse by bots, losing data to a destructive action.",
  },
  {
    slug: "ai_teams_can_now_share_memory_should_they",
    title: "AI Teams Can Now Share Memory. Should They?",
    covers:
      "When several AI agents share memory, one wrong fact spreads to all of them. Decide who corrects a wrong fact before launch, start with narrow visibility and widen it on purpose, watch token costs, and keep a human check where facts get reused. Closest to: products or teams using several AI agents, wrong AI answers, accuracy of shared data.",
  },
  {
    slug: "why_ai_should_plan_your_automations_not_run_them",
    title: "Why AI Should Plan Your Automations, Not Run Them",
    covers:
      "Lessons from Doist (Todoist). Let AI interpret the request and let ordinary code run it: more predictable and much cheaper per run. 'We can build this' and 'we should ship this' are different questions: Doist prototyped at least 18 AI ideas for one feature and dropped nearly all. Set two or three principles that outlast any model. Test before swapping models. Closest to: deciding what to build first, idea stage, product owners, building something nobody needs, no users or revenue, running costs, unreliable automations.",
  },
];
export const blogPost = (slug: string | null | undefined) => BLOG_POSTS.find((post) => post.slug === slug) ?? BLOG_POSTS[0];
export const postUrl = (post: { slug: string }) => `${SITE}/blog/${post.slug}`;

// "where you are": a phrase per stage, for "teams …".
const STAGE_PHRASE: Record<Stage, string> = {
  idea: "turning an idea into a first version",
  building: "getting a product from in progress to in users' hands",
  mvp: "taking an MVP that's live and making it hold up as it grows",
  scaling: "keeping an existing system reliable while the business grows",
};

// The core problem we see most at each stage (day 4).
export const STAGE_PROBLEM: Record<Stage, string> = {
  idea:
    "The most common trap at the idea stage is building too much before anyone uses it. The first version should answer one question about your users, not ten.",
  building:
    "The most common trap while building is a long stretch with nothing in users' hands. The longer that gap, the more of the work rests on assumptions nobody has checked.",
  mvp:
    "The most common trap after an MVP is that the shortcuts that got it live start slowing every release down: no tests, manual deploys, and nobody quite sure what breaks when something changes.",
  scaling:
    "The most common trap for systems that are already running is that every fix gets harder, because the knowledge of how it all fits together lives in a few people's heads.",
};

// Day 8. PLACEHOLDER: general points, with no figures, until Kabir picks the
// benchmark data and its sources. Then replace these with the figures, and
// change the line above them (benchmarkIntro) and, if needed, the day8 AI
// instructions in newTemplates.ts.
export const BENCHMARKS: Record<Stage, string[]> = {
  idea: [
    "Teams that talk to potential users before building tend to change their plan early, while it's still cheap.",
    "A small first version that does one thing well teaches more than a long list of features.",
  ],
  building: [
    "Teams that put something small in front of real users early tend to spend less time redoing work.",
    "Releasing in small steps makes it much easier to see what broke, and why.",
  ],
  mvp: [
    "Teams that automate their tests and releases tend to ship more often, with fewer surprises.",
    "The basics, like backups, alerts and access control, cost far less to set up before something goes wrong than after.",
  ],
  scaling: [
    "Teams that hear about problems from their own alerts, not from their customers, tend to recover faster.",
    "Writing down how the system works makes every later change quicker and safer.",
  ],
};
export const benchmarkIntro = (stagePhrase: string) => `What tends to set apart the teams that do well at ${stagePhrase}:`;

// A client story per stage (day 14), from buildwithspark.co/case-studies.
export const STORIES: Record<Stage, { client: string; story: string }> = {
  idea: {
    client: "NextMarket",
    story:
      "NextMarket had a marketplace idea and a tight timeline. We joined their team and helped ship the MVP: vendor and market profiles, stall listings and bookings, and payments between both sides. They can run live markets today and keep iterating on pricing and matching.",
  },
  building: {
    client: "Pursuit",
    story:
      "Pursuit wanted gyms to offer structured training and nutrition programs their members could follow on their own. We built the app on React Native and Expo, with progress tracking, recipe finders and grocery lists, so gyms see how engaged their members really are.",
  },
  mvp: {
    client: "Rentscape",
    story:
      "Rentscape's leasing process ran on manual handoffs. We built the end-to-end workflow: showing scheduling, live-tour dispatch, e-sign agreements and tenant management, with an AI property finder for plain-language searches. The time from interest to signed lease got shorter.",
  },
  scaling: {
    client: "BeAssured",
    story:
      "BeAssured needed a platform their team could keep improving week after week. We work across their whole development cycle, from the UI and the AI features to CI/CD on GCP and Firebase, so they ship reliably and get feedback faster.",
  },
};
export const DEFAULT_STAGE: Stage = "mvp";

export const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// The shell of lead-reminders/templates.ts: dark header with the spark/co
// wordmark, orange rule, white card, orange button. Rows are <p>s (or blocks)
// stacked inside the card.
const C = {
  page: "#f4f1ec",
  card: "#ffffff",
  dark: "#111111",
  cream: "#f7f4f0",
  orange: "#f78035",
  text: "#1a1a1a",
  muted: "#6b6b6b",
  line: "#ece7e0",
};
const FONT = "'Space Grotesk', Arial, Helvetica, sans-serif";
export const BODY_FONT = "'Nunito Sans', Arial, Helvetica, sans-serif";

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${inner}</table>`;

export const p = (html: string) =>
  `<p style="margin:0 0 12px;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:${C.text};">${html}</p>`;
export const list = (items: string[]) =>
  `<ul style="margin:0 0 12px;padding-left:20px;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:${C.text};">${items.map((item) => `<li style="margin:0 0 6px">${escapeHtml(item)}</li>`).join("")}</ul>`;
export const a = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="color:${C.text};text-decoration:underline;">${escapeHtml(label)}</a>`;
export const button = (url: string, label: string) =>
  `<p style="margin:18px 0 22px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${C.orange};color:#111111;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(label)}</a></p>`;

export function layout(subject: string, preview: string, rows: string[], unsubscribeUrl: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
${table(
  `<tr><td align="center" style="padding:32px 12px">
  ${table(
    `
    <tr><td style="background:${C.dark};padding:28px 40px">
      <p style="margin:0;font-family:${FONT};font-size:26px;font-weight:700;letter-spacing:-.5px;color:${C.cream}">spark<span style="color:${C.orange}">/</span>co</p>
    </td></tr>
    <tr><td style="height:6px;background:${C.orange};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:32px 40px 22px">${rows.join("\n")}</td></tr>
    <tr><td style="padding:24px 40px 32px;border-top:1px solid ${C.line}">
      <p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:18px;color:${C.muted}">You're getting this because you reached out to Spark/Co.<br>${a(unsubscribeUrl, "Unsubscribe")} from these emails.</p>
    </td></tr>`,
    `max-width:600px;background:${C.card}`,
  )}
  </td></tr>`,
  `background:${C.page}`,
)}
</body></html>`;
}

export const sign = (closing = "Kabir") => p(closing === "Kabir" ? "<strong>Kabir</strong>" : `${closing}<br /><strong>Kabir</strong>`);

// "As a CTO, you're" or, with no role, "You're".
const youreAs = (role: string | null) => (role?.trim() ? `As a ${escapeHtml(role.trim())}, you're` : "You're");

type Email = { subject: string; preview: string; rows: string[] };

function draft(step: StepId, track: Track, f: CadenceFields): Email {
  const stage = f.stage ?? DEFAULT_STAGE;
  const hey = p(`Hey ${escapeHtml(f.firstName)},`);
  const stagePhrase = STAGE_PHRASE[stage];
  const story = STORIES[stage];
  const summary = track === "assessment" && f.summary ? escapeHtml(f.summary) : null;

  switch (step) {
    // Day 1: a related resource.
    case "day1":
      return track === "assessment"
        ? {
            subject: "A resource for what you're building",
            preview: "Something useful to go with your technical review.",
            rows: [
              hey,
              p("Thanks for taking the technical review. Your report is in your inbox if you want to go back to it."),
              p(`Most of the teams we work with are ${stagePhrase}. We wrote up how we approach it, in case it's useful next to your results:`),
              p(`<strong>${escapeHtml(BLOG_POSTS[0].title)}</strong>`),
              button(postUrl(BLOG_POSTS[0]), "Read the post"),
              sign("Talk soon,"),
            ],
          }
        : {
            subject: "A resource for what you're building",
            preview: "Something useful while you plan your next step.",
            rows: [
              hey,
              p(`Thanks for reaching out about your project. ${youreAs(f.role)} probably weighing a lot of options right now.`),
              p(`Most of the teams we work with are ${stagePhrase}. We wrote up how we approach it, in case it's useful:`),
              p(`<strong>${escapeHtml(BLOG_POSTS[0].title)}</strong>`),
              button(postUrl(BLOG_POSTS[0]), "Read the post"),
              sign("Talk soon,"),
            ],
          };

    // Day 4: the core problem at their stage.
    case "day4":
      return {
        subject: "The problem we see most at your stage",
        preview: "And what tends to help.",
        rows: [
          hey,
          ...(summary ? [p(`From your technical review: ${summary}`)] : []),
          p(STAGE_PROBLEM[stage]),
          p(
            track === "assessment"
              ? "It's usually not about the technology. It's about the order things get done in. The areas your review flagged are a good place to start."
              : "It's usually not about the technology. It's about the order things get done in. If you'd like a structured look at where you stand, our free technical review takes about 10 minutes:",
          ),
          ...(track === "landing" ? [button(`${SITE}/assessment`, "Take the technical review")] : []),
          sign(),
        ],
      };

    // Day 8: benchmark data.
    case "day8":
      return {
        subject: "How teams like yours compare",
        preview: "What tends to make the difference.",
        rows: [
          hey,
          p(benchmarkIntro(stagePhrase)),
          list(BENCHMARKS[stage]),
          p(
            track === "assessment" && summary
              ? "Next to your review, that can tell you which gaps are worth closing first."
              : "Worth keeping in mind as you plan what comes next.",
          ),
          sign(),
        ],
      };

    // Day 14: a customer story, no pitch.
    case "day14":
      return {
        subject: `How ${story.client} got there`,
        preview: `A short story from ${story.client}.`,
        rows: [
          hey,
          p(`A short story that might sound familiar.`),
          p(escapeHtml(story.story)),
          p(`There are a few more on our site: ${a(`${SITE}/case-studies`, "case studies")}.`),
          sign(),
        ],
      };

    // Day 21: the bridge to an evaluation.
    case "day21":
      return {
        subject: "Want a second pair of eyes?",
        preview: "A 30-minute call, no commitment.",
        rows: [
          hey,
          p(
            track === "assessment"
              ? "If you'd like to go through your technical review together, I'm happy to. We'll look at what it found, what to fix first, and whether we're the right people to help."
              : `If you'd like to talk through your project, I'm happy to. We'll look at where you are, ${stagePhrase}, and what a sensible next step would be.`,
          ),
          p("No pitch deck, no commitment. If we're not a fit, I'll tell you."),
          button(BOOKING_URL, "Book a call"),
          sign("Talk soon,"),
        ],
      };
  }
}

export function cadenceEmail(step: StepId, track: Track, f: CadenceFields): { subject: string; html: string } {
  const email = draft(step, track, f);
  return { subject: email.subject, html: layout(email.subject, email.preview, email.rows, f.unsubscribeUrl) };
}

// Still a draft: not sent.
export const hasTodo = (email: { subject: string; html: string }) => /\[TODO/.test(email.subject + email.html);

export const isStage = (value: unknown): value is Stage =>
  value === "idea" || value === "building" || value === "mvp" || value === "scaling";
