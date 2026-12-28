// @ts-nocheck
// SPA-783: the new emails for two invented leads, sent by the test-smtp-email
// function (?template=lead-cadence). The AI parts were written by the AI with
// the request in newTemplates.ts and saved here, so a sample costs no AI call.
import { newEmails, type AiParts } from "./newTemplates.ts";
import { SITE, layout, type Stage, type Track } from "./templates.ts";

const SAMPLES: Record<Track, { name: string; stage: Stage; parts: AiParts }> = {
  // A founder with a live MVP, worried about getting hacked. No two-factor
  // login for admins, deploys by hand, unsure about dependency scans.
  assessment: {
    name: "Maria",
    stage: "mvp",
    parts: {
      issue: "get hacked",
      project: "",
      post: "why_linting_alone_wont_govern_your_ai_agents",
      post_reason: "Their lack of 2FA and uncertainty about dependency scanning directly match the article’s focus on scanning dependencies and protecting high-risk code; the fit is strong.",
      day1: "You mentioned admins don’t use two-factor authentication and you’re not sure whether you scan your dependencies. The article points out that focusing on the roughly 20 % of code that handles authentication and scanning dependencies for known vulnerabilities can dramatically reduce the attack surface. This week you could run a quick dependency scan and enable 2FA on all admin accounts.",
      day4_found: "Your admin accounts lack two-factor authentication and you don’t consistently scan dependencies for known vulnerabilities.",
      day4: "The shortcuts that got your MVP live – no tests and manual deployments – also leave you exposed to security slips, because every change can introduce an unchecked vulnerability. The first thing worth fixing is automating your deployment pipeline with a step that runs a dependency scan and enforces 2FA for admin actions.",
      day8: "Start by setting up automated dependency scanning so you can quickly identify and patch known security issues.",
      day14: "Rentscape’s manual handoffs mirror your current hand-by-hand deployment process.",
      day21: "The biggest risk right now is that admin access isn’t protected by two-factor authentication and your codebase isn’t screened for vulnerable libraries.",
    },
  },
  // A founder building a booking app for physiotherapy clinics.
  landing: {
    name: "Tom",
    stage: "building",
    parts: {
      issue: "",
      project: "a booking app for physiotherapy clinics",
      post: "why_linting_alone_wont_govern_your_ai_agents",
      post_reason: "They are a founder in the building stage creating a healthcare booking app that handles patient data, so focusing on high-risk code areas and security aligns closely with the article’s advice.",
      day1: "Since your app will store patient notes and manage appointment data, the code that handles authentication, scheduling and note storage is the most sensitive. The article suggests focusing on the roughly 20 % of your codebase that deals with real risk—like auth and patient data—and giving it a deeper review before you ship. This week you could run a quick audit of those modules and tighten any validation or access checks.",
      day4_found: "",
      day4: "In a scheduling and notes app, that gap often appears as a polished UI that never gets tested with real clinic workflows. The quickest way to break that cycle is to ship a tiny end-to-end flow—one clinic books an appointment, receives the reminder, and you verify the note is stored—so you can validate core assumptions right away.",
      day8: "Getting a minimal booking screen and reminder flow into a real clinic’s hands early lets you spot workflow gaps and privacy concerns before you invest in the full notes feature.",
      day14: "Like Pursuit’s gym app, you’re creating a mobile solution that lets health providers deliver structured services—appointments and follow-up notes—to keep users engaged.",
      day21: "We’d start by reviewing how patient data and appointment information are stored and accessed, because secure handling of health information is critical from day one. Ensuring that the data model and API permissions are solid will prevent costly rework once clinics start using the system.",
    },
  },
};

export const isTrack = (value: string): value is Track => value in SAMPLES;

export function sampleEmails(track: Track, highlight = false): { step: string; subject: string; html: string }[] {
  const { name, stage, parts } = SAMPLES[track];
  return newEmails(track, name, stage, parts, highlight).map((email) => ({
    step: email.label,
    subject: `${email.subject} [Sample ${email.label}, ${track}]`,
    html: layout(email.subject, email.subject, email.rows, `${SITE}/unsubscribe`),
  }));
}
