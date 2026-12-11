import { test, expect } from '@playwright/test';
import {
  OTHER_SERIES,
  daysInRange,
  filterEntries,
  formatHours,
  hoursKpis,
  loggedVsAllocated,
  totalsByProject,
  weekStart,
  weeklyByProject,
  type AdminHoursEntry,
} from '../../lib/admin-hours';

// Admin → Hours aggregation (lib/admin-hours.ts).

let n = 0;
const entry = (over: Partial<AdminHoursEntry>): AdminHoursEntry => ({
  id: `e${++n}`,
  developer_id: 'dev-a',
  developer_email: 'a@x.com',
  project_slug: 'alpha',
  project_name: 'Alpha',
  hours: 1,
  worked_on: '2026-12-01',
  tickets: [],
  summary: null,
  ...over,
});

test.describe('dates', () => {
  test('daysInRange is inclusive', () => {
    expect(daysInRange('2026-12-01', '2026-12-07')).toBe(7);
    expect(daysInRange('2026-12-01', '2026-12-01')).toBe(1);
  });

  test('weekStart is the Monday', () => {
    expect(weekStart('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // Sunday
    expect(weekStart('2026-12-02')).toBe('2026-11-30');
  });

  test('formatHours', () => {
    expect(formatHours(4)).toBe('4');
    expect(formatHours(7.5)).toBe('7.5');
    expect(formatHours(0.1 + 0.2)).toBe('0.3');
  });
});

test.describe('totalsByProject', () => {
  test('sums hours (numeric strings too), most first, with share and developer count', () => {
    const rows = totalsByProject([
      entry({ project_slug: 'alpha', hours: '2.5' }),
      entry({ project_slug: 'alpha', hours: 1.5, developer_id: 'dev-b' }),
      entry({ project_slug: 'beta', project_name: 'Beta', hours: 4 }),
      entry({ project_slug: 'gamma', project_name: 'Gamma', hours: 2 }),
    ]);
    expect(rows.map((r) => [r.slug, r.hours, r.developers])).toEqual([
      ['alpha', 4, 2],
      ['beta', 4, 1],
      ['gamma', 2, 1],
    ]);
    expect(rows[2]!.share).toBeCloseTo(0.2);
  });
});

test.describe('filterEntries', () => {
  test('by project and developer', () => {
    const list = [entry({}), entry({ developer_id: 'dev-b' }), entry({ project_slug: 'beta' })];
    expect(filterEntries(list, {}).length).toBe(3);
    expect(filterEntries(list, { projectSlug: 'alpha' }).length).toBe(2);
    expect(filterEntries(list, { projectSlug: 'alpha', developerId: 'dev-b' }).length).toBe(1);
  });
});

test.describe('weeklyByProject', () => {
  test('a row per week of the range, empty weeks included', () => {
    const { rows, series } = weeklyByProject(
      [entry({ worked_on: '2026-11-17', hours: 3 }), entry({ worked_on: '2026-12-02', hours: 2 })],
      '2026-11-16',
      '2026-12-06',
    );
    expect(series).toEqual([{ key: 'alpha', name: 'Alpha' }]);
    expect(rows.map((r) => [r.week, r.alpha])).toEqual([
      ['2026-11-16', 3],
      ['2026-11-23', 0],
      ['2026-11-30', 2],
    ]);
  });

  test('projects past the limit go into Other', () => {
    const list = ['a', 'b', 'c', 'd'].map((slug, i) => entry({ project_slug: slug, project_name: slug, hours: 4 - i }));
    const { rows, series } = weeklyByProject(list, '2026-12-01', '2026-12-01', 3);
    expect(series.map((s) => s.key)).toEqual(['a', 'b', OTHER_SERIES]);
    expect(rows[0]![OTHER_SERIES]).toBe(2 + 1);
  });
});

test.describe('loggedVsAllocated', () => {
  test('allocation × weeks against logged, pairs from either side', () => {
    const rows = loggedVsAllocated(
      [entry({ hours: 30 }), entry({ project_slug: 'beta', project_name: 'Beta', hours: 5 })],
      [
        { developer_id: 'dev-a', project_slug: 'alpha', project_name: 'Alpha', allocation: 20 },
        { developer_id: 'dev-b', project_slug: 'alpha', project_name: 'Alpha', allocation: 10 },
      ],
      [{ id: 'dev-a', email: 'a@x.com', name: 'Ana' }],
      '2026-12-01',
      '2026-12-14', // 2 weeks
    );
    expect(rows.map((r) => [r.projectSlug, r.developerName, r.logged, r.allocated, r.usage])).toEqual([
      ['alpha', 'Ana', 30, 40, 0.75],
      ['alpha', 'dev-b', 0, 20, 0],
      ['beta', 'Ana', 5, null, null],
    ]);
  });
});

test.describe('hoursKpis', () => {
  test('total, distinct projects and developers, per week', () => {
    const k = hoursKpis(
      [entry({ hours: 10 }), entry({ developer_id: 'dev-b', project_slug: 'beta', hours: 4 })],
      '2026-12-01',
      '2026-12-14',
    );
    expect(k).toEqual({ total: 14, projects: 2, developers: 2, perWeek: 7 });
  });
});
