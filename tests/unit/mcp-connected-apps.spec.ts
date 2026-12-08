import { test, expect } from '@playwright/test';
import { mcpEnabled, mcpServerUrl, showConnectedApps } from '../../lib/mcp';

// The "Connected apps" panel (SPA-622): who gets it, and only where this
// deployment offers the MCP server.

test.describe('Connected apps panel', () => {
  test('customers and stakeholders get it; developers, admins and unknown roles do not', () => {
    expect(showConnectedApps('customer', true)).toBe(true);
    expect(showConnectedApps('stakeholder', true)).toBe(true);
    for (const role of ['developer', 'admin', '', null, undefined]) {
      expect(showConnectedApps(role, true)).toBe(false);
    }
  });

  test('not rendered for anyone when MCP is disabled for the deployment', () => {
    for (const role of ['customer', 'stakeholder', 'developer', 'admin']) {
      expect(showConnectedApps(role, false)).toBe(false);
    }
  });

  test('MCP is on only when the build sets NEXT_PUBLIC_MCP_ENABLED to "true"', () => {
    expect(mcpEnabled('true')).toBe(true);
    for (const flag of [undefined, '', 'false', '1', 'TRUE']) {
      expect(mcpEnabled(flag)).toBe(false);
    }
  });

  test('the connector URL is the MCP function of this Supabase', () => {
    expect(mcpServerUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co/functions/v1/mcp');
    expect(mcpServerUrl('http://localhost:8000/')).toBe('http://localhost:8000/functions/v1/mcp');
  });
});
