// @ts-nocheck
// SPA-783: the new templates (docs/LEAD_EMAIL_TEMPLATES.md) and the request
// that writes their AI parts. Used by the preview for a real lead (preview.ts)
// and by the samples of the test-smtp-email function.
import {
  BENCHMARKS,
  BLOG_POSTS,
  BODY_FONT,
  BOOKING_URL,
  SITE,
  STAGE_PROBLEM,
  STORIES,
  a,
  benchmarkIntro,
  blogPost,
  button,
  escapeHtml,
  list,
  p,
  postUrl,
  sign,
  type Stage,
  type Track,
} from "./templates.ts";

const STAGE_PHRASE: Record<Stage, string> = {
  idea: "turning an idea into a first version",
  building: "getting a product into users' hands",
  mvp: "making an MVP hold up as it grows",
  scaling: "keeping a growing system reliable",
};

export type AiParts = {
  issue: string;
  project: string;
  post: string;
  // Why that post, for the reviewer. Not in any email.
  post_reason: string;
  day1: string;
  day4_found: string;
  day4: string;
  day8: string;
  day14: string;
  day21: string;
};

// Day 1's text leads into the article, which is linked right after it.
const DAY1 =
  'day1: 2–3 sentences that connect their situation to the article you picked. Start from something specific to them (their worry, an answer, their stage, role or project), then give one point the article actually makes and how they could apply it this week. Only use points listed for that article. Don\'t name or describe their situation as being about AI agents unless the facts say so: take the principle behind the point and apply it to what they have. If the fit is loose, keep the link modest instead of forcing it. End with the tip: no title, no link, no URL and no sentence pointing to the article. The template adds "We wrote more about this here:" and the link right after.';

// In the order the AI writes them: the article is picked before the Day 1 text
// that leads into it.
const AI_FIELDS = ["issue", "project", "post", "post_reason", "day1", "day4_found", "day4", "day8", "day14", "day21"];

export function aiPartsRequest(track: Track, facts: Record<string, unknown>, stage: Stage) {
  const story = STORIES[stage];
  const assessment = track === "assessment";
  const instructions = assessment
    ? `- issue: pick the ONE worry from "worries" that is most relevant given their answers. Return it exactly as written in the list.
- project: "" (not used).
- post: the slug of the ONE article below most useful to them, going by the worry you picked and their answers first, then their stage and role.
- post_reason: one sentence for our own review: which of their answers, stage or role made you pick it, and how close the fit is.
- ${DAY1}
- day4_found: 1–2 sentences. The main gap their answers point to, written to them ("your …"), plain and specific, no scores.
- day4: 2–3 sentences. Comes right after this paragraph, already in the email (don't restate it): "${STAGE_PROBLEM[stage]}" Say how that problem connects to the worry you picked, and the first thing worth fixing.
- day8: 1–2 sentences. Comes right after these points, already in the email (don't restate them): "${BENCHMARKS[stage].join(" ")}" Say which of the gaps in their answers is most worth closing first. Don't write any number.
- day14: 1 sentence. Follows this customer story: "${story.story}" Say which part of the story is like their situation. Claim only what the story says: no result or benefit it doesn't mention.
- day21: 1–2 sentences. The most important gap in their answers, tied to the worry you picked. The invitation to a call comes right after, so don't mention a call or talking.`
    : `- issue: "" (not used).
- project: a short noun phrase summarizing their project from the description, to complete "Thanks for reaching out about …" (e.g. "a booking app for physiotherapy clinics"). No period. If there's no description, exactly "your project".
- post: the slug of the ONE article below most useful to them, going by their stage and role first, then their project.
- post_reason: one sentence for our own review: what in their stage, role or project made you pick it, and how close the fit is.
- ${DAY1}
- day4_found: "" (not used).
- day4: 2–3 sentences. Comes right after this paragraph, already in the email (don't restate it): "${STAGE_PROBLEM[stage]}" Say how that problem tends to show up in a project like theirs, and the first thing worth checking.
- day8: 1–2 sentences. Comes right after these points, already in the email (don't restate them): "${BENCHMARKS[stage].join(" ")}" Say what they mean for a project like theirs. Don't write any number.
- day14: 1 sentence. Follows this customer story: "${story.story}" Say which part of the story is like their project. Claim only what the story says: no result or benefit it doesn't mention.
- day21: 1–2 sentences. The first thing we'd want to look at in their project and why, so a call has a clear starting point. The invitation to a call comes right after, so don't mention a call or talking.`;

  return {
    prompt: `You write short parts of nurture emails from Kabir, founder of Spark/Co, a software studio, to a lead who hasn't booked a call yet. Each part is dropped into a fixed template.

Rules: write to the lead ("you", "your"), in plain English, warm and specific to what we know about them. No greeting, no sign-off, no sales language, no scores, no made-up facts or figures. Don't repeat the template's fixed text.

What we know about the lead:
${JSON.stringify(facts, null, 2)}

Write these fields:
${instructions}

Articles for the Day 1 email:
${BLOG_POSTS.map((post) => `- ${post.slug}: "${post.title}". ${post.covers}`).join("\n")}`,
    spec: {
      name: "cadence_preview_parts",
      schema: {
        type: "object",
        additionalProperties: false,
        required: AI_FIELDS,
        properties: Object.fromEntries(
          AI_FIELDS.map((k) => [k, k === "post" ? { type: "string", enum: BLOG_POSTS.map((post) => post.slug) } : { type: "string" }]),
        ),
      },
    },
  };
}

// An AI part, marked so a reviewer sees what was generated (`highlight`). A
// lead gets it as a normal paragraph.
const markedAi = (text: string) =>
  `<div style="margin:0 0 12px;padding:8px 10px;background:#fff6d6;border-left:3px solid #f5b400;font-family:${BODY_FONT};font-size:15px;line-height:23px;color:#1a1a1a;"><span style="font-size:11px;font-weight:bold;color:#a07400;">AI</span><br />${escapeHtml(text)}</div>`;

// The template links the article itself. If the AI adds its own closing line or
// a URL anyway (it has made one up), it's dropped.
const withoutLink = (text: string) =>
  text.replace(/\s*We wrote more about this here[\s\S]*$/i, "").replace(/\s*\(?https?:\/\/\S+/gi, "").trim();

export function newEmails(track: Track, name: string, stage: Stage, parts: AiParts, highlight = false) {
  const ai = (text: string) => (highlight ? markedAi(text) : p(escapeHtml(text)));
  const hey = p(`Hey ${escapeHtml(name)},`);
  const story = STORIES[stage];
  const issue = escapeHtml(parts.issue);
  const project = escapeHtml(parts.project);
  // The AI's pick from BLOG_POSTS (an unknown slug gets the default post).
  const post = blogPost(parts.post);
  const resource = p(`We wrote more about this here: ${a(postUrl(post), post.title)}`);
  const cases = p(`There are a few more on our site: ${a(`${SITE}/case-studies`, "case studies")}.`);
  const fixedCall = (text: string) => p(text);
  if (track === "assessment") {
    return [
      {
        label: "Day 1",
        subject: `About your worry that your app will ${parts.issue}`,
        rows: [
          hey,
          p(`Thanks for taking the Spark assessment. You told us you're worried your app will ${issue}, and that's one of the most common worries we hear.`),
          ai(withoutLink(parts.day1)),
          resource,
          sign("Talk soon,"),
        ],
      },
      {
        label: "Day 4",
        subject: "The problem we see most at your stage",
        rows: [hey, ai(parts.day4_found), p(STAGE_PROBLEM[stage]), ai(parts.day4), sign()],
      },
      {
        label: "Day 8",
        subject: "How teams like yours compare",
        rows: [hey, p(benchmarkIntro(STAGE_PHRASE[stage])), list(BENCHMARKS[stage]), ai(parts.day8), sign()],
      },
      {
        label: "Day 14",
        subject: `How ${story.client} got there`,
        rows: [hey, p("A short story that might sound familiar."), p(escapeHtml(story.story)), ai(parts.day14), cases, sign()],
      },
      {
        label: "Day 21",
        subject: "Want to go through your assessment together?",
        rows: [
          hey,
          ai(parts.day21),
          fixedCall(
            "If you'd like, we can go through it together in a 30-minute call: what it found, what to fix first, and whether we're the right people to help. No pitch deck, no commitment. If we're not a fit, I'll tell you.",
          ),
          button(BOOKING_URL, "Book a call"),
          sign("Talk soon,"),
        ],
      },
    ];
  }
  return [
    {
      label: "Day 1",
      subject: "A resource for what you're building",
      rows: [hey, p(`Thanks for reaching out about ${project}.`), ai(withoutLink(parts.day1)), resource, sign("Talk soon,")],
    },
    {
      label: "Day 4",
      subject: "The problem we see most at your stage",
      rows: [
        hey,
        p(STAGE_PROBLEM[stage]),
        ai(parts.day4),
        p(`If you'd like a structured look at where you stand, our free assessment takes about 10 minutes: ${a(`${SITE}/assessment`, "take the assessment")}`),
        sign(),
      ],
    },
    {
      label: "Day 8",
      subject: "How teams like yours compare",
      rows: [hey, p(benchmarkIntro(STAGE_PHRASE[stage])), list(BENCHMARKS[stage]), ai(parts.day8), sign()],
    },
    {
      label: "Day 14",
      subject: `How ${story.client} got there`,
      rows: [hey, p("A short story that might sound familiar."), p(escapeHtml(story.story)), ai(parts.day14), cases, sign()],
    },
    {
      label: "Day 21",
      subject: "Want a second pair of eyes?",
      rows: [
        hey,
        ai(parts.day21),
        fixedCall(
          "If you'd like to talk it through, I'm happy to. In a 30-minute call we'll look at where you are and what a sensible next step would be. No pitch deck, no commitment. If we're not a fit, I'll tell you.",
        ),
        button(BOOKING_URL, "Book a call"),
        sign("Talk soon,"),
      ],
    },
  ];
}

