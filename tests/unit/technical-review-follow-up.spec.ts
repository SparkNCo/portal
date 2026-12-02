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

  test('founder in building mode matches the draft Kabir forwards', () => {
    const text = renderFollowUp('founder', 'building', {
      firstName: 'David',
      company: 'Parlay Logic AI',
      world: 'sports betting',
      bookingUrl: BOOKING,
    }).trim();

    expect(text).toBe(
      [
        'Hey David,',
        '',
        'I noticed that you tried out our technical assessment, and was wondering if there were any specific concerns you needed help with.',
        '',
        "I see you put down that you're the founder over at Parlay Logic AI, so I'm sure you're juggling a lot on top of being in software building mode.",
        '',
        "Would love to chat and see how I can help, or at the least learn a bit more about the world of sports betting. Here's a link if you'd like to book a call:",
        '',
        BOOKING,
        '',
        'Thanks,',
        'Kabir',
      ].join('\n'),
    );
  });

  test('leaves out company and industry when we do not have them', () => {
    const text = renderFollowUp('founder', 'building', {
      firstName: 'David',
      company: '  ',
      world: null,
      bookingUrl: BOOKING,
    });
    expect(text).toContain("you're the founder, so I'm sure you're juggling a lot");
    expect(text).toContain('how I can help. Here');
    expect(text).not.toContain('over at');
    expect(text).not.toContain('world of');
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
        expect(text).toContain(BOOKING);
        expect(text).toContain('world of clinic scheduling');
        expect(text).not.toContain('{{');
        expect(followUpHtml(text)).not.toContain('{{');
      }
    }
  });

  test('the draft goes to Kabir, with the lead address only in the subject', () => {
    expect(FOLLOW_UP_TO).toBe('kabir@buildwithspark.co');
    const subject = followUpSubject('david.mattox@example.com');
    expect(subject).toBe('New Technical Review Lead: david.mattox@example.com');
    expect(prepareOutboundEmail(subject, '<p>Hey David,</p>').subject).toBe(subject);
  });

  test('a full name falls back to the first word when the model is unavailable', () => {
    expect(fallbackFirstName('David Mattox')).toBe('David');
    expect(fallbackFirstName('dr. ada lovelace')).toBe('Ada');
  });
});
