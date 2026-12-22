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
// Same look as the other emails leads get (lead-reminders/templates.ts,
// confirm-consult/WelcomeProposalTemplateHtml.ts).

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
const LOGO_URL = "https://ozybsusoollnomaaxkcy.supabase.co/storage/v1/object/public/assets/emailLogo.png";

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

const TEXT = "font-size:14px;line-height:24px;color:#000;padding-bottom:12px;";
export const p = (html: string) => `<tr><td style="${TEXT}">${html}</td></tr>`;
export const a = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="color:#000;text-decoration:underline;">${escapeHtml(label)}</a>`;
export const button = (url: string, label: string) => `<tr>
  <td align="center" style="padding:24px 0;">
    <a href="${escapeHtml(url)}" style="background-color:#000;color:#fff;padding:10px 16px;border-radius:4px;text-decoration:none;font-size:14px;display:inline-block;">${escapeHtml(label)}</a>
  </td>
</tr>`;

export function layout(subject: string, preview: string, rows: string[], unsubscribeUrl: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="background-color:#ffffff;margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
    <table width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding:40px 8px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="max-width:465px;border:1px solid #eaeaea;border-radius:6px;padding:20px;">
            <tr>
              <td style="padding:26px 0;" align="center">
                <img src="${LOGO_URL}" alt="Spark/Co" width="80" style="display:block;margin:0 auto;" />
              </td>
            </tr>
            ${rows.join("\n")}
            <tr>
              <td style="padding:26px 0 0;">
                <hr style="border:none;border-top:1px solid #eaeaea;" />
              </td>
            </tr>
            <tr>
              <td style="font-size:12px;line-height:20px;color:#666;text-align:center;padding-top:12px;">
                You're getting this because you reached out to Spark/Co.<br />
                ${a(unsubscribeUrl, "Unsubscribe")} from these emails.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export const sign = (closing = "Kabir") => p(closing === "Kabir" ? "<strong>Kabir</strong>" : `${closing}<br /><strong>Kabir</strong>`);

// "As a CTO, " or "".
const asRole = (role: string | null) => (role?.trim() ? `As a ${escapeHtml(role.trim())}, ` : "");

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
              button(`${SITE}/blog`, "Read on the blog"),
              sign("Talk soon,"),
            ],
          }
        : {
            subject: "A resource for what you're building",
            preview: "Something useful while you plan your next step.",
            rows: [
              hey,
              p(`Thanks for reaching out about your project. ${asRole(f.role)}you're probably weighing a lot of options right now.`),
              p(`Most of the teams we work with are ${stagePhrase}. We wrote up how we approach it, in case it's useful:`),
              button(`${SITE}/blog`, "Read on the blog"),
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
        preview: "A few numbers worth knowing.",
        rows: [
          hey,
          p(`A few numbers from teams ${stagePhrase}:`),
          p("[TODO: 2–3 benchmark figures with their source, e.g. deploy frequency, time to first release, share of time spent on rework]"),
          p(
            track === "assessment" && summary
              ? "Next to your review, those numbers can tell you which gaps are worth closing first."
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
