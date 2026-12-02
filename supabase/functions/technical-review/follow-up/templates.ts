// Drafts Kabir can forward to a technical-review lead. One template per
// role × stage. Tokens:
//   {{firstName}}   given name ("David Mattox" → David)
//   {{#company}}…{{/company}}   dropped when they left company blank
//   {{company}}     company name, only inside a company block
//   {{#world}}…{{/world}}       dropped when we couldn't tell what they do
//   {{world}}       short phrase for "the world of ___", only inside a world block
//   {{bookingUrl}}

export const FOLLOW_UP_TO = "kabir@buildwithspark.co";

export const FOLLOW_UP_ROLES = ["founder", "cto", "product", "operations", "other"] as const;
export const FOLLOW_UP_STAGES = ["idea", "building", "mvp", "scaling"] as const;

export type FollowUpRole = (typeof FOLLOW_UP_ROLES)[number];
export type FollowUpStage = (typeof FOLLOW_UP_STAGES)[number];

const OPENING = `Hey {{firstName}},

I noticed that you tried out our technical assessment, and was wondering if there were any specific concerns you needed help with.`;

const CLOSING = `Would love to chat and see how I can help{{#world}}, or at the least learn a bit more about the world of {{world}}{{/world}}. Here's a link if you'd like to book a call:

{{bookingUrl}}

Thanks,
Kabir`;

const draft = (middle: string) => `${OPENING}\n\n${middle}\n\n${CLOSING}`;

export const FOLLOW_UP_TEMPLATES: Record<`${FollowUpRole}:${FollowUpStage}`, string> = {
  "founder:idea": draft(
    "I see you put down that you're the founder{{#company}} over at {{company}}{{/company}}, so I'm sure you're juggling a lot while this is still an idea.",
  ),
  "founder:building": draft(
    "I see you put down that you're the founder{{#company}} over at {{company}}{{/company}}, so I'm sure you're juggling a lot on top of being in software building mode.",
  ),
  "founder:mvp": draft(
    "I see you put down that you're the founder{{#company}} over at {{company}}{{/company}}, so I'm sure you're juggling a lot on top of an MVP that's already with early users.",
  ),
  "founder:scaling": draft(
    "I see you put down that you're the founder{{#company}} over at {{company}}{{/company}}, so I'm sure you're juggling a lot on top of scaling the product and the team.",
  ),

  "cto:idea": draft(
    "I see you put down that you're the CTO{{#company}} over at {{company}}{{/company}}, so the technical call on an idea that hasn't been built yet is probably sitting with you.",
  ),
  "cto:building": draft(
    "I see you put down that you're the CTO{{#company}} over at {{company}}{{/company}}, so I'm sure the build itself is landing on your plate while everything else is still moving.",
  ),
  "cto:mvp": draft(
    "I see you put down that you're the CTO{{#company}} over at {{company}}{{/company}}, so you're the one living with whatever the MVP does once early users are on it.",
  ),
  "cto:scaling": draft(
    "I see you put down that you're the CTO{{#company}} over at {{company}}{{/company}}, so growth, reliability, and the team are probably all on you at once.",
  ),

  "product:idea": draft(
    "I see you put down that you're on the product side{{#company}} over at {{company}}{{/company}}, so you're the one shaping what this should be before anyone builds it.",
  ),
  "product:building": draft(
    "I see you put down that you're on the product side{{#company}} over at {{company}}{{/company}}, so you're probably holding the scope together while the build is underway.",
  ),
  "product:mvp": draft(
    "I see you put down that you're on the product side{{#company}} over at {{company}}{{/company}}, so you're the one watching what early users actually do with the MVP.",
  ),
  "product:scaling": draft(
    "I see you put down that you're on the product side{{#company}} over at {{company}}{{/company}}, so you're balancing what to build next while usage is already growing.",
  ),

  "operations:idea": draft(
    "I see you put down that you're in operations{{#company}} over at {{company}}{{/company}}, so you're probably already thinking about how this runs once it exists.",
  ),
  "operations:building": draft(
    "I see you put down that you're in operations{{#company}} over at {{company}}{{/company}}, so you're likely planning how the product will actually run while it's still being built.",
  ),
  "operations:mvp": draft(
    "I see you put down that you're in operations{{#company}} over at {{company}}{{/company}}, so the day-to-day of an MVP with early users is probably already on you.",
  ),
  "operations:scaling": draft(
    "I see you put down that you're in operations{{#company}} over at {{company}}{{/company}}, so keeping things steady while usage grows is likely the job in front of you.",
  ),

  "other:idea": draft(
    "I see you started the assessment{{#company}} at {{company}}{{/company}} while the product is still an idea, so I wanted to reach out directly.",
  ),
  "other:building": draft(
    "I see you started the assessment{{#company}} at {{company}}{{/company}} while the product is in software building mode, so I wanted to reach out directly.",
  ),
  "other:mvp": draft(
    "I see you started the assessment{{#company}} at {{company}}{{/company}} while an MVP is already with early users, so I wanted to reach out directly.",
  ),
  "other:scaling": draft(
    "I see you started the assessment{{#company}} at {{company}}{{/company}} while the product is scaling, so I wanted to reach out directly.",
  ),
};

export function isFollowUpRole(role: unknown): role is FollowUpRole {
  return typeof role === "string" && (FOLLOW_UP_ROLES as readonly string[]).includes(role);
}

export function isFollowUpStage(stage: unknown): stage is FollowUpStage {
  return typeof stage === "string" && (FOLLOW_UP_STAGES as readonly string[]).includes(stage);
}

export function followUpSubject(leadEmail: string): string {
  return `New Technical Review Lead: ${leadEmail}`;
}

const NAME_TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "prof", "mx"]);

// When the model is off or returns something that isn't a given name.
export function fallbackFirstName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  const withoutTitles = parts.filter((part) => !NAME_TITLES.has(part.replace(/\./g, "").toLowerCase()));
  const name = (withoutTitles[0] ?? parts[0] ?? "there").replace(/[.,]+$/g, "");
  if (name === name.toLowerCase()) return name.charAt(0).toUpperCase() + name.slice(1);
  return name;
}

export function acceptFirstName(full: string, candidate: unknown): string {
  const fallback = fallbackFirstName(full);
  if (typeof candidate !== "string") return fallback;
  const cleaned = candidate.trim().replace(/[.,]+$/g, "");
  if (!cleaned || cleaned.length > 40 || /@|\d/.test(cleaned)) return fallback;
  const typed = full.trim();
  if (!typed.toLowerCase().includes(cleaned.toLowerCase())) return fallback;
  if (cleaned.toLowerCase() === typed.toLowerCase() && typed.includes(" ")) return fallback;
  return cleaned;
}

export type FollowUpFields = {
  firstName: string;
  company?: string | null;
  world?: string | null;
  bookingUrl: string;
};

// Fills one template. Company and world blocks disappear when that fact is missing,
// and the sentences around them still read cleanly.
export function renderFollowUp(role: FollowUpRole, stage: FollowUpStage, fields: FollowUpFields): string {
  const company = fields.company?.trim() ?? "";
  const world = fields.world?.trim() ?? "";
  let text = FOLLOW_UP_TEMPLATES[`${role}:${stage}`];

  text = text.replace(/\{\{#company\}\}([\s\S]*?)\{\{\/company\}\}/g, (_match, inner: string) =>
    company ? inner.replaceAll("{{company}}", company) : "",
  );
  text = text.replace(/\{\{#world\}\}([\s\S]*?)\{\{\/world\}\}/g, (_match, inner: string) =>
    world ? inner.replaceAll("{{world}}", world) : "",
  );
  text = text.replaceAll("{{firstName}}", fields.firstName.trim()).replaceAll("{{bookingUrl}}", fields.bookingUrl);
  text = text.replace(/[ \t]{2,}/g, " ");
  text = text.replace(/[ \t]+\n/g, "\n");
  return `${text.trim()}\n`;
}

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// Plain draft, in paragraphs, so it can be copied out of the inbox and sent on.
export function followUpHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.55;color:#1a1a1a;">${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`,
    )
    .join("");
}
