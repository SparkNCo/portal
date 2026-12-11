import { test, expect } from '@playwright/test';
import { releaseNumber as cardReleaseNumber } from '../../lib/releases';
import {
  MAX_CONTENT_CHARS,
  MAX_SOURCES,
  MIN_SIMILARITY,
  buildAskPrompt,
  cycleCalendar,
  isTicketStatusQuestion,
  MAX_TICKET_ROWS,
  citedNumbers,
  citedSources,
  citedTickets,
  cleanHistory,
  highlightValues,
  releaseNumbersIn,
  withLastQuestion,
  withLiveTickets,
  narrowToCodes,
  lastAnswerCodes,
  buildScopePrompt,
  ticketCodesIn,
  MAX_HISTORY_TURNS,
  issueCodesIn,
  orderTickets,
  productionEstimate,
  releaseNumber,
  releasesOf,
  ticketLine,
  ticketList,
  type TicketRow,
  relevantSources,
  withExactMatches,
  withoutSourcesLine,
  numberCitations,
  sourceHeading,
  type Source,
} from '../../supabase/functions/ask/prompt';

// The global query's prompt (SPA-582): which sources are used, how they're
// written for the AI, and which ones the answer cites. Pure logic — no AI.

const issue: Source = {
  type: 'issue',
  ref: 'SPA-456',
  title: 'Login with SSO',
  createdAt: '2020-02-02T10:00:00Z',
  dueDate: '2021-03-03',
  status: 'Backlog',
  content: 'Users sign in with Google.',
  similarity: 0.9,
};
const doc: Source = {
  type: 'document',
  ref: '123',
  title: 'How login works',
  createdAt: '2019-01-01T00:00:00Z',
  content: 'Login uses Supabase Auth.',
  similarity: 0.85,
};

test.describe('withoutSourcesLine', () => {
  test('drops a trailing "Sources: [1]" line (the sources are shown below the answer)', () => {
    expect(withoutSourcesLine('Login uses Supabase Auth.\n\nSources: [1]')).toBe('Login uses Supabase Auth.');
    expect(withoutSourcesLine('Login uses Supabase Auth. Sources: [1], [2]')).toBe('Login uses Supabase Auth.');
    expect(withoutSourcesLine('Login uses Supabase Auth.\nSources: [1] and [3].')).toBe('Login uses Supabase Auth.');
    expect(withoutSourcesLine('Login uses Supabase Auth. (Source: [2])')).toBe('Login uses Supabase Auth.');
  });

  test('leaves the rest of the answer alone', () => {
    expect(withoutSourcesLine('See Issue SPA-456 for the sources of the bug.')).toBe('See Issue SPA-456 for the sources of the bug.');
    expect(withoutSourcesLine('  Done.  ')).toBe('Done.');
    // "source" inside a longer word isn't a sources line.
    expect(withoutSourcesLine('It lists the resources: [1]')).toBe('It lists the resources: [1]');
    // A label with no [n] markers after it stays.
    expect(withoutSourcesLine('Check the sources: docs and tickets.')).toBe('Check the sources: docs and tickets.');
  });
});

test.describe('relevantSources', () => {
  test('keeps only matches at or above the threshold, best first', () => {
    const picked = relevantSources([
      { id: 'a', similarity: MIN_SIMILARITY - 0.01 },
      { id: 'b', similarity: 0.84 },
      { id: 'c', similarity: MIN_SIMILARITY },
      { id: 'd', similarity: 0.95 },
    ]);
    expect(picked.map((m) => m.id)).toEqual(['d', 'b', 'c']);
  });

  test('nothing relevant: empty, so the answer is "not found" (the AI only writes that sentence)', () => {
    expect(relevantSources([{ similarity: 0.5 }, { similarity: 0.79 }])).toEqual([]);
  });

  test('at most MAX_SOURCES', () => {
    const many = Array.from({ length: MAX_SOURCES + 5 }, (_, i) => ({ similarity: 0.9 + i / 1000 }));
    expect(relevantSources(many)).toHaveLength(MAX_SOURCES);
  });
});

test.describe('buildAskPrompt', () => {
  test('each source in the ticket format, numbered for citing', () => {
    expect(sourceHeading(issue)).toBe('Issue SPA-456: Login with SSO. Created 2020-02-02. Due 2021-03-03. Backlog');
    expect(sourceHeading(doc)).toBe('Document 123: How login works. Created 2019-01-01.');

    const prompt = buildAskPrompt('How does login work?', [doc, issue]);
    expect(prompt).toContain('[1] Document 123: How login works. Created 2019-01-01.\nLogin uses Supabase Auth.');
    expect(prompt).toContain('[2] Issue SPA-456: Login with SSO.');
    expect(prompt).toContain('Question: How does login work?');
  });

  test('answers only from the sources, always in English', () => {
    const prompt = buildAskPrompt('When will it be deployed?', [doc]);
    expect(prompt).toContain('Answer only from the information above');
    expect(prompt).toContain('always write answer in English, whatever language the question');
    expect(prompt).toContain('also when found is false');
    expect(prompt.trimEnd().endsWith('Answer in English.')).toBe(true);
  });

  test('the language rule comes last, after the status rules, right before the question', () => {
    const prompt = buildAskPrompt('When will SPA-1 be deployed?', [], 'SPA-1 · Login · Backlog · No cycle · Unassigned');
    expect(prompt.indexOf('- Language:')).toBeGreaterThan(prompt.indexOf('Never invent a date'));
    expect(prompt.indexOf('- Language:')).toBeLessThan(prompt.indexOf('Question: When will SPA-1 be deployed?'));
  });

  test('knows which project it answers about, and turns away questions about another one', () => {
    const prompt = buildAskPrompt('How many tickets does Acme have?', [doc], '', 'Spark Portal');
    expect(prompt).toContain('You answer questions about one software project, "Spark Portal",');
    expect(prompt).toContain('if the question asks about another project, client or company');
    expect(prompt).toContain('here you can only answer questions about "Spark Portal"');
    // Without a name, no such rule (and no empty quotes).
    expect(buildAskPrompt('q', [doc])).not.toContain('another project, client or company');
  });

  test('long content is cut at MAX_CONTENT_CHARS', () => {
    const long = { ...doc, content: 'x'.repeat(MAX_CONTENT_CHARS + 500) };
    const prompt = buildAskPrompt('q', [long]);
    expect(prompt).toContain(`${'x'.repeat(MAX_CONTENT_CHARS)}…`);
    expect(prompt).not.toContain('x'.repeat(MAX_CONTENT_CHARS + 1));
  });

  test('a source without dates or status still reads cleanly', () => {
    expect(sourceHeading({ ...doc, createdAt: null })).toBe('Document 123: How login works.');
  });
});

test.describe('citedSources', () => {
  test('maps the AI’s numbers to sources, ignoring repeats and numbers out of range', () => {
    const sources = [doc, issue];
    expect(citedSources({ found: true, answer: 'x', sources: [2, 2, 1, 0, 3, 1.5] }, sources)).toEqual([issue, doc]);
    expect(citedSources({ found: true, answer: 'x', sources: [] }, sources)).toEqual([]);
  });
});

test.describe('ticket codes in the question', () => {
  test('finds codes in any case, uppercased, without repeats', () => {
    expect(issueCodesIn('is there a ticket SPA-582 or spa-582? also ABC-12')).toEqual(['SPA-582', 'ABC-12']);
  });

  test('no codes: nothing to look up', () => {
    expect(issueCodesIn('In the dashboard, add a global query')).toEqual([]);
  });

  test('named tickets go first and the same one never shows twice', () => {
    const key = (m: { id: string }) => m.id;
    const merged = withExactMatches([{ id: 'a' }], [{ id: 'b' }, { id: 'a' }, { id: 'c' }], key);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });

  test('never more than MAX_SOURCES', () => {
    const many = Array.from({ length: MAX_SOURCES + 5 }, (_, i) => ({ id: String(i) }));
    expect(withExactMatches(many.slice(0, 2), many, (m) => m.id)).toHaveLength(MAX_SOURCES);
  });
});

test.describe('the live ticket list', () => {
  const row = (over: Partial<TicketRow>): TicketRow => ({
    id: 'id', code: 'SPA-1', title: 'A ticket', status: 'Backlog', cycle: null, priority: null,
    assignee: null, dueDate: null, kind: null, closed: false, updatedAt: '2026-11-01T00:00:00Z', ...over,
  });
  const current = { number: 16, name: null, startsAt: '2026-11-03T00:00:00Z', endsAt: '2026-11-16T00:00:00Z', isActive: true };

  test('one line per ticket: code, title, status, cycle, priority, assignee, due date, type', () => {
    expect(ticketLine(row({ code: 'SPA-582', title: 'Global query', status: 'In Progress', cycle: current, priority: 'High', assignee: 'Facundo', dueDate: '2026-11-20', kind: 'feature' })))
      .toBe('SPA-582 · Global query · In Progress · Cycle 16 (current) · High · Facundo · due 2026-11-20 · feature');
    expect(ticketLine(row({ code: 'SPA-2' }))).toBe('SPA-2 · A ticket · Backlog · No cycle · Unassigned');
  });

  test('current cycle first, then open work, then closed; newest first within each', () => {
    const ordered = orderTickets([
      row({ id: 'closed', closed: true, updatedAt: '2026-11-10T00:00:00Z' }),
      row({ id: 'open-old', updatedAt: '2026-10-01T00:00:00Z' }),
      row({ id: 'open-new', updatedAt: '2026-11-09T00:00:00Z' }),
      row({ id: 'cycle', cycle: current, updatedAt: '2026-09-01T00:00:00Z' }),
    ]);
    expect(ordered.map((r) => r.id)).toEqual(['cycle', 'open-new', 'open-old', 'closed']);
  });

  test('names the current cycle and says when the list is cut', () => {
    const many = Array.from({ length: MAX_TICKET_ROWS + 10 }, (_, i) => row({ id: String(i), code: `SPA-${i}` }));
    many[0] = row({ id: 'c', code: 'SPA-C', cycle: current });
    const text = ticketList(many);
    expect(text).toContain('Current cycle: Cycle 16 (2026-11-03 to 2026-11-16)');
    expect(text).toContain(`Showing ${MAX_TICKET_ROWS} of ${MAX_TICKET_ROWS + 10} tickets`);
    expect(ticketList([])).toBe('');
    expect(ticketList([row({})])).toContain('No cycle is active right now.');
  });

  test('cited tickets by code, any case, known and unrepeated only', () => {
    const rows = [row({ id: 'a', code: 'SPA-1' }), row({ id: 'b', code: 'SPA-2' })];
    const cited = citedTickets({ found: true, answer: '', sources: [], tickets: ['spa-2', 'SPA-2', 'SPA-9', 'SPA-1'] }, rows);
    expect(cited.map((r) => r.id)).toEqual(['b', 'a']);
  });

  test('the Cycles line: every cycle with its dates, past / current / upcoming, earliest first', () => {
    const past = { number: 15, name: null, startsAt: '2026-10-20T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', isActive: false };
    const next = { number: 17, name: null, startsAt: '2026-11-17T00:00:00Z', endsAt: '2026-11-30T00:00:00Z', isActive: false };
    const now = new Date('2026-11-10T12:00:00Z').getTime();
    expect(cycleCalendar([row({ cycle: next }), row({ cycle: current }), row({ cycle: past }), row({})], now)).toEqual([
      'Cycle 15 (2026-10-20 to 2026-11-02, past)',
      'Cycle 16 (2026-11-03 to 2026-11-16, current)',
      'Cycle 17 (2026-11-17 to 2026-11-30, upcoming)',
    ]);
    expect(ticketList([row({ cycle: next })], now)).toContain('Cycles: Cycle 17 (2026-11-17 to 2026-11-30, upcoming)');
  });

  test('the prompt carries the ticket list and how to use it', () => {
    const prompt = buildAskPrompt('What is in the current cycle?', [], ticketList([row({ code: 'SPA-7', cycle: current })]));
    expect(prompt).toContain('Ticket list (live from the ticket system');
    expect(prompt).toContain('SPA-7 · A ticket · Backlog · Cycle 16 (current)');
    expect(prompt).toContain('use the ticket list');
  });
});

test.describe('questions about status, cycle, priority or dates', () => {
  test('recognized by their words', () => {
    for (const q of [
      'What cycle is the SSO feature in?',
      'When will the query feature be deployed?',
      'What is the priority of the export?',
      "Who's working on login?",
      'What is the status of the region filter?',
      'Is the search ready yet?',
      'Is the SSO login going live soon?',
      '¿Cuándo estará en producción el login?',
      '¿En qué estado está el filtro?',
    ]) {
      expect(isTicketStatusQuestion(q), q).toBe(true);
    }
  });

  test('not for questions about what something is or how it works', () => {
    for (const q of ['How does login work?', 'What does the export include?']) {
      expect(isTicketStatusQuestion(q), q).toBe(false);
    }
  });

  const list = 'Current cycle: Cycle 16\nSPA-1 · Login with SSO · In Progress · Cycle 16 (current) · Unassigned';

  test('adds the rules for finding the ticket by its title and answering "when" without inventing a date', () => {
    const prompt = buildAskPrompt('When will the SSO feature be deployed?', [], list);
    expect(prompt).toContain('match what the question mentions against the ticket titles');
    expect(prompt).toContain('use the "production:" part of its line');
    expect(prompt).toContain("NOT that it's in production");
    expect(prompt).toContain('Never invent a date');
  });

  test('asks for a text with its values in bold; bullet points for the rest', () => {
    const prompt = buildAskPrompt('When will the SSO feature be deployed?', [], list);
    expect(prompt).toContain('a short text in Markdown, not bullet points');
    expect(prompt).toContain('Put in bold (**…**) every value');
    expect(prompt).not.toContain('In answer, bullet points in Markdown');
    expect(buildAskPrompt('How does login work?', [], list)).toContain('In answer, bullet points in Markdown');
  });

  test('not for other questions, nor without a ticket list', () => {
    expect(buildAskPrompt('How does login work?', [], list)).not.toContain('use the "production:" part');
    expect(buildAskPrompt('When will the SSO feature be deployed?', [], '')).not.toContain('use the "production:" part');
  });
});

test.describe('when it reaches production', () => {
  const today = '2026-12-01';
  const cycle = { number: 24, name: null, startsAt: '2026-11-30T00:00:00Z', endsAt: '2026-12-13T00:00:00Z', isActive: true };
  const row = (over: Partial<TicketRow>): TicketRow => ({
    id: 'id', code: 'SPA-1', title: 'A ticket', status: 'QA', cycle: null, priority: null,
    assignee: null, dueDate: null, kind: null, closed: false, updatedAt: null, milestone: null, ...over,
  });
  const milestone = { name: '2.1: MCP Auth', targetDate: '2026-12-15' };
  const releases = releasesOf([
    { name: '2.1: MCP Auth', targetDate: '2026-12-15', total: 4, closed: 1 },
    { name: '2.1: Admin', targetDate: '2026-12-18', total: 2, closed: 2 },
    { name: '1.9: Old', targetDate: '2026-11-10', total: 3, closed: 3 },
    { name: '3.0: Someday', targetDate: null, total: 1, closed: 0 },
    { name: 'No number', targetDate: '2026-12-30', total: 1, closed: 0 },
  ]);
  const estimate = (over: Partial<TicketRow>) => productionEstimate(row(over), releases, today);

  test('releases by number, with the latest date, like the release cards', () => {
    expect(releases.get('2.1')).toEqual({ number: '2.1', targetDate: '2026-12-18', total: 6, closed: 3 });
    expect([...releases.keys()]).toEqual(['2.1', '1.9', '3.0']);
    for (const name of ['2.1: MCP', '2.1', 'v2.1', '2: x', '2.1.3.4 x', '2.1.3.4.5', '2.1beta', null]) {
      expect(releaseNumber(name), String(name)).toBe(cardReleaseNumber(name));
    }
  });

  test("its release's date first, then its due date, then its cycle's end", () => {
    expect(estimate({ milestone, dueDate: '2026-12-05', cycle })).toBe('Dec 18, 2026 (Release 2.1)');
    expect(estimate({ dueDate: '2026-12-05', cycle })).toBe('around Dec 5, 2026 (its due date)');
    expect(estimate({ cycle })).toBe('around Dec 13, 2026 (estimated from the end of Cycle 24)');
    expect(estimate({})).toBe('no date yet');
    expect(estimate({ milestone: { name: '3.0: Someday', targetDate: null } })).toBe('no date yet; in Release 3.0, which has no date');
  });

  test('today still counts as on time; past and open is late, with no new date', () => {
    expect(estimate({ dueDate: today })).toBe('around Dec 1, 2026 (its due date)');
    expect(estimate({ dueDate: '2026-11-30' })).toBe('late: it was due Nov 30, 2026 and is still open; no new date');
    expect(estimate({ milestone: { name: '1.9: Old', targetDate: '2026-11-10' } })).toContain('late: Release 1.9 was planned for Nov 10, 2026');
    expect(estimate({ cycle: { ...cycle, endsAt: '2026-11-29T00:00:00Z' } })).toContain('late: Cycle 24 ended Nov 29, 2026');
  });

  test('finished never means already in production', () => {
    expect(estimate({ status: 'Done', closed: true, milestone })).toBe('Dec 18, 2026 (Release 2.1; the work is finished, it goes out with that release)');
    expect(estimate({ status: 'Done', closed: true, milestone: { name: '1.9: Old', targetDate: '2026-11-10' } })).toBe('finished, in Release 1.9, planned for Nov 10, 2026 (already past)');
    expect(estimate({ status: 'Done', closed: true, cycle })).toBe('finished, no release date');
    expect(estimate({ status: 'Canceled', closed: true, milestone })).toContain("won't reach production");
  });

  test("without the releases, the milestone's own date", () => {
    expect(productionEstimate(row({ milestone }), new Map(), today)).toBe('Dec 15, 2026 (Release 2.1)');
  });

  test('in the ticket list only with releases', () => {
    const now = new Date('2026-12-01T12:00:00Z').getTime();
    const text = ticketList([row({ milestone })], now, releases);
    expect(text).toContain('Release 2.1 (Dec 18, 2026, 3 of 6 tickets finished)');
    expect(text).toContain('· production: Dec 18, 2026 (Release 2.1)');
    expect(ticketList([row({ milestone })], now)).not.toContain('production:');
  });
});

test.describe('highlightValues', () => {
  test('bolds the dates, cycles, releases and statuses left unbolded', () => {
    expect(highlightValues("It's in QA, in Cycle 24, until Dec 13, 2026; out with Release 2.1.", ['QA']))
      .toBe("It's in **QA**, in **Cycle 24**, until **Dec 13, 2026**; out with **Release 2.1**.");
    expect(highlightValues('Planned for 2026-12-13 or December 14.')).toBe('Planned for **2026-12-13** or **December 14**.');
  });

  test('leaves what is already bold, quoted titles, codes and longer words alone', () => {
    const text = 'SPA-1 "QA for Cycle 24" is in **QA since Dec 1, 2026** and QA-team said May is fine';
    expect(highlightValues(text, ['QA'])).toBe(text);
    expect(highlightValues('Anything Development', [null, undefined])).toBe('Anything Development');
  });
});

test.describe('citedNumbers', () => {
  test('takes the listed numbers first, then [n] markers only used in the text', () => {
    expect(citedNumbers({ found: true, answer: '- A [3]\n- B [1, 2]', sources: [2, 9] }, 3)).toEqual([2, 3, 1]);
    expect(citedNumbers({ found: true, answer: '- A [7]', sources: [] }, 3)).toEqual([]);
  });
});

test.describe('numberCitations', () => {
  test('renumbers [n] to the order the page lists the sources, dropping ones not shown', () => {
    // Prompt's [3] is shown first, [1] second; [5] isn't shown.
    expect(numberCitations('- A [1]\n- B [3][5]\n- C [1, 3]', [3, 1], [null, null])).toBe('- A [2]\n- B [1]\n- C [2][1]');
  });

  test('adds a marker after the first mention of a listed ticket that has none', () => {
    expect(numberCitations('- **SPA-12** is in UAT\n- SPA-12 again', [1], [null, 'SPA-12'])).toBe('- **SPA-12** [2] is in UAT\n- SPA-12 again');
    expect(numberCitations('- SPA-123 is done', [], ['SPA-12'])).toBe('- SPA-123 is done');
    expect(numberCitations('- SPA-12 is done [1]', [1], ['SPA-12'])).toBe('- SPA-12 is done [1]');
  });
});

test.describe('ticket codes where numbers belong', () => {
  test('a code in sources is ignored, a number sent as a string counts', () => {
    expect(citedNumbers({ found: true, answer: '- A', sources: ['SPA-578', '2'] }, 3)).toEqual([2]);
  });

  test('[SPA-578] in the answer becomes the listed ticket\'s number, or goes when it isn\'t listed', () => {
    expect(numberCitations('- **Status:** UAT [SPA-578]\n- **Cycle:** 24 [spa-578]', [], ['SPA-578'])).toBe('- **Status:** UAT [1]\n- **Cycle:** 24 [1]');
    expect(numberCitations('- **Status:** UAT [SPA-578]', [], [])).toBe('- **Status:** UAT');
  });
});

test.describe('several tickets in one answer (release 2.0)', () => {
  const row = (over: Partial<TicketRow>): TicketRow => ({
    id: 'id', code: 'SPA-1', title: 'A ticket', status: 'Backlog', cycle: null, priority: null,
    assignee: null, dueDate: null, kind: null, closed: false, updatedAt: '2026-11-01T00:00:00Z', ...over,
  });
  const release20 = { name: '2.0: Admin Dashboard', targetDate: '2026-12-04' };

  test('release numbers a question names', () => {
    expect(releaseNumbersIn('Which tickets are in release 2.0?')).toEqual(['2.0']);
    expect(releaseNumbersIn('What about v2.1 and 2.0.1.')).toEqual(['2.1', '2.0.1']);
    expect(releaseNumbersIn('What is in SPA-12?')).toEqual([]);
  });

  test('each ticket line says its release, or its milestone', () => {
    expect(ticketLine(row({ milestone: release20 }))).toBe('SPA-1 · A ticket · Backlog · No cycle · Unassigned · Release 2.0');
    expect(ticketLine(row({ milestone: { name: 'Polish', targetDate: null } }))).toContain('· milestone "Polish"');
  });

  test('tickets of the release the question names go first, finished ones too', () => {
    const current = { number: 16, name: null, startsAt: null, endsAt: null, isActive: true };
    const ordered = orderTickets(
      [row({ id: 'cycle', cycle: current }), row({ id: 'in-2.0-done', closed: true, milestone: release20 }), row({ id: 'other' })],
      'which tickets are in release 2.0?',
    );
    expect(ordered.map((r) => r.id)).toEqual(['in-2.0-done', 'cycle', 'other']);
  });

  test('the prompt asks for every matching ticket, not just one', () => {
    expect(buildAskPrompt('Which tickets are in release 2.0?', [], 'SPA-1 · A')).toContain('include every ticket that meets it');
  });

  test('a code the answer names but left out of tickets still gets its card', () => {
    const rows = [row({ id: 'a', code: 'SPA-1' }), row({ id: 'b', code: 'SPA-2' }), row({ id: 'c', code: 'SPA-3' })];
    const cited = citedTickets({ found: true, title: 'SPA-3 — x', answer: '- **SPA-2** is in QA\n- UTF-8 is not a ticket', sources: [], tickets: ['SPA-1'] }, rows);
    expect(cited.map((r) => r.code)).toEqual(['SPA-1', 'SPA-3', 'SPA-2']);
  });
});

test.describe('follow-up questions', () => {
  test('the conversation is cleaned: well-formed turns only, the last few, clipped', () => {
    const turns = Array.from({ length: MAX_HISTORY_TURNS + 2 }, (_, i) => ({ question: `Q${i}`, answer: 'A'.repeat(5000) }));
    const history = cleanHistory([{ question: 1 }, null, ...turns]);
    expect(history).toHaveLength(MAX_HISTORY_TURNS);
    expect(history.at(-1)!.question).toBe(`Q${MAX_HISTORY_TURNS + 1}`);
    expect(history[0]!.answer.length).toBeLessThan(5000);
    expect(cleanHistory('nope')).toEqual([]);
  });

  test('the earlier turns go in the prompt, with the follow-up rule', () => {
    const prompt = buildAskPrompt('And which of those are in QA?', [], 'SPA-1 · A', null, [
      { question: 'Which tickets are in release 2.0?', answer: 'Tickets: SPA-1, SPA-2' },
    ]);
    expect(prompt).toContain('Earlier in this conversation');
    expect(prompt).toContain('Question: Which tickets are in release 2.0?\nAnswer: Tickets: SPA-1, SPA-2');
    expect(prompt).toContain('may follow up on the earlier conversation');
    expect(prompt.trimEnd().endsWith('Answer in English.')).toBe(true);
    expect(buildAskPrompt('q', [], 'SPA-1 · A')).not.toContain('Earlier in this conversation');
  });

  test('a short follow-up keeps the kind of the question before', () => {
    const history = [{ question: 'When will SPA-1 be in production?', answer: 'Dec 4' }];
    expect(withLastQuestion('and SPA-2?', history)).toBe('When will SPA-1 be in production?\nand SPA-2?');
    expect(buildAskPrompt('and SPA-2?', [], 'SPA-1 · A', null, history)).toContain('use the "production:" part');
  });
});

test.describe('live ticket list over the search index (SPA-651 follow-ups)', () => {
  const indexed = [
    { type: 'issue' as const, ref: 'SPA-651', status: 'Development' },
    { type: 'issue' as const, ref: 'SPA-756', status: 'Backlog' },
    { type: 'issue' as const, ref: 'SPA-100', status: 'Done' },
    { type: 'document' as const, ref: 'doc-1', status: null },
  ];
  const live = [
    { code: 'SPA-651', status: 'QA' },
    { code: 'spa-756', status: 'Backlog' },
  ];

  test('an indexed issue the live list has takes its live status', () => {
    const out = withLiveTickets(indexed, live, false);
    expect(out.map((s) => `${s.ref}:${s.status}`)).toEqual(['SPA-651:QA', 'SPA-756:Backlog', 'SPA-100:Done', 'doc-1:null']);
  });

  test('for status questions those issues leave the numbered information, the rest stays', () => {
    const out = withLiveTickets(indexed, live, true);
    expect(out.map((s) => s.ref)).toEqual(['SPA-100', 'doc-1']);
  });

  test('without a live list nothing changes', () => {
    expect(withLiveTickets(indexed, [], true)).toEqual(indexed);
  });
});

test.describe('follow-ups narrow down the last answer (SPA-651)', () => {
  const history = [{ question: 'which tickets are in release 2.1', answer: 'In **Release 2.1**: **SPA\u2011651**, **SPA-644** and **SPA-759**.' }];

  test('codes written with a non-breaking hyphen are read', () => {
    expect(ticketCodesIn('SPA\u2011651, SPA\u2013644 and SPA-759')).toEqual(['SPA-651', 'SPA-644', 'SPA-759']);
  });

  test("the prompt limits \"those\" to the tickets the last answer named", () => {
    const prompt = buildAskPrompt('and which of those tickets have QA status?', [], 'SPA-651 · QA', 'Spark-Portal', history);
    expect(prompt).toContain('consider only the tickets the last answer named (SPA-651, SPA-644, SPA-759)');
  });

  test('a first question gets no such rule', () => {
    expect(buildAskPrompt('which tickets are in QA?', [], 'SPA-651 · QA', 'Spark-Portal')).not.toContain('the last answer named');
  });
});

test.describe('follow-ups about the last answer see only its tickets (SPA-651)', () => {
  const tickets = [{ code: 'SPA-651' }, { code: 'SPA-759' }, { code: 'SPA-514' }];
  const history = [{ question: 'which tickets are in release 2.1', answer: '**SPA\u2011651** and **SPA-759** are in Release 2.1.' }];

  test('the last answer\'s tickets, whatever hyphen it wrote', () => {
    expect(lastAnswerCodes(history)).toEqual(['SPA-651', 'SPA-759']);
    expect(lastAnswerCodes([])).toEqual([]);
  });

  test('narrowing keeps only those tickets; none in the list keeps the whole list', () => {
    expect(narrowToCodes(tickets, ['SPA-651', 'spa-759'])).toEqual([{ code: 'SPA-651' }, { code: 'SPA-759' }]);
    expect(narrowToCodes(tickets, ['SPA-1'])).toBeNull();
  });

  test('the scope check asks about the meaning, with the question and those codes', () => {
    const prompt = buildScopePrompt('and in QA?', history, ['SPA-651', 'SPA-759']);
    expect(prompt).toContain('Their new question: and in QA?');
    expect(prompt).toContain('named these tickets: SPA-651, SPA-759');
    expect(prompt).toContain('any language');
  });
});
