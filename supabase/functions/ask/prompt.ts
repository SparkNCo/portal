// The global query's prompt (SPA-582): a client's question answered only
// from that client's stored documents, test cases and issues. Two kinds of
// context:
//   - sources: the documents, tests and issues whose text matches the
//     question (portal.embeddings, each object's best chunk), numbered;
//   - the ticket list: every ticket fetched live from the ticket system, one
//     line each (status, cycle, priority, assignee, due date), for questions
//     about the tickets as a whole ("what's in the current cycle?").
// This file decides what's relevant and how it's written into the prompt.
// No imports, so the unit tests load it directly (tests/unit/ask.spec.ts).

// gte-small scores unrelated text around 0.8 (see issues' SIMILARITY_THRESHOLD),
// so anything below this isn't worth showing the AI. When nothing reaches it,
// the answer is "not found" without calling the AI at all.
export const MIN_SIMILARITY = 0.8;
export const MAX_SOURCES = 10;
// Per source, as the ticket asks: enough context without flooding the prompt.
export const MAX_CONTENT_CHARS = 2000;
export const MAX_QUESTION_LENGTH = 500;
// Lines in the ticket list: enough for a client's open work and recent
// history without flooding the prompt (~25 tokens each).
export const MAX_TICKET_ROWS = 150;
// Tickets the answer can list as sources from the ticket list: a whole
// release's worth ("which tickets are in release 2.0?").
export const MAX_CITED_TICKETS = 30;
// Earlier questions and answers sent along with a follow-up, newest last.
export const MAX_HISTORY_TURNS = 3;
const MAX_HISTORY_ANSWER_CHARS = 1500;
const MAX_TICKET_TITLE_CHARS = 90;

export type SourceType = "document" | "test" | "issue";

export type Source = {
  type: SourceType;
  // What the source is called in the prompt and on screen: the issue's
  // identifier (SPA-456), the document's id, the test case's id.
  ref: string;
  title: string;
  createdAt: string | null;
  // Issues only.
  dueDate?: string | null;
  status?: string | null;
  content: string;
  similarity: number;
};

// Sources worth answering from: above MIN_SIMILARITY, best first, at most
// MAX_SOURCES. Empty means "not found".
export function relevantSources<T extends { similarity: number }>(matches: T[]): T[] {
  return matches
    .filter((m) => m.similarity >= MIN_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, MAX_SOURCES);
}

// Ticket codes in the question ("SPA-582", "spa-582"), uppercased, no
// repeats, at most MAX_SOURCES. Embeddings can't find a code (it isn't in the
// embedded text, and "SPA-582" and "SPA-583" embed almost the same), so these
// are looked up exactly by identifier instead.
const ISSUE_CODE = /\b[A-Za-z][A-Za-z0-9]{1,9}-\d{1,6}\b/g;

export function issueCodesIn(question: string): string[] {
  return ticketCodesIn(question).slice(0, MAX_SOURCES);
}

// Every ticket code in a text, uppercased, no repeats, in order. The AI
// sometimes writes "SPA‑651" with a non-breaking hyphen (U+2011) or a dash:
// read as "SPA-651".
export function ticketCodesIn(text: string): string[] {
  const plain = text.replace(/[\u2010-\u2015\u2212]/g, "-");
  return [...new Set((plain.match(ISSUE_CODE) ?? []).map((code) => code.toUpperCase()))];
}

// Tickets named by their code come first (they're exactly what was asked
// for), then the similarity matches, without the same object twice.
export function withExactMatches<T>(exact: T[], similar: T[], key: (match: T) => string): T[] {
  const seen = new Set(exact.map(key));
  return [...exact, ...similar.filter((m) => !seen.has(key(m)))].slice(0, MAX_SOURCES);
}

const LABEL: Record<SourceType, string> = { document: "Document", test: "Test case", issue: "Issue" };

function day(iso: string | null | undefined): string | null {
  return iso ? iso.slice(0, 10) : null;
}

// "Issue SPA-456: Login with SSO. Created 2020-02-02. Due 2021-03-03. Backlog"
export function sourceHeading(source: Source): string {
  const parts = [`${LABEL[source.type]} ${source.ref}: ${source.title}.`];
  const created = day(source.createdAt);
  if (created) parts.push(`Created ${created}.`);
  const due = day(source.dueDate);
  if (due) parts.push(`Due ${due}.`);
  if (source.status) parts.push(source.status);
  return parts.join(" ");
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_CONTENT_CHARS ? `${trimmed.slice(0, MAX_CONTENT_CHARS)}…` : trimmed;
}

// ── The ticket list ─────────────────────────────────────────────────────────

export type TicketRow = {
  id: string;
  // SPA-123
  code: string;
  title: string;
  status: string | null;
  cycle: { number: number | null; name: string | null; startsAt: string | null; endsAt: string | null; isActive: boolean } | null;
  priority: string | null;
  assignee: string | null;
  dueDate: string | null;
  kind: "bug" | "feature" | null;
  // Done, approved, canceled…: kept, but after the open work.
  closed: boolean;
  updatedAt: string | null;
  // The milestone it's in; a release when its name starts with a number.
  milestone?: { name: string; targetDate: string | null } | null;
};

// Issues the live ticket list also has (SPA-651): the list is current, the
// search index isn't (synced daily), so an indexed issue could say
// "Development" when it's in QA by now. Their status becomes the live one.
// For questions about statuses ("which of those are in QA?") they're left out
// of the numbered information altogether: the answer, and the cards under
// it, then come from the live list alone. A follow-up looks up every ticket
// the last answer named by code, so otherwise all of them came back as
// numbered sources and their cards showed again, stale statuses included.
export function withLiveTickets<S extends Pick<Source, "type" | "ref" | "status">>(
  sources: S[],
  tickets: Pick<TicketRow, "code" | "status">[],
  aboutStatus: boolean,
): S[] {
  const live = new Map(tickets.map((t) => [t.code.toUpperCase(), t]));
  return sources.flatMap((source) => {
    const row = source.type === "issue" ? live.get(source.ref.toUpperCase()) : undefined;
    if (!row) return [source];
    return aboutStatus ? [] : [{ ...source, status: row.status }];
  });
}

// A release card: its number and date, as Monitor shows them.
export type ReleaseInfo = { number: string; targetDate: string | null; total: number; closed: number };

const cycleName = (cycle: NonNullable<TicketRow["cycle"]>) =>
  cycle.number != null ? `Cycle ${cycle.number}` : (cycle.name ?? "a cycle");

const time = (iso: string | null) => (iso ? new Date(iso).getTime() || 0 : 0);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12-15" → "Dec 15, 2026": how dates are written in the answer.
export function longDay(iso: string | null | undefined): string | null {
  const [year, month, date] = (day(iso) ?? "").split("-").map(Number);
  return year && month && date ? `${MONTHS[month - 1]} ${date}, ${year}` : null;
}

// ── Releases ────────────────────────────────────────────────────────────────

// "2.1: MCP Auth" → "2.1". Same rule as the release cards (lib/releases.ts).
export function releaseNumber(title: string | null | undefined): string | null {
  return /^\s*(\d+(?:\.\d+){1,3})(?!\.?\w)/.exec(title ?? "")?.[1] ?? null;
}

// The release cards, by number: the latest of their milestones' dates counts.
export function releasesOf(milestones: { name: string; targetDate: string | null; total: number; closed: number }[]): Map<string, ReleaseInfo> {
  const releases = new Map<string, ReleaseInfo>();
  for (const m of milestones) {
    const number = releaseNumber(m.name);
    if (!number) {
      continue;
    }
    const release = releases.get(number) ?? { number, targetDate: null, total: 0, closed: 0 };
    const date = day(m.targetDate);
    releases.set(number, {
      number,
      targetDate: (date ?? "") > (release.targetDate ?? "") ? date : release.targetDate,
      total: release.total + m.total,
      closed: release.closed + m.closed,
    });
  }
  return releases;
}

const CANCELED = new Set(["canceled", "cancelled", "duplicate"]);

// When a ticket reaches production, as far as its dates say: its release's
// date, else its due date, else the end of its cycle. Worked out here, not by
// the AI. No deployment is recorded, so a finished ticket has no date of its
// own: only its release's.
export function productionEstimate(row: TicketRow, releases: Map<string, ReleaseInfo>, today: string): string {
  if (CANCELED.has((row.status ?? "").toLowerCase())) {
    return "won't reach production (closed without being done)";
  }
  const number = releaseNumber(row.milestone?.name);
  const release = number ? `Release ${number}` : null;
  const releaseDate = number ? (releases.get(number)?.targetDate ?? day(row.milestone?.targetDate)) : null;
  if (release && releaseDate) {
    return datedReleaseEstimate(release, releaseDate, row.closed, today);
  }
  const inRelease = release ? `; in ${release}, which has no date` : "";
  if (row.closed) {
    return `finished, no release date${inRelease}`;
  }
  return openTicketEstimate(row, today, inRelease);
}

// In a release with a date: that date, or late if it's past and still open.
function datedReleaseEstimate(release: string, releaseDate: string, closed: boolean, today: string): string {
  if (releaseDate >= today) {
    return closed
      ? `${longDay(releaseDate)} (${release}; the work is finished, it goes out with that release)`
      : `${longDay(releaseDate)} (${release})`;
  }
  return closed
    ? `finished, in ${release}, planned for ${longDay(releaseDate)} (already past)`
    : `late: ${release} was planned for ${longDay(releaseDate)} and this is still open; no new date`;
}

// Open, with no release date: its due date, else the end of its cycle.
function openTicketEstimate(row: TicketRow, today: string, inRelease: string): string {
  const due = day(row.dueDate);
  if (due) {
    return due >= today
      ? `around ${longDay(due)} (its due date${inRelease})`
      : `late: it was due ${longDay(due)} and is still open; no new date${inRelease}`;
  }
  const end = day(row.cycle?.endsAt);
  if (row.cycle && end) {
    return end >= today
      ? `around ${longDay(end)} (estimated from the end of ${cycleName(row.cycle)}${inRelease})`
      : `late: ${cycleName(row.cycle)} ended ${longDay(end)} and this is still open; no new date${inRelease}`;
  }
  return `no date yet${inRelease}`;
}


// Release numbers a question names: "release 2.0", "2.1", "v2.0" (a period
// ending the sentence is fine).
export function releaseNumbersIn(text: string): string[] {
  return [...new Set([...text.matchAll(/(?<![\w.])v?(\d+(?:\.\d+){1,3})(?!\w|\.\d)/gi)].map((m) => m[1]!))];
}

function ticketRank(row: TicketRow, asked: Set<string>): number {
  if (asked.size > 0 && asked.has(releaseNumber(row.milestone?.name) ?? "")) {
    return -1;
  }
  if (row.closed) {
    return 2;
  }
  return row.cycle?.isActive ? 0 : 1;
}

// The tickets the list shows, at most MAX_TICKET_ROWS: those in a release
// `question` names first (so "which tickets are in release 2.0?" sees all of
// them, finished ones included), then the current cycle's open work, the
// other open work and the closed tickets, each last updated first.
export function orderTickets(rows: TicketRow[], question = ""): TicketRow[] {
  const asked = new Set(releaseNumbersIn(question));
  const rank = (row: TicketRow) => ticketRank(row, asked);
  return [...rows]
    .sort((a, b) => rank(a) - rank(b) || time(b.updatedAt) - time(a.updatedAt))
    .slice(0, MAX_TICKET_ROWS);
}


export function cycleCalendar(rows: TicketRow[], now = Date.now()): string[] {
  const byName = new Map<string, NonNullable<TicketRow["cycle"]>>();
  for (const row of rows) {
    if (row.cycle && !byName.has(cycleName(row.cycle))) byName.set(cycleName(row.cycle), row.cycle);
  }
  return [...byName.entries()]
    .sort(([, a], [, b]) => time(a.startsAt) - time(b.startsAt))
    .map(([name, cycle]) => {
      const start = day(cycle.startsAt);
      const end = day(cycle.endsAt);
      let when = "upcoming";
      if (cycle.isActive) when = "current";
      else if (cycle.endsAt && time(cycle.endsAt) < now) when = "past";
      const dates = start && end ? `${start} to ${end}, ` : "";
      return `${name} (${dates}${when})`;
    });
}


function currentCycles(rows: TicketRow[]): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const cycle = row.cycle;
    if (!cycle?.isActive) continue;
    const name = cycleName(cycle);
    const start = day(cycle.startsAt);
    const end = day(cycle.endsAt);
    seen.set(name, start && end ? `${name} (${start} to ${end})` : name);
  }
  return [...seen.values()];
}

// "Release 2.0", or the milestone's name when it isn't a numbered release.
function milestoneLabel(row: TicketRow): string | null {
  const name = row.milestone?.name?.trim();
  if (!name) {
    return null;
  }
  const number = releaseNumber(name);
  return number ? `Release ${number}` : `milestone "${name}"`;
}

// `releases`: with it, the line ends with its estimated production date.
export function ticketLine(row: TicketRow, releases?: Map<string, ReleaseInfo>, today = ""): string {
  const title = row.title.length > MAX_TICKET_TITLE_CHARS ? `${row.title.slice(0, MAX_TICKET_TITLE_CHARS)}…` : row.title;
  const parts = [row.code, title, row.status ?? "No status"];
  parts.push(row.cycle ? `${cycleName(row.cycle)}${row.cycle.isActive ? " (current)" : ""}` : "No cycle");
  if (row.priority && row.priority !== "No priority") parts.push(row.priority);
  parts.push(row.assignee ?? "Unassigned");
  const due = day(row.dueDate);
  if (due) parts.push(`due ${due}`);
  if (row.kind) parts.push(row.kind);
  const milestone = milestoneLabel(row);
  if (milestone) parts.push(milestone);
  if (releases) parts.push(`production: ${productionEstimate(row, releases, today)}`);
  return parts.join(" · ");
}

// `question`: tickets in a release it names go first (see orderTickets).
export function ticketList(rows: TicketRow[], now = Date.now(), releases?: Map<string, ReleaseInfo>, question = ""): string {
  if (rows.length === 0) return "";
  const ordered = orderTickets(rows, question);
  const cycles = currentCycles(rows);
  const calendar = cycleCalendar(ordered, now);
  const today = new Date(now).toISOString().slice(0, 10);
  const releaseLines = [...(releases?.values() ?? [])].map(
    (r) => `Release ${r.number} (${longDay(r.targetDate) ?? "no date"}, ${r.closed} of ${r.total} tickets finished)`,
  );
  const header = [
    cycles.length ? `Current cycle: ${cycles.join("; ")}` : "No cycle is active right now.",
    ...(calendar.length ? [`Cycles: ${calendar.join("; ")}`] : []),
    ...(releaseLines.length ? [`Releases to production: ${releaseLines.join("; ")}`] : []),
    ordered.length < rows.length ? `Showing ${ordered.length} of ${rows.length} tickets (those in a release the question names, then the current cycle and open work first).` : `${rows.length} tickets.`,
    `Format: code · title · status · cycle · priority · assignee · due date · type · release or milestone${releases ? " · estimated production date" : ""} (a field is left out when the ticket has none)`,
  ];
  return [...header, ...ordered.map((row) => ticketLine(row, releases, today))].join("\n");
}

// ── The answer's language ───────────────────────────────────────────────────
const LANGUAGE_RULE =
  "- Language: always write answer in English, whatever language the question, the project information above or these instructions are in, also when found is false. Quote names, ticket titles, messages and codes as they appear (a title in another language stays as it is), but write everything else in English.";

const STATUS_QUESTION_PATTERNS: RegExp[] = [
  /\bcycles?\b/i, /\bsprints?\b/i, /\bwhen\b/i, /\bdeploy/i, /\brelease/i, /\bship(ped|ping)?\b/i, /\blaunch/i,
  /\bstatus\b/i, /\bpriorit/i, /\bdue\b/i, /\bdeadline/i, /\beta\b/i, /\bdone\b/i, /\bfinish/i, /\bready\b/i,
  /\bprogress\b/i, /\bschedul/i, /\bwho('s| is)? (working|assigned)/i, /\bassign/i,
  /\bproduction\b/i, /\bgo(es|ing)? live\b/i, /\bhow long\b/i,
  // Questions are asked in Spanish too (no \b next to accents).
  /cu[aá]ndo/i, /\bestado\b/i, /producci[oó]n/i, /\bciclo/i, /\bfecha/i, /\bprioridad/i, /\bdespl[ie]/i, /\blist[oa]s?\b/i,
];

// The question with the one before it, when there's a conversation: what a
// short follow-up is about ("and the other one?") comes from there.
export function withLastQuestion(question: string, history: AskTurn[] = []): string {
  const last = history.at(-1)?.question;
  return last ? `${last}\n${question}` : question;
}

// The conversation the page sends with a follow-up, cleaned: only well-formed
// turns, the last MAX_HISTORY_TURNS, each clipped.
export function cleanHistory(value: unknown): AskTurn[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((t) => typeof t?.question === "string" && typeof t?.answer === "string" && t.question.trim())
    .slice(-MAX_HISTORY_TURNS)
    .map((t) => ({
      question: t.question.trim().slice(0, MAX_QUESTION_LENGTH),
      answer: t.answer.trim().slice(0, MAX_HISTORY_ANSWER_CHARS),
    }));
}

export function isTicketStatusQuestion(question: string): boolean {
  return STATUS_QUESTION_PATTERNS.some((pattern) => pattern.test(question));
}

function statusQuestionRules(today: string): string {
  return `
This question is about where some work stands (its status, cycle, priority, dates or who has it). For this kind of question:
- First find the ticket(s) it's about. People name the feature, not its code: match what the question mentions against the ticket titles in the ticket list (and the issues in the numbered information) by meaning, not exact words — e.g. "the SSO feature" matches "Login with SSO", "the query feature" matches "In the dashboard, add a global query". If more than one ticket matches, answer for each, briefly. If none clearly matches, set found to false and say no ticket in this project matches, naming what you looked for.
- Put the ticket's code and title in title (e.g. "SPA-582 — Global query"); for several tickets, name the group instead (e.g. "Release 2.0 — 6 tickets").
- The steps of a ticket, in order: Backlog (not planned yet) → Planning (being defined) → Business Review (waiting for the client to review its requirements) → Development (being built) → QA (built, the team is testing it) → UAT (waiting for the client to test it) → Approved / Done (accepted, finished). Other status names: just say the name.
- Answer as someone on the team explaining it: start with exactly what was asked, then the rest that helps to understand it, all from that ticket's line: its status and what that means, its cycle with the cycle's dates from the "Cycles" line, what's left until production (the steps still ahead), and its estimated production date. Mention the assignee, priority or due date only when asked or when they matter. Don't list fields one by one ("Status: QA. Cycle: 24."): connect them in sentences.
- "When will it be done / deployed / in production?": use the "production:" part of its line, and say where the date comes from (its release, its due date or its cycle). It's an estimate, not a promise: say so. If it says "late" or "no date", say exactly that, with its status. Done or Approved means the work is finished, NOT that it's in production: no deployment is recorded, so never say something is already in production because of its status or because its release's date has passed.
- Never invent a date, cycle, priority, release or person that isn't in the lines above. Today is ${longDay(today)}: you can say how far away a date is, or that it's overdue.`;
}

// How the answer is written: text for where some work stands, points for the rest.
const PROSE_FORMAT = `- In answer, a short text in Markdown, not bullet points: one paragraph of 2 to 5 sentences for one ticket; a paragraph of its own (1 to 3 sentences) for each of 2 or 3 tickets. Only for 4 or more tickets: one sentence that sums them up, then one "- " point per ticket. No heading: the title is shown above it. When found is false, answer is one plain sentence.
- Put in bold (**…**) every value in the text, and nothing else: each status, cycle, release, date, length of time, priority, person and count — e.g. "It's in **QA**, so the team is testing it, as part of **Cycle 24** (**Dec 1, 2026** to **Dec 14, 2026**). After that you test it in **UAT**; it's expected in production around **Dec 18, 2026**, with **Release 2.1**." Don't bold labels, ticket codes or whole sentences. Write dates like "Dec 18, 2026".`;

const POINTS_FORMAT = `- In answer, bullet points in Markdown: each line starts with "- ", one fact per point, 2 to 6 points, each a short sentence. Bold (**…**) only the key value of a point, such as a status, a date or a number. No heading, intro sentence or closing paragraph around the points: the title is shown above them. When found is false, answer is one plain sentence instead, without bullets.`;

// ── The prompt ──────────────────────────────────────────────────────────────

// Each source is numbered ([1], [2]…) so the answer can cite them by number;
// tickets from the ticket list are cited by code.
const projectLabel = (name?: string | null) => (name ?? "").replace(/["\r\n]+/g, " ").trim().slice(0, 100);

// `projectName`: the project the information below belongs to, so a question
// about another one ("how many tickets does Acme have?") is turned away
// instead of answered with this project's data under the other name. The
// data itself is already this project's only (scoped in SQL / by the
// ticket system, and the caller's access checked), so this is about not
// misleading, not about access.
// `history`: the conversation so far, for a follow-up question ("and which
// of those are in QA?"); newest last.
export type AskTurn = { question: string; answer: string };

// The tickets the last answer named, by code.
export function lastAnswerCodes(history: AskTurn[]): string[] {
  const last = history.at(-1)?.answer;
  return last ? ticketCodesIn(last) : [];
}

// A follow-up that narrows down the last answer (SPA-651) sees only the
// tickets that answer named, so the AI can't add others that also match
// (another release's QA tickets): telling it so in the prompt wasn't enough.
// Null when none of them is in the list.
export function narrowToCodes<T extends { code: string }>(tickets: T[], codes: string[]): T[] | null {
  const wanted = new Set(codes.map((c) => c.toUpperCase()));
  const narrowed = tickets.filter((t) => wanted.has(t.code.toUpperCase()));
  return narrowed.length > 0 ? narrowed : null;
}

// "that release", "the release", "ese release"… and what limits a question to
// the tickets just listed ("which of those are in that release?").
const RELEASE_REFERENCE = /\b(that|this|the|same|its|ese|esa|este|esta|el|la|del)\s+(release|versi[oó]n)(?![\wáéíóú])/i;
const LISTED_TICKETS = /\b(those|these|them|esos|esas|estos|estas|ellos)\b/i;
const NAMED_RELEASE = /\breleases?[\s*:]+v?(\d+(?:\.\d+){1,3})/gi;

// Whether a question is about a release as a whole ("what's left before that
// release goes out?"): then it's about all its tickets, even when the last
// answer named only one of them, so it's never narrowed to that one.
export function asksAboutRelease(question: string): boolean {
  return !LISTED_TICKETS.test(question) && (RELEASE_REFERENCE.test(question) || releaseNumbersIn(question).length > 0);
}

// Which release that is: the number the question names, else the one last
// named in the conversation, else the one the last answer's tickets are in.
// Null when there's none, or several to choose from.
export function releaseAskedAbout(question: string, history: AskTurn[], rows: TicketRow[]): string | null {
  const only = (numbers: string[]) => (new Set(numbers).size === 1 ? numbers[0]! : null);
  const inQuestion = releaseNumbersIn(question);
  if (inQuestion.length > 0) {
    return only(inQuestion);
  }
  for (const turn of [...history].reverse()) {
    const named = [...`${turn.question}\n${turn.answer}`.matchAll(NAMED_RELEASE)].map((m) => m[1]!);
    if (named.length > 0) {
      return only(named);
    }
  }
  const listed = narrowToCodes(rows, lastAnswerCodes(history)) ?? [];
  return only(listed.map((row) => releaseNumber(row.milestone?.name)).filter((n): n is string => !!n));
}

// Whether a follow-up is about the tickets the last answer named: decided by
// the AI (a short call of its own), not by the words used, since "and in
// QA?", "how many are done?" or "which of those…" all mean it, and a new
// topic ("who works on billing?") doesn't.
export const SCOPE_SCHEMA = {
  type: "object",
  properties: { narrows: { type: "boolean" } },
  required: ["narrows"],
  additionalProperties: false,
};

export function buildScopePrompt(question: string, history: AskTurn[], codes: string[]): string {
  const last = history.at(-1);
  return `Someone is asking an assistant about a software project's tickets, in a conversation.

Their previous question: ${last?.question ?? ""}
The previous answer named these tickets: ${codes.join(", ")}

Their new question: ${question}

Is the new question about those same tickets, or some of them (for example filtering, counting or describing the ones just listed: "and in QA?", "how many are done?", "which of them are bugs?")? Then narrows is true.
If it asks about a different or wider set (other tickets, all tickets, a new topic), narrows is false. The question can be in any language.`;
}

// Heads the ticket list when it's been narrowed.
export const NARROWED_LIST_NOTE =
  "This list has only the tickets the last answer named, which the question is about; answer from these alone.";

// `release`: the one a question about a whole release means (releaseAskedAbout).
export function buildAskPrompt(
  question: string,
  sources: Source[],
  tickets = "",
  projectName?: string | null,
  history: AskTurn[] = [],
  release: string | null = null,
): string {
  const project = projectLabel(projectName);
  const today = new Date().toISOString().slice(0, 10);
  const blocks = sources
    .map((source, i) => `[${i + 1}] ${sourceHeading(source)}\n${clip(source.content)}`)
    .join("\n\n");

  const sections = [
    tickets && `Ticket list (live from the ticket system, as of ${today}):\n\n${tickets}`,
    blocks && `Project information that matches the question (documents, test cases and issues):\n\n${blocks}`,
  ].filter(Boolean);

  // Only with the ticket list: without it there's nothing to answer these from.
  // A follow-up ("and the other one?") keeps the kind of the question before.
  const aboutStatus = !!tickets && isTicketStatusQuestion(withLastQuestion(question, history));
  const statusRules = aboutStatus ? `\n${statusQuestionRules(today)}` : "";
  const projectIntro = project ? `one software project, "${project}",` : "one software project";
  const otherProjectRule = project
    ? `
- Only "${project}": if the question asks about another project, client or company (e.g. by name), don't answer it from this information. Set found to false and say, in answer, that here you can only answer questions about "${project}", and that they can ask from that project's own page if they have access to it.`
    : "";

  const conversation = history.length
    ? `

---

Earlier in this conversation (oldest first), for context only:

${history.map((turn) => `Question: ${turn.question}\nAnswer: ${turn.answer}`).join("\n\n")}`
    : "";
  // The tickets the last answer named: what "those" means in a follow-up.
  const lastAnswer = history.at(-1)?.answer;
  const lastCodes = lastAnswer ? ticketCodesIn(lastAnswer) : [];
  const thoseRule = lastCodes.length && !asksAboutRelease(question)
    ? ` When it narrows down what was discussed ("which of those…", "and of them…", "those in QA"), consider only the tickets the last answer named (${lastCodes.join(", ")}) and leave out any other ticket, even one that would also match.`
    : "";
  const releaseRule = release
    ? `
- The question is about Release ${release} as a whole: go through every ticket of Release ${release} in the ticket list, not only the ones named earlier in the conversation. What's left in it is its tickets that aren't finished yet (Done, Approved and canceled ones aren't left).`
    : "";
  const followUpRule = history.length
    ? `
- The question may follow up on the earlier conversation above: read it in that context ("it", "those", "the other one", "and in QA?" refer to what was discussed). Answer only the new question, from the information above, not by repeating an earlier answer; if the information has changed since, the information wins.${thoseRule}`
    : "";

  return `You answer questions about ${projectIntro} for the people working on it, using ONLY the project information below.

${sections.join("\n\n---\n\n")}${conversation}

Rules:
- Answer only from the information above. Don't use outside knowledge and don't guess. If it doesn't contain the answer, set found to false and say briefly, in answer, that the project's documents, tests and issues don't cover it.
- For questions about tickets as a whole (statuses, the current cycle, priorities, who's working on what, due dates, how many), use the ticket list. When it says it shows only some of the tickets, say your answer covers those.
- When the question asks which tickets, or how many, meet something (in a release or milestone, in a cycle, in a status, assigned to someone, of a type), go through the whole ticket list and include every ticket that meets it, not just the first one, and put all their codes in tickets.${otherProjectRule}${releaseRule}${followUpRule}
- For questions about what something is or how it works, use the numbered project information.
- In title, a short heading for the answer: 3 to 8 words, no period at the end (e.g. "Login with SSO — what's left"). Empty when found is false.
${aboutStatus ? PROSE_FORMAT : POINTS_FORMAT}
- In sources, list only the numbers (1, 2…) of the numbered items your answer relies on, as integers — never ticket codes; tickets from the ticket list go in tickets. Empty when the answer comes only from the ticket list.
- In answer, end each point or sentence that comes from a numbered item with its number(s), like "[2]" or "[1][3]". One from the ticket list gets no marker: name the ticket by its code instead, and never put a code in brackets (not "[SPA-456]"). Don't add a "Sources" line at the end: the sources are listed below the answer.
- In tickets, list the codes (e.g. "SPA-456") of every ticket from the ticket list your answer names or is about, and only those.
- When you mention an issue, document or test case in the answer, name it the way it appears above (e.g. "Issue SPA-456").${statusRules}
${LANGUAGE_RULE}

Question: ${question}

Answer in English.`;
}

// A "Sources: [1], [2]" line the AI sometimes still ends the answer with (in
// any of the usual spellings), and the [n] markers in it: the page shows the
// sources below the answer, so they'd only repeat. The answer's own text
// is left as it is.
// Found by its last "source", then what follows is checked with plain
// character classes, no nested repeats: no backtracking, however long the
// answer (Sonar). After "Source(s):" only [n] markers and what goes between
// them (spaces, commas, "and", a closing parenthesis, a final period).
const SOURCES_LABEL_RE = /^\(?sources?[ \t]*:?/i;
const MARKERS_ONLY_RE = /^[ \t\d[\],;&and().]*$/i;
const MARKER_RE = /\[\d+\]/;

export function withoutSourcesLine(answer: string): string {
  const text = answer.trimEnd();
  const at = text.toLowerCase().lastIndexOf("source");
  // Not part of a longer word ("resources").
  if (at === -1 || /[a-z]/i.test(text[at - 1] ?? "")) {
    return answer.trim();
  }
  const start = text[at - 1] === "(" ? at - 1 : at;
  const tail = text.slice(start);
  const label = SOURCES_LABEL_RE.exec(tail);
  const markers = label ? tail.slice(label[0].length) : "";
  return label && MARKERS_ONLY_RE.test(markers) && MARKER_RE.test(markers)
    ? text.slice(0, start).trim()
    : answer.trim();
}

// Bold is what the page shows in orange. Values the AI left unbolded get it
// here: dates, cycles, releases, and the statuses of the tickets it's about.
const DATE = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.? \\d{1,2}(?:, \\d{4})?|\\d{4}-\\d{2}-\\d{2}";

export function highlightValues(answer: string, statuses: (string | null | undefined)[] = []): string {
  const names = [...new Set(statuses.filter((s): s is string => !!s))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const values = [DATE, "Cycle \\d+", "Release \\d+(?:\\.\\d+)+", ...names];
  const value = new RegExp(`(?<![\\w-])(?:${values.join("|")})(?![\\w-])`, "g");
  // Already bold, quoted (a ticket's title) and code parts are left alone.
  return answer
    .split(/(\*\*[^*]+\*\*|"[^"\n]*"|“[^”\n]*”|`[^`\n]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(value, "**$&**")))
    .join("");
}

// The AI's reply, as the JSON schema asks for it.
export type AskReply = { found: boolean; title?: string; answer: string; sources: (number | string)[]; tickets?: string[] };

// The tickets the answer is about, from the ticket list, by code: those it
// lists in `tickets`, then any other it names in its title or text (the AI
// sometimes leaves one out, and a code shown in orange must have its card to
// open). Unknown or repeated codes are dropped; at most MAX_CITED_TICKETS.
export function citedTickets(reply: AskReply, rows: TicketRow[]): TicketRow[] {
  const byCode = new Map(rows.map((row) => [row.code.toUpperCase(), row]));
  const seen = new Set<string>();
  const cited: TicketRow[] = [];
  for (const code of [...(reply.tickets ?? []), ...ticketCodesIn(`${reply.title ?? ""}\n${reply.answer ?? ""}`)]) {
    const row = byCode.get(String(code).trim().toUpperCase());
    if (row && !seen.has(row.id)) {
      seen.add(row.id);
      cited.push(row);
    }
  }
  return cited.slice(0, MAX_CITED_TICKETS);
}

// The numbers the answer cites: those in `sources`, then any [n] used in the
// text but left out of it, in that order; out of range or repeated dropped.
export function citedNumbers(reply: AskReply, count: number): number[] {
  const inText = [...(reply.answer ?? "").matchAll(/\[([\d\s,;]+)\]/g)].flatMap((m) =>
    m[1]!.split(/[,;]/).map((n) => Number(n.trim())),
  );
  const seen = new Set<number>();
  // A number sent as a string ("2") counts; a ticket code ("SPA-456") doesn't.
  const listed = (reply.sources ?? []).map((n) => (typeof n === "string" && /^\s*\d+\s*$/.test(n) ? Number(n) : n));
  for (const n of [...listed, ...inText]) {
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= count) seen.add(n);
  }
  return [...seen];
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The answer's [n] markers renumbered to the sources as the page lists them
// (`cited[i]` is the prompt's number of the source shown as i + 1; markers for
// anything not shown are dropped), and a marker added after the first mention
// of each listed ticket's code (`codes[i]`, display order) that has none yet —
// tickets from the ticket list are cited by code, not by number.
export function numberCitations(answer: string, cited: number[], codes: (string | null | undefined)[]): string {
  // A ticket code in brackets ("[SPA-456]", which the AI sometimes writes
  // despite the prompt) becomes that ticket's number when it's listed, else
  // goes; a code written that way is still named elsewhere in the point.
  // Numbers first, so the ones the codes become aren't renumbered again.
  let text = answer.replace(/[ \t]*\[([\d\s,;]+)\]/g, (_, list: string) => {
    const shown = [...new Set(list.split(/[,;]/).map((n) => cited.indexOf(Number(n.trim())) + 1).filter((n) => n > 0))];
    return shown.length ? ` ${shown.map((n) => `[${n}]`).join("")}` : "";
  });
  const upper = codes.map((c) => c?.toUpperCase());
  text = text.replace(/[ \t]*\[([A-Za-z][A-Za-z0-9]*-\d+)\]/g, (_, code: string) => {
    const i = upper.indexOf(code.toUpperCase());
    return i >= 0 ? ` [${i + 1}]` : "";
  });
  codes.forEach((code, i) => {
    const marker = `[${i + 1}]`;
    if (!code || text.includes(marker)) return;
    const mention = new RegExp(`\\b${escapeRegExp(code)}\\b(\\*\\*)?(?!\\s*\\[)`, "i");
    text = text.replace(mention, (found) => `${found} ${marker}`);
  });
  return text;
}

// The cited sources, by the AI's 1-based numbers; anything out of range or
// repeated is dropped.
export function citedSources<T>(reply: AskReply, sources: T[]): T[] {
  return citedNumbers(reply, sources.length).map((n) => sources[n - 1]!);
}
