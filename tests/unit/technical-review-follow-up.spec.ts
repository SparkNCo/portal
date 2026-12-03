import { test, expect } from '@playwright/test';
import { INTRO, STAGE_QUESTION } from '../../supabase/functions/technical-review/engine';
import { prepareOutboundEmail } from '../../supabase/functions/lib/emailCopy';
import {
  FOLLOW_UP_ROLES,
  FOLLOW_UP_STAGES,
  FOLLOW_UP_TEMPLATES,
  FOLLOW_UP_TO,
  fallbackFirstName,
  followUpHtml,
  followUpSubject,
  renderFollowUp,
  type FollowUpRole,
  type FollowUpStage,
} from '../../supabase/functions/technical-review/follow-up/templates';

const BOOKING = 'https://cal.com/kabir-malkani-glnivq/consult';
const BOOKING_TEXT = 'cal.com/kabir-malkani-glnivq/consult';

test.describe('technical review follow-up drafts', () => {
  test('covers every role and stage the questionnaire asks', () => {
    const roles = INTRO.find((q) => q.id === 'intro_role')!.options!.map((o) => o.value);
    const stages = STAGE_QUESTION.options!.map((o) => o.value);
    expect([...FOLLOW_UP_ROLES]).toEqual(roles);
    expect([...FOLLOW_UP_STAGES]).toEqual(stages);
    expect(Object.keys(FOLLOW_UP_TEMPLATES).sort()).toEqual(
      roles.flatMap((role) => stages.map((stage) => `${role}:${stage}`)).sort(),
    );
  });

  test('founder in building mode matches the draft when the company is identified', () => {
    const text = renderFollowUp('founder', 'building', {
      firstName: 'David',
      company: 'Parlay Logic AI',
      world: 'sports betting risk management',
      bookingUrl: BOOKING,
    }).trim();

    expect(text).toBe(
      [
        'Hey David,',
        '',
        "I saw you tried out our technical assessment, and wanted to see if there's anything specific I can help with.",
        '',
        "Pre-MVP is a tricky spot. It's easy to sink a lot of time and money into building the wrong things, or to get stuck figuring out if it'll work with real users.",
        '',
        "If you're open to a 30-minute chat, I'd love to hear more about what you're building over at Parlay Logic AI and the problems you're tackling in sports betting risk management. Here's a link to grab a time:",
        '',
        BOOKING_TEXT,
        '',
        'Thanks,',
        'Kabir',
      ].join('\n'),
    );
  });

  test('leaves the company work out when it could not be identified', () => {
    const text = renderFollowUp('founder', 'building', {
      firstName: 'David',
      company: 'Parlay Logic AI',
      world: null,
      bookingUrl: BOOKING,
    });
    expect(text).toContain("what you're building over at Parlay Logic AI. Here's a link");
    expect(text).not.toContain('problems you');
    expect(text).not.toContain('{{');
  });

  test('leaves out the company name when they did not give one', () => {
    const text = renderFollowUp('founder', 'building', {
      firstName: 'David',
      company: '  ',
      world: null,
      bookingUrl: BOOKING,
    });
    expect(text).toContain("what you're building. Here's a link to grab a time:");
    expect(text).not.toContain('over at');
    expect(text).not.toContain('{{');
  });

  test('every combination renders without leftover tokens', () => {
    for (const role of FOLLOW_UP_ROLES) {
      for (const stage of FOLLOW_UP_STAGES) {
        const text = renderFollowUp(role as FollowUpRole, stage as FollowUpStage, {
          firstName: 'Ada',
          company: 'Acme',
          world: 'clinic scheduling',
          bookingUrl: BOOKING,
        });
        expect(text.startsWith('Hey Ada,')).toBe(true);
        expect(text).toContain(BOOKING_TEXT);
        expect(text).toContain("over at Acme and the problems you're tackling in clinic scheduling");
        expect(text).not.toContain('{{');
        expect(followUpHtml(text)).not.toContain('{{');
      }
    }
  });

  test('the draft goes to Kabir, with the company in the subject', () => {
    expect(FOLLOW_UP_TO).toBe('kabir@buildwithspark.co');
    const subject = followUpSubject('Parlay Logic AI');
    expect(subject).toBe('Your technical assessment – Parlay Logic AI');
    expect(prepareOutboundEmail(subject, '<p>Hey David,</p>').subject).toBe('Your Technical Assessment – Parlay Logic AI');
    expect(followUpSubject('  ')).toBe('Your technical assessment');
  });

  test('a full name falls back to the first word when the model is unavailable', () => {
    expect(fallbackFirstName('David Mattox')).toBe('David');
    expect(fallbackFirstName('dr. ada lovelace')).toBe('Ada');
  });
});
