import { test, expect } from '@playwright/test';
import {
  budgetLabel,
  buildLeads,
  callAt,
  funnel,
  leadName,
  type LeadRow,
  type LeadsOverview,
} from '../../lib/admin-leads';

// Admin → Insights → Leads (SPA-610): each lead's steps and the funnel, from
// the rows supabase/functions/lead/adminOverview.ts returns.

const lead = (over: Partial<LeadRow> & { lead_id: string }): LeadRow => ({
  created_at: '2026-11-01T10:00:00Z',
  first_name: null,
  last_name: null,
  email: null,
  company: null,
  industry: null,
  budget_min: null,
  budget_max: null,
  role: null,
  stage: null,
  build_scale: null,
  booking_status: null,
  formatted_date: null,
  selected_date: null,
  selected_time: null,
  ...over,
});

const overview: LeadsOverview = {
  leads: [
    // All the way to an account.
    lead({ lead_id: 'a', first_name: 'Ana', last_name: 'Ruiz', email: 'ana@acme.com', booking_status: 'confirmed', formatted_date: '2026-11-05T15:00:00Z', budget_min: 5000, budget_max: 10000 }),
    // Assessment only.
    lead({ lead_id: 'b', email: 'bo@globex.com' }),
    // Contact form only, nothing else.
    lead({ lead_id: 'c', company: 'Initech' }),
  ],
  reviews: [
    { lead_id: 'a', created_at: '2026-11-01T10:05:00Z', completed_at: '2026-11-01T10:20:00Z', overall_score: 62 },
    { lead_id: 'b', created_at: '2026-11-02T09:00:00Z', completed_at: null, overall_score: null },
  ],
  proposals: [
    { proposal_id: 'P1', lead_id: 'a', created_at: '2026-11-06T12:00:00Z', stage: 'sent', signed_at: '2026-11-08T08:00:00Z' },
  ],
  accounts: [{ customer_id: 'cust-1', clientName: 'Acme', created_at: '2026-11-09T11:00:00Z', proposal_id: 'P1' }],
  truncated: false,
};

test.describe('admin leads', () => {
  const [ana, bo, initech] = buildLeads(overview);

  test('a lead that went all the way has every step, in order', () => {
    expect(ana!.steps).toEqual({ lead: true, assessed: true, call: true, proposal: true, signed: true, account: true });
    expect(ana!.furthest).toBe('account');
    expect(ana!.account).toBe('Acme');
    expect(ana!.events.map((e) => e.label)).toEqual([
      'Became a lead',
      'Started the assessment',
      'Finished the assessment',
      'Call booked',
      'Proposal created',
      'Proposal signed',
      'Portal account created',
    ]);
    expect(ana!.events.find((e) => e.label === 'Finished the assessment')?.detail).toBe('Score 62/100');
  });

  test('how it came in: the assessment, else the contact form', () => {
    expect([ana!.via, bo!.via, initech!.via]).toEqual(['Assessment', 'Assessment', 'Contact form']);
  });

  test('an unfinished assessment counts as taken but has no finish event', () => {
    expect(bo!.steps.assessed).toBe(true);
    expect(bo!.events.map((e) => e.label)).toEqual(['Became a lead', 'Started the assessment']);
    expect(bo!.furthest).toBe('assessed');
  });

  test('the funnel counts each step against all the leads', () => {
    const f = funnel([ana!, bo!, initech!]);
    expect(f.map((s) => [s.id, s.count])).toEqual([
      ['lead', 3],
      ['assessed', 2],
      ['call', 1],
      ['proposal', 1],
      ['signed', 1],
      ['account', 1],
    ]);
    expect(f[1]!.share).toBeCloseTo(2 / 3);
    expect(funnel([]).every((s) => s.share === 0)).toBe(true);
  });

  test('names fall back to the email, then the company', () => {
    expect(leadName({ first_name: ' Ana ', last_name: null, email: 'x@y.z', company: null })).toBe('Ana');
    expect(leadName({ first_name: null, last_name: null, email: 'bo@globex.com', company: 'Globex' })).toBe('bo@globex.com');
    expect(leadName({ first_name: null, last_name: null, email: null, company: null })).toBe('Unnamed lead');
  });

  test('budget ranges read like the form', () => {
    expect(budgetLabel(5000, 10000)).toBe('$5k–$10k');
    expect(budgetLabel(2500, null)).toBe('$2.5k+');
    expect(budgetLabel(null, 800)).toBe('up to $800');
    expect(budgetLabel(null, null)).toBeNull();
  });

  test('the call date: the timestamp, else the picked date and time', () => {
    expect(callAt({ formatted_date: '2026-11-05T15:00:00Z', selected_date: 'x', selected_time: 'y' })).toBe('2026-11-05T15:00:00Z');
    expect(callAt({ formatted_date: null, selected_date: 'Nov 5', selected_time: '3pm' })).toBe('Nov 5 3pm');
    expect(callAt({ formatted_date: null, selected_date: null, selected_time: null })).toBeNull();
  });
});
