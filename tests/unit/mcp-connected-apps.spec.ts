import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { clientMcpEnabled, mcpEnabled, mcpServerUrl, showConnectedApps } from '../../lib/mcp';

// The "Connected apps" panel (SPA-622): who gets it, and only where this
// deployment offers the MCP server.

test.describe('Connected apps panel', () => {
  // Profiles as the users function returns them: a customer's own client
  // flag on the profile, a stakeholder's on each assignment.
  const customerOn = { role: 'customer', mcp_enabled: true };
  const stakeholderOn = { role: 'stakeholder', assignment_id: [{ mcp_enabled: true }] };

  test('customers and stakeholders get it; developers, admins and unknown roles do not', () => {
    expect(showConnectedApps(customerOn, true)).toBe(true);
    expect(showConnectedApps(stakeholderOn, true)).toBe(true);
    for (const role of ['developer', 'admin', '', null, undefined]) {
      expect(showConnectedApps({ role, mcp_enabled: true, assignment_id: [{ mcp_enabled: true }] }, true)).toBe(false);
    }
    expect(showConnectedApps(null, true)).toBe(false);
  });

  test('not rendered for anyone when MCP is disabled for the deployment', () => {
    for (const role of ['customer', 'stakeholder', 'developer', 'admin']) {
      expect(showConnectedApps({ role, mcp_enabled: true, assignment_id: [{ mcp_enabled: true }] }, false)).toBe(false);
    }
  });

  test("hidden when the user's client hasn't got MCP enabled (SPA-626)", () => {
    expect(showConnectedApps({ role: 'customer', mcp_enabled: false }, true)).toBe(false);
    expect(showConnectedApps({ role: 'customer' }, true)).toBe(false);
    expect(showConnectedApps({ role: 'stakeholder', assignment_id: [{ mcp_enabled: false }] }, true)).toBe(false);
    expect(showConnectedApps({ role: 'stakeholder', assignment_id: [] }, true)).toBe(false);
    // A stakeholder's flag comes from their assignment, not from the profile.
    expect(clientMcpEnabled({ role: 'stakeholder', mcp_enabled: true, assignment_id: [] })).toBe(false);
  });

  test('MCP is on unless the build sets NEXT_PUBLIC_MCP_DISABLED to "true" (the Dockerfile does)', () => {
    expect(mcpEnabled('true')).toBe(false);
    for (const flag of [undefined, '', 'false', '1', 'TRUE']) {
      expect(mcpEnabled(flag)).toBe(true);
    }
  });

  test('the Dockerfile turns it off', () => {
    const dockerfile = readFileSync(join(__dirname, '../../Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/^\s*NEXT_PUBLIC_MCP_DISABLED=true\b/m);
  });

  test('the connector URL is the MCP function of this Supabase', () => {
    expect(mcpServerUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co/functions/v1/mcp');
    expect(mcpServerUrl('http://localhost:8000/')).toBe('http://localhost:8000/functions/v1/mcp');
  });
});
