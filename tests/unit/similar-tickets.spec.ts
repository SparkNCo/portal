import { test, expect } from '@playwright/test';
import { withoutDeletedTickets } from '../../supabase/functions/lib/similarTickets';

// Deleted tickets kept out of the similar ones — no network, no browser.

const matches = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, score: 0.9 }));
const ids = (list: { id: string }[]) => list.map((m) => m.id);

test.describe('similar tickets without the deleted ones', () => {
  test('deleted and missing ones are dropped, the next ones take their place, only deleted are forgotten', async () => {
    const forgotten: string[][] = [];
    const result = await withoutDeletedTickets({
      matches,
      limit: 3,
      check: async (asked) => {
        expect(asked).toEqual(['a', 'b', 'c', 'd', 'e']);
        return { trashed: ['a'], missing: ['c'] };
      },
      forget: async (gone) => forgotten.push(gone),
    });
    expect(ids(result)).toEqual(['b', 'd', 'e']);
    expect(forgotten).toEqual([['a']]);
  });

  test('nothing deleted: the first ones, nothing forgotten', async () => {
    let forgot = false;
    const result = await withoutDeletedTickets({
      matches,
      limit: 3,
      check: async () => ({ trashed: [], missing: [] }),
      forget: async () => {
        forgot = true;
      },
    });
    expect(ids(result)).toEqual(['a', 'b', 'c']);
    expect(forgot).toBe(false);
  });

  test('a check that fails or never answers leaves them as they are', async () => {
    const forget = async () => {
      throw new Error('must not be called');
    };
    const failing = await withoutDeletedTickets({
      matches,
      limit: 3,
      check: async () => {
        throw new Error('Linear is down');
      },
      forget,
    });
    expect(ids(failing)).toEqual(['a', 'b', 'c']);

    const hanging = await withoutDeletedTickets({
      matches,
      limit: 3,
      check: () => new Promise(() => {}),
      forget,
      timeoutMs: 20,
    });
    expect(ids(hanging)).toEqual(['a', 'b', 'c']);
  });

  test("failing to forget them doesn't fail the search", async () => {
    const result = await withoutDeletedTickets({
      matches,
      limit: 3,
      check: async () => ({ trashed: ['a'], missing: [] }),
      forget: async () => {
        throw new Error('db down');
      },
    });
    expect(ids(result)).toEqual(['b', 'c', 'd']);
  });

  test('no matches: nothing to check', async () => {
    const result = await withoutDeletedTickets({
      matches: [],
      limit: 3,
      check: async () => {
        throw new Error('must not be called');
      },
      forget: async () => undefined,
    });
    expect(result).toEqual([]);
  });
});
