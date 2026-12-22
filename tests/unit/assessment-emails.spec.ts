import { test, expect } from '@playwright/test';
import {
  ASSESSMENT_LINK_SUBJECT,
  CONSULT_BOOKING_URL,
  LEAD_CONSULT_SUBJECT,
  assessmentLinkEmail,
  leadConsultEmail,
} from '../../supabase/functions/email-assessment-link/email';

const CONSULT_COPY = 'book a consult to review your system or initiate your code scan';

test.describe('assessment and lead consult emails', () => {
  test('assessment link email keeps the continue button and adds the consult link', () => {
    const mail = assessmentLinkEmail({
      name: 'Ada',
      link: 'https://example.com/assessment/resume',
    });

    expect(mail.subject).toBe(ASSESSMENT_LINK_SUBJECT);
    expect(mail.html).toContain('Hi Ada,');
    expect(mail.html).toContain('Continue your assessment');
    expect(mail.html).toContain('https://example.com/assessment/resume');
    expect(mail.html).toContain(CONSULT_COPY);
    expect(mail.html).toContain(CONSULT_BOOKING_URL);
    expect(mail.html).toContain('Book a consult');
  });

  test('lead consult email has the booking link and no assessment button', () => {
    const mail = leadConsultEmail({ name: 'Ada' });

    expect(mail.subject).toBe(LEAD_CONSULT_SUBJECT);
    expect(mail.html).toContain('Hi Ada,');
    expect(mail.html).toContain(CONSULT_COPY);
    expect(mail.html).toContain(CONSULT_BOOKING_URL);
    expect(mail.html).not.toContain('Continue your assessment');
  });
});
