// Drafts Kabir can forward to a technical-review lead. One template per
// role × stage. Tokens:
//   {{firstName}}   given name ("David Mattox" → David)
//   {{#company}}…{{/company}}   dropped when they left company blank
//   {{company}}     company name, only inside a company block
//   {{#world}}…{{/world}}       dropped unless the company was identified for certain
//   {{world}}       "the problems you're tackling in ___", only inside a world block
//   {{bookingUrl}}

export const FOLLOW_UP_TO = "kabir@buildwithspark.co";

export const FOLLOW_UP_ROLES = ["founder", "cto", "product", "operations", "other"] as const;
export const FOLLOW_UP_STAGES = ["idea", "building", "mvp", "scaling"] as const;

export type FollowUpRole = (typeof FOLLOW_UP_ROLES)[number];
export type FollowUpStage = (typeof FOLLOW_UP_STAGES)[number];

const OPENING = `Hey {{firstName}},

I saw you tried out our technical assessment, and wanted to see if there's anything specific I can help with.`;

const CLOSING = `If you're open to a 30-minute chat, I'd love to hear more about what you're building{{#company}} over at {{company}}{{/company}}{{#world}} and the problems you're tackling in {{world}}{{/world}}. Here's a link to grab a time:

{{bookingUrl}}

Thanks,
Kabir`;

const draft = (middle: string) => `${OPENING}\n\n${middle}\n\n${CLOSING}`;

export const FOLLOW_UP_TEMPLATES: Record<`${FollowUpRole}:${FollowUpStage}`, string> = {
  "founder:idea": draft(
    "An idea is a tricky spot. It's easy to spend a lot of time on a plan that hasn't met a real user, or to start building before you know what has to be true for it to work.",
  ),
  "founder:building": draft(
    "Pre-MVP is a tricky spot. It's easy to sink a lot of time and money into building the wrong things, or to get stuck figuring out if it'll work with real users.",
  ),
  "founder:mvp": draft(
    "An MVP with early users is a tricky spot. It's easy to keep building for the handful of people already on it, or to miss the few things that would make the next ones stay.",
  ),
  "founder:scaling": draft(
    "Scaling is a tricky spot. It's easy to chase growth while the product starts to strain, or to hire and spend ahead of what the system can actually handle.",
  ),

  "cto:idea": draft(
    "An idea is a tricky spot for a technical lead. It's easy to lock in an architecture before the product is real, or to hold off so long that the build never gets started.",
  ),
  "cto:building": draft(
    "Pre-MVP is a tricky spot for a technical lead. It's easy to sink a lot of time into the build itself, or to get stuck deciding what has to be solid before anyone uses it.",
  ),
  "cto:mvp": draft(
    "An MVP with early users is a tricky spot for a technical lead. It's easy to patch whatever just broke, or to put off the parts that won't hold once more people show up.",
  ),
  "cto:scaling": draft(
    "Scaling is a tricky spot for a technical lead. It's easy to grow usage faster than the system can hold, or to spend the team's time on features while reliability falls behind.",
  ),

  "product:idea": draft(
    "An idea is a tricky spot on the product side. It's easy to keep refining the concept, or to commit to a scope before you know which part anyone actually wants.",
  ),
  "product:building": draft(
    "Pre-MVP is a tricky spot on the product side. It's easy to keep the scope wide, or to get stuck choosing what to cut before anyone is using it.",
  ),
  "product:mvp": draft(
    "An MVP with early users is a tricky spot on the product side. It's easy to chase every request that comes in, or to miss the few gaps that decide whether the next users stay.",
  ),
  "product:scaling": draft(
    "Scaling is a tricky spot on the product side. It's easy to add surface area while the core experience gets harder to change, or to plan the roadmap around growth you can't yet support.",
  ),

  "operations:idea": draft(
    "An idea is a tricky spot in operations. It's easy to design a process for a product that doesn't exist yet, or to wait on the build before you know what will actually need to run.",
  ),
  "operations:building": draft(
    "Pre-MVP is a tricky spot in operations. It's easy to plan how the product will run before anyone is using it, or to get stuck waiting on the build before any of that can be tested.",
  ),
  "operations:mvp": draft(
    "An MVP with early users is a tricky spot in operations. It's easy to run everything by hand for the first few customers, or to get stuck when that stops working for the next ones.",
  ),
  "operations:scaling": draft(
    "Scaling is a tricky spot in operations. It's easy to keep the current process in place while volume outgrows it, or to add steps that slow the team down.",
  ),

  "other:idea": draft(
    "An idea is a tricky spot. It's easy to spend a lot of time shaping something that hasn't been tested, or to start building before you know what has to be true for it to work.",
  ),
  "other:building": draft(
    "Pre-MVP is a tricky spot. It's easy to sink a lot of time and money into building the wrong things, or to get stuck figuring out if it'll work with real users.",
  ),
  "other:mvp": draft(
    "An MVP with early users is a tricky spot. It's easy to keep reacting to the people already on it, or to miss what would make the next ones stay.",
  ),
  "other:scaling": draft(
    "Scaling is a tricky spot. It's easy to grow faster than the product can hold, or to sink time into new work while the basics start to slip.",
  ),
};

export function isFollowUpRole(role: unknown): role is FollowUpRole {
  return typeof role === "string" && (FOLLOW_UP_ROLES as readonly string[]).includes(role);
}

export function isFollowUpStage(stage: unknown): stage is FollowUpStage {
  return typeof stage === "string" && (FOLLOW_UP_STAGES as readonly string[]).includes(stage);
}

// The subject Kabir can send on. Company is the name they typed; left off when blank.
export function followUpSubject(company?: string | null): string {
  const name = company?.trim();
  if (!name) return "Your technical assessment";
  return `Your technical assessment – ${name}`;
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
  text = text
    .replaceAll("{{firstName}}", fields.firstName.trim())
    .replaceAll("{{bookingUrl}}", fields.bookingUrl.trim().replace(/^https?:\/\//, ""));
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
