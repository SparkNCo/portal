// What a chat is about (SPA-647): a ticket, a release, a project, a document
// or the initiative in general. One chat per topic per customer: its group id
// is built from the topic, so starting a chat about something that already
// has one finds that one instead of making a second.
// No imports, so the unit tests load it directly (tests/unit/chat-topics.spec.ts).

export type ChatTopicType = "ticket" | "release" | "project" | "document" | "general";

export type ChatTopic = {
  type: ChatTopicType;
  // The ticket's or project's id, the release's number ("2.0"), the
  // document's id. For "general", the name typed for it: empty for the
  // customer's one General chat.
  id: string;
  // How the topic reads: the ticket's title, "Release 2.0", the project's or
  // the document's name.
  label: string;
};

// In the order "What is this chat for?" lists them.
export const CHAT_TOPIC_TYPES: { type: ChatTopicType; label: string }[] = [
  { type: "ticket", label: "Ticket" },
  { type: "release", label: "Release" },
  { type: "project", label: "Project" },
  { type: "document", label: "Document" },
  { type: "general", label: "General" },
];

// CometChat group ids: letters, digits and underscores only.
const safe = (value: string) => value.replaceAll(/[^a-zA-Z0-9]/g, "_").toLowerCase();

// A General chat's name: the one typed, else "General".
const generalName = (name: string) => name.trim() || "General";

// A ticket's chat keeps the id its Chat tab has always used (issue_<id>, see
// getOrCreateIssueGroup.ts), so both find the same chat. The rest are per
// customer: "release_<customer>_2_0", "general_<customer>".
// A named General chat is its own, by name ("general_<customer>_standup"):
// the same name finds it again. Unnamed or "General" is the customer's one
// General chat, as before names.
export function topicGuid(customerId: string, topic: Pick<ChatTopic, "type" | "id">): string {
  if (topic.type === "ticket") {
    return `issue_${safe(topic.id)}`;
  }
  if (topic.type === "general") {
    const name = generalName(topic.id);
    return name.toLowerCase() === "general"
      ? `general_${safe(customerId)}`
      : `general_${safe(customerId)}_${safe(name)}`;
  }
  return `${topic.type}_${safe(customerId)}_${safe(topic.id)}`;
}

// The chat's name in the list.
export function topicChatName(topic: ChatTopic): string {
  if (topic.type === "general") {
    return generalName(topic.id);
  }
  if (topic.type === "release") {
    return `Release ${topic.id}`;
  }
  return topic.label.trim() || "Chat";
}

// What the person creating it is told when the chat was already there.
export function existingChatMessage(outcome: "joined" | "member", name: string): string {
  return outcome === "joined"
    ? `There was already a chat for this: you've been added to "${name}".`
    : `You're already in the chat for this: "${name}".`;
}
