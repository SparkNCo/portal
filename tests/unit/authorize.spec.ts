import { test, expect } from '@playwright/test';
import {
  AuthorizeError,
  authorizeWith,
  type AuthorizeOptions,
  type LoadedCaller,
} from '../../supabase/functions/lib/authorize';
import {
  MCP_NOT_ENABLED_MESSAGE,
  MCP_ROLES,
  toolsForRole,
  withMcpEnabledInitiatives,
  type McpRole,
} from '../../supabase/functions/mcp/toolAccess';

// The caller guard (SPA-621) and the MCP's per-role tool list — no network,
// no database: the caller is loaded by a stub.

const ACME = { customerId: '11111111-1111-1111-1111-111111111111', name: 'Acme', linearSlug: 'f12c1e4fa44b', mcpEnabled: true };
const GLOBEX = { customerId: '22222222-2222-2222-2222-222222222222', name: 'Globex', linearSlug: 'GLX', mcpEnabled: false };

const customer: LoadedCaller = { id: 'u-cust', email: 'ana@acme.com', profile: { role: 'customer', initiatives: [ACME] } };
const stakeholder: LoadedCaller = {
  id: 'u-stake',
  email: 'sam@example.com',
  profile: { role: 'stakeholder', initiatives: [GLOBEX, ACME] },
};
const developer: LoadedCaller = { id: 'u-dev', email: 'dev@spark.co', profile: { role: 'developer', initiatives: [] } };
const admin: LoadedCaller = { id: 'u-admin', email: 'boss@spark.co', profile: { role: 'admin', initiatives: [] } };

const ANON_KEY = 'eyJhbGciOiJIUzI1NiJ9.anon.key';
const USER_TOKEN = 'user-session-token';

const request = (token?: string) =>
  new Request('http://localhost/functions/v1/mcp', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

// Only USER_TOKEN is a signed-in user's; anything else (the anon key) isn't.
const loadAs = (caller: LoadedCaller | null) => async (token: string) => (token === USER_TOKEN ? caller : null);

const MCP: AuthorizeOptions = { roles: MCP_ROLES };

async function denied(promise: Promise<unknown>): Promise<AuthorizeError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AuthorizeError);
    return err as AuthorizeError;
  }
  throw new Error('expected the call to be refused');
}

test.describe('authorize: the caller guard', () => {
  test('only the anon key: 401, marked as a token that was sent', async () => {
    const err = await denied(authorizeWith(request(ANON_KEY), MCP, loadAs(customer)));
    expect(err.code).toBe('unauthenticated');
    expect(err.status).toBe(401);
    expect(err.tokenSent).toBe(true);
  });

  test('no token at all: 401, without loading anyone', async () => {
    let loaded = false;
    const err = await denied(
      authorizeWith(request(), MCP, async () => {
        loaded = true;
        return customer;
      }),
    );
    expect(err.code).toBe('unauthenticated');
    expect(err.tokenSent).toBe(false);
    expect(loaded).toBe(false);
  });

  test("wrong customer: a customer asking for another client's initiative is refused", async () => {
    const err = await denied(authorizeWith(request(USER_TOKEN), { ...MCP, customer: 'Globex' }, loadAs(customer)));
    expect(err.code).toBe('forbidden_customer');
    expect(err.status).toBe(403);
    expect(err.message).toContain('Acme');
  });

  test('wrong customer: one that does not exist gets the same answer', async () => {
    const err = await denied(authorizeWith(request(USER_TOKEN), { ...MCP, customer: 'Initech' }, loadAs(customer)));
    expect(err.code).toBe('forbidden_customer');
  });

  test('wrong role: developer and admin tokens are refused with a readable message', async () => {
    for (const caller of [developer, admin]) {
      const err = await denied(authorizeWith(request(USER_TOKEN), MCP, loadAs(caller)));
      expect(err.code).toBe('forbidden_role');
      expect(err.status).toBe(403);
      expect(err.message).toContain('only for customers and stakeholders');
      expect(err.message).toContain(caller.email);
      expect(err.message).toContain('sign in with a customer or stakeholder account');
    }
    const err = await denied(authorizeWith(request(USER_TOKEN), MCP, loadAs(developer)));
    expect(err.message).toContain('a Developer account');
  });

  test('wrong role: a stakeholder where only customers are allowed', async () => {
    const err = await denied(authorizeWith(request(USER_TOKEN), { roles: ['customer'] }, loadAs(stakeholder)));
    expect(err.code).toBe('forbidden_role');
    expect(err.message).toContain('only for customers');
  });

  test('valid customer: their own initiative, by default or by name, linear_slug or id', async () => {
    const byDefault = await authorizeWith(request(USER_TOKEN), MCP, loadAs(customer));
    expect(byDefault.caller.role).toBe('customer');
    expect(byDefault.initiative).toEqual(ACME);
    expect(byDefault.caller.defaultInitiative).toEqual(ACME);
    for (const ref of ['acme', 'F12C1E4FA44B', ACME.customerId]) {
      const named = await authorizeWith(request(USER_TOKEN), { ...MCP, customer: ref }, loadAs(customer));
      expect(named.initiative).toEqual(ACME);
    }
  });

  test('valid stakeholder: the first assignment by default, any assigned one by name', async () => {
    const byDefault = await authorizeWith(request(USER_TOKEN), MCP, loadAs(stakeholder));
    expect(byDefault.caller.role).toBe('stakeholder');
    expect(byDefault.initiative).toEqual(GLOBEX);
    expect(byDefault.caller.initiatives).toEqual([GLOBEX, ACME]);
    const second = await authorizeWith(request(USER_TOKEN), { ...MCP, customer: 'Acme' }, loadAs(stakeholder));
    expect(second.initiative).toEqual(ACME);
  });

  test('not set up: no portal account, a stakeholder with no assignment, a customer with no client', async () => {
    const noProfile: LoadedCaller = { id: 'auth-only', email: 'x@example.com', profile: null };
    const unassigned: LoadedCaller = { ...stakeholder, profile: { role: 'stakeholder', initiatives: [] } };
    const unlinked: LoadedCaller = { ...customer, profile: { role: 'customer', initiatives: [] } };
    for (const [caller, text] of [
      [noProfile, "doesn't have a portal account"],
      [unassigned, "isn't assigned to any initiative"],
      [unlinked, "isn't linked to an initiative"],
    ] as const) {
      const err = await denied(authorizeWith(request(USER_TOKEN), MCP, loadAs(caller)));
      expect(err.code).toBe('not_set_up');
      expect(err.status).toBe(403);
      expect(err.message).toContain(text);
    }
  });
});

test.describe('MCP tool list per role', () => {
  // The real tools are both roles' today; billing tools (customers only) are
  // the first that won't be.
  const tools: { name: string; roles: readonly McpRole[] }[] = [
    { name: 'whoami', roles: ['customer', 'stakeholder'] },
    { name: 'list_my_initiatives', roles: ['customer', 'stakeholder'] },
    { name: 'get_billing', roles: ['customer'] },
    { name: 'stakeholder_only', roles: ['stakeholder'] },
  ];
  const names = (role: McpRole) => toolsForRole(tools, role).map((t) => t.name);

  test('a customer and a stakeholder see different lists', () => {
    expect(names('customer')).toEqual(['whoami', 'list_my_initiatives', 'get_billing']);
    expect(names('stakeholder')).toEqual(['whoami', 'list_my_initiatives', 'stakeholder_only']);
  });

  test('billing tools are hidden from stakeholders', () => {
    expect(names('stakeholder')).not.toContain('get_billing');
  });
});

test.describe('MCP per-customer switch (SPA-626)', () => {
  const INITECH = { customerId: '33333333-3333-3333-3333-333333333333', name: 'Initech', linearSlug: null, mcpEnabled: false };
  const authorized = async (loaded: LoadedCaller) =>
    (await authorizeWith(request(USER_TOKEN), MCP, loadAs(loaded))).caller;

  test('a customer whose client has it on keeps their initiative', async () => {
    const caller = withMcpEnabledInitiatives(await authorized(customer));
    expect(caller?.initiatives).toEqual([ACME]);
    expect(caller?.defaultInitiative).toEqual(ACME);
  });

  test('a customer whose client has it off is turned away', async () => {
    const off: LoadedCaller = { ...customer, profile: { role: 'customer', initiatives: [INITECH] } };
    expect(withMcpEnabledInitiatives(await authorized(off))).toBeNull();
  });

  test('a stakeholder of a client without it is turned away', async () => {
    const off: LoadedCaller = { ...stakeholder, profile: { role: 'stakeholder', initiatives: [GLOBEX] } };
    expect(withMcpEnabledInitiatives(await authorized(off))).toBeNull();
  });

  test("only the enabled clients' initiatives stay, and the default moves to one of them", async () => {
    // GLOBEX (off) is this stakeholder's default; ACME (on) is the only one left.
    const caller = withMcpEnabledInitiatives(await authorized(stakeholder));
    expect(caller?.initiatives).toEqual([ACME]);
    expect(caller?.defaultInitiative).toEqual(ACME);
  });

  test('the refusal tells the person what to do', () => {
    expect(MCP_NOT_ENABLED_MESSAGE).toMatch(/isn't enabled for your account/);
    expect(MCP_NOT_ENABLED_MESSAGE).toMatch(/Spark & Co contact/);
  });
});
