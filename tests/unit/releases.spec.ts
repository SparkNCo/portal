import { test, expect } from '@playwright/test';
import {
  buildReleases,
  byMilestoneTargetDate,
  releaseNumber,
  todayIso,
  unnumberedMilestones,
  type ReleaseMilestone,
} from '../../lib/releases';
import { countReleaseTickets, mayBeRelease } from '../../supabase/functions/lib/tickets/releases';

// Monitor's release cards — no network, no browser.

const TODAY = '2026-11-30';
let n = 0;
const milestone = (name: string, targetDate: string | null, closed: number, total: number, projectName = 'P'): ReleaseMilestone => ({
  id: `m-${++n}`,
  name,
  targetDate,
  projectName,
  closed,
  total,
});
const statusOf = (list: ReleaseMilestone[], number: string) => buildReleases(list, TODAY).find((r) => r.number === number)?.status;

test.describe('release numbers', () => {
  test('the number a title starts with', () => {
    expect(releaseNumber('2.0: Minor Upgrades')).toBe('2.0');
    expect(releaseNumber(' 2.10.1 - Fixes')).toBe('2.10.1');
    expect(releaseNumber('2.1.0.3')).toBe('2.1.0.3');
    expect(releaseNumber('2.1. Auth')).toBe('2.1');
    for (const title of ['3', '3: Auth', 'v2.1', '2.1.0.3.4', '2.1.x', 'Free Offer', 'Phase 2', '3rd phase', '2026 goals', '2.0beta', '', null, undefined]) {
      expect(releaseNumber(title)).toBeNull();
    }
  });
  test('what the backend counts covers every title the portal takes as a release', () => {
    for (const title of ['2.0: A', ' 2.1', '2.1.0.3']) expect(mayBeRelease(title)).toBe(true);
    expect(mayBeRelease('Free Offer')).toBe(false);
  });
});

test.describe('releases', () => {
  test('one per number whatever the project, with the latest date and all the tickets', () => {
    const [r, ...rest] = buildReleases(
      [milestone('2.1: Auth', '2026-12-11', 1, 3, 'MCP'), milestone('2.1: Admin', '2026-12-20', 2, 4, 'Portal'), milestone('Free Offer', null, 0, 1)],
      TODAY,
    );
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ number: '2.1', targetDate: '2026-12-20', closed: 3, total: 7, projectNames: ['MCP', 'Portal'] });
    expect(r!.milestoneIds).toHaveLength(2);
  });

  test('soonest first, the same date by number, undated last', () => {
    const list = [
      milestone('2.10: A', '2026-12-11', 0, 1),
      milestone('3.0: A', null, 0, 1),
      milestone('2.9: A', '2026-12-11', 0, 1),
      milestone('1.9: A', '2026-11-01', 0, 1),
    ];
    expect(buildReleases(list, TODAY).map((r) => r.number)).toEqual(['1.9', '2.9', '2.10', '3.0']);
  });

  test('past: released when all its tickets are finished (or it has none), else past due', () => {
    expect(statusOf([milestone('1.0', '2026-11-29', 2, 2)], '1.0')).toBe('released');
    expect(statusOf([milestone('1.0', '2026-11-29', 0, 0)], '1.0')).toBe('released');
    expect(statusOf([milestone('1.0', '2026-11-29', 1, 2)], '1.0')).toBe('past-due');
  });

  test('the next one: ready when all are finished, else in progress; today still counts', () => {
    expect(statusOf([milestone('2.0', TODAY, 2, 2)], '2.0')).toBe('ready');
    expect(statusOf([milestone('2.0', TODAY, 1, 2)], '2.0')).toBe('in-progress');
    expect(statusOf([milestone('2.0', TODAY, 0, 0)], '2.0')).toBe('in-progress');
  });

  test('a past due one does not take the place of the next; later and undated are planned', () => {
    const list = [
      milestone('1.0', '2026-11-01', 0, 1),
      milestone('2.0', '2026-12-04', 0, 1),
      milestone('2.1', '2026-12-11', 1, 1),
      milestone('3.0', null, 1, 1),
    ];
    expect(buildReleases(list, TODAY).map((r) => r.status)).toEqual(['past-due', 'in-progress', 'planned', 'planned']);
  });

  test('one late milestone makes a partly past release not past', () => {
    expect(statusOf([milestone('2.0: A', '2026-11-01', 0, 1), milestone('2.0: B', '2026-12-04', 0, 1)], '2.0')).toBe('in-progress');
  });

  test('says when its milestones have different dates, those without one aside', () => {
    const differ = (...dates: (string | null)[]) => buildReleases(dates.map((d) => milestone('2.0', d, 0, 1)), TODAY)[0]!.datesDiffer;
    expect(differ('2026-12-04', '2026-12-11')).toBe(true);
    expect(differ('2026-12-04', '2026-12-04')).toBe(false);
    expect(differ('2026-12-04', null)).toBe(false);
  });

  test('the ones to number: without one, in projects that are not over', () => {
    const list = [
      milestone('Phase 2', null, 0, 0, 'B'),
      milestone('3: Auth', null, 0, 0, 'A'),
      milestone('2.0: Ok', null, 0, 0, 'A'),
      { ...milestone('Old', null, 0, 0, 'A'), finished: true },
    ];
    expect(unnumberedMilestones(list).map((m) => m.name)).toEqual(['3: Auth', 'Phase 2']);
  });

  test('today is the local day', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

test('ticket counts: canceled ones are left out, Approved and Done are finished', () => {
  const base = { name: '2.0', targetDate: null, projectName: 'P', url: null, finished: false };
  const t = (milestoneId: string, state: string, canceled = false) => ({ milestoneId, state, canceled });
  expect(
    countReleaseTickets(
      [{ ...base, id: 'a' }, { ...base, id: 'b' }],
      [t('a', 'Done'), t('a', 'Approved'), t('a', 'QA'), t('a', 'Canceled', true), t('other', 'Done')],
    ).map((m) => [m.id, m.closed, m.total]),
  ).toEqual([
    ['a', 2, 3],
    ['b', 0, 0],
  ]);
});

test.describe('roadmap milestone rows (SPA-753)', () => {
  const names = (rows: { name: string; targetDate: string | null }[]) =>
    [...rows].sort(byMilestoneTargetDate).map((m) => m.name);

  test('soonest target date at the top', () => {
    expect(
      names([
        { name: '2.3: Billing', targetDate: '2027-02-01' },
        { name: '2.1: MCP Auth', targetDate: '2026-12-15' },
        { name: '2.2: Admin Dashboard', targetDate: '2027-01-10' },
      ]),
    ).toEqual(['2.1: MCP Auth', '2.2: Admin Dashboard', '2.3: Billing']);
  });

  test('undated ones last, whatever their name', () => {
    expect(
      names([
        { name: '1.0: Kickoff', targetDate: null },
        { name: '2.0: Launch', targetDate: '2027-01-01' },
        { name: '0.9: Spike', targetDate: '' as unknown as null },
      ]),
    ).toEqual(['2.0: Launch', '0.9: Spike', '1.0: Kickoff']);
  });

  test('the same date by name, numbers in order', () => {
    expect(
      names([
        { name: '2.10', targetDate: '2027-01-01' },
        { name: '2.9', targetDate: '2027-01-01' },
      ]),
    ).toEqual(['2.9', '2.10']);
  });
});
