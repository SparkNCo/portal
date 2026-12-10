import { test, expect } from '@playwright/test';
import {
  CHAT_TOPIC_TYPES,
  existingChatMessage,
  topicChatName,
  topicGuid,
} from '../../components/chat/CometChat/chatTopics';

// SPA-647: what a chat is about decides its group id, so starting a chat about
// something that already has one finds that one.

const customer = '0b7e2c1a-1111-2222-3333-444455556666';

test.describe('chat topics', () => {
  test('"What is this chat for?" lists the five kinds, General last', () => {
    expect(CHAT_TOPIC_TYPES.map((t) => t.label)).toEqual(['Ticket', 'Release', 'Project', 'Document', 'General']);
  });

  test('a ticket keeps the id its Chat tab uses, whatever the customer', () => {
    expect(topicGuid(customer, { type: 'ticket', id: 'abc-123' })).toBe('issue_abc_123');
    expect(topicGuid('other', { type: 'ticket', id: 'abc-123' })).toBe('issue_abc_123');
  });

  test('the rest are one per customer and topic, in CometChat-safe characters', () => {
    const release = topicGuid(customer, { type: 'release', id: '2.0' });
    expect(release).toBe('release_0b7e2c1a_1111_2222_3333_444455556666_2_0');
    expect(release).toMatch(/^[a-z0-9_]+$/);
    expect(topicGuid(customer, { type: 'release', id: '2.0' })).toBe(release);
    expect(topicGuid('another', { type: 'release', id: '2.0' })).not.toBe(release);
    expect(topicGuid(customer, { type: 'project', id: 'p-1' })).toBe(`project_${customer.replaceAll('-', '_')}_p_1`);
    expect(topicGuid(customer, { type: 'document', id: '42' })).toBe(`document_${customer.replaceAll('-', '_')}_42`);
  });

  test('General unnamed is one chat per customer', () => {
    const general = `general_${customer.replaceAll('-', '_')}`;
    expect(topicGuid(customer, { type: 'general', id: '' })).toBe(general);
    expect(topicGuid(customer, { type: 'general', id: '  ' })).toBe(general);
    expect(topicGuid(customer, { type: 'general', id: 'general' })).toBe(general);
  });

  test('a named General chat is its own, found again by its name', () => {
    const standup = topicGuid(customer, { type: 'general', id: 'Weekly standup' });
    expect(standup).toBe(`general_${customer.replaceAll('-', '_')}_weekly_standup`);
    expect(topicGuid(customer, { type: 'general', id: ' weekly STANDUP ' })).toBe(standup);
    expect(topicGuid('another', { type: 'general', id: 'Weekly standup' })).not.toBe(standup);
  });

  test('chat names', () => {
    expect(topicChatName({ type: 'general', id: '', label: 'General' })).toBe('General');
    expect(topicChatName({ type: 'general', id: ' Weekly standup ', label: '' })).toBe('Weekly standup');
    expect(topicChatName({ type: 'release', id: '2.0', label: 'Release 2.0' })).toBe('Release 2.0');
    expect(topicChatName({ type: 'project', id: 'p', label: ' Admin Dashboard ' })).toBe('Admin Dashboard');
    expect(topicChatName({ type: 'document', id: '1', label: '' })).toBe('Chat');
  });

  test('says whether they were added to the existing chat or were already in it', () => {
    expect(existingChatMessage('joined', 'Release 2.0')).toContain("you've been added");
    expect(existingChatMessage('member', 'Release 2.0')).toContain("You're already in");
  });
});
