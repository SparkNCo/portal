import { test, expect } from '@playwright/test';
import { canonicalJson, hashInput, oauthClientId, outcomeOf } from '../../supabase/functions/mcp/auditRecord';

// What the MCP audit log keeps of a tool call (SPA-623): a hash of the
// arguments, never the arguments, and the outcome read from the answer.

const toolError = (code: string) => ({
  jsonrpc: '2.0',
  id: 1,
  result: { isError: true, structuredContent: { error: { code, message: 'x' } }, content: [{ type: 'text', text: '{}' }] },
});

test.describe('MCP audit record', () => {
  test('the same arguments in any key order hash the same', async () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"x":2,"y":1}]},"b":1}');
    expect(await hashInput({ a: 1, b: 'two' })).toBe(await hashInput({ b: 'two', a: 1 }));
    expect(await hashInput({ a: 1 })).not.toBe(await hashInput({ a: 2 }));
    expect(await hashInput(undefined)).toBe(await hashInput({}));
  });

  test('the hash does not contain the arguments', async () => {
    const hash = await hashInput({ note: 'customer secret plan' });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('secret');
  });

  test('reads the outcome from the answer', () => {
    expect(outcomeOf({ jsonrpc: '2.0', id: 1, result: { content: [], structuredContent: {} } })).toBe('ok');
    for (const code of ['rate_limited', 'forbidden', 'not_found', 'invalid_input', 'internal']) {
      expect(outcomeOf(toolError(code))).toBe(code);
    }
    // The SDK's own answers, before any handler runs.
    const sdkError = (text: string) => ({ id: 1, result: { isError: true, content: [{ type: 'text', text }] } });
    expect(outcomeOf(sdkError('MCP error -32602: Input validation error: Invalid arguments for tool x'))).toBe('invalid_input');
    expect(outcomeOf(sdkError('MCP error -32602: Tool no_such_tool not found'))).toBe('unknown_tool');
    expect(outcomeOf({ id: 1, error: { code: -32602, message: 'Tool x not found' } })).toBe('unknown_tool');
    expect(outcomeOf({ id: 1, error: { code: -32602, message: 'bad params' } })).toBe('invalid_input');
    expect(outcomeOf({ id: 1, error: { code: -32603, message: 'boom' } })).toBe('error');
    expect(outcomeOf(null)).toBe('error');
  });

  test('reads the OAuth client from the token, null for a portal session', () => {
    const jwt = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
    expect(oauthClientId(jwt({ sub: 'u', client_id: 'abc-123' }))).toBe('abc-123');
    expect(oauthClientId(jwt({ sub: 'u' }))).toBeNull();
    expect(oauthClientId('not-a-jwt')).toBeNull();
    expect(oauthClientId('')).toBeNull();
  });
});
