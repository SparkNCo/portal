import { CometChat } from "@cometchat/chat-sdk-javascript";
import { COMETCHAT_CONSTANTS } from "./constants";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import { type ChatTopic, topicChatName, topicGuid } from "./chatTopics";

const groupCreationInFlight = new Map<string, Promise<CometChat.Group>>();

// Same rationale as useCometChat.ts's SUPPORT_OWNER_UID: CometChat makes the
// creator the group's owner, and an owner can't leave without transferring
// ownership first — hand it off to the fixed staff account so whoever
// started the issue thread can still leave it later.
const SUPPORT_OWNER_UID = process.env.NEXT_PUBLIC_COMET_ADMIN_UID as string | undefined;

async function resolveGroupName(baseTitle: string): Promise<string> {
  const groupsReq = new CometChat.GroupsRequestBuilder().setLimit(100).build();
  let allGroups: CometChat.Group[] = [];
  try {
    allGroups = await groupsReq.fetchNext();
  } catch {}
  const taken = new Set(allGroups.map((g) => g.getName()));
  if (!taken.has(baseTitle)) return baseTitle;
  let n = 2;
  while (taken.has(`${baseTitle} ${n}`)) n++;
  return `${baseTitle} ${n}`;
}

async function fetchAssigneeUids(url: string, memberUids: Set<string>) {
  const res = await fetch(url, { headers: API_JSON_HEADERS });
  const assignees: any[] = await res.json();
  assignees.filter((a) => a.user_id).forEach((a) => memberUids.add(a.user_id));
}

// clientName shows up formatted differently depending on which flow produced
// it (raw vs slugified at onboarding) — fold case/spaces/hyphens so a slug
// from either flow still matches (same rationale as use-pinned-panels.ts).
function normalizeSlug(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[\s-]+/g, "-");
}

// Resolves a customer's own portal user id from their clientName-based slug
// — needed when a developer/admin (not the customer) sends the first
// message on an issue's chat, so the group can still be tagged with the
// right customer for admin's chat filter.
async function resolveCustomerIdBySlug(slug: string): Promise<string | null> {
  try {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`,
      { headers: API_JSON_HEADERS },
    );
    const customers: { id: string; clientName: string }[] = await res.json();
    const match = customers.find(
      (c) => c.clientName && normalizeSlug(c.clientName) === normalizeSlug(slug),
    );
    return match?.id ?? null;
  } catch {
    return null;
  }
}

function buildGroupGuid(issueId: string): string {
  const safeId = issueId.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
  return `issue_${safeId}`;
}

/** Looks up the issue's CometChat group without creating one. Returns null if no one has sent a message yet. */
export async function getExistingIssueGroup(issueId: string): Promise<CometChat.Group | null> {
  try {
    return await CometChat.getGroup(buildGroupGuid(issueId));
  } catch {
    return null;
  }
}

async function buildIssueGroup(
  issueId: string,
  issueTitle: string,
  profile: any,
  slug?: string,
): Promise<CometChat.Group> {
  const deterministicGuid = buildGroupGuid(issueId);

  try {
    return await CometChat.getGroup(deterministicGuid);
  } catch {}

  return createGroupWithPeople({
    guid: deterministicGuid,
    name: await resolveGroupName(issueTitle),
    // issueId: lets the Chat page link the group to its ticket (ChatTicketLink).
    metadata: { issueId },
    profile,
    slug,
  });
}

// Who goes in a new chat, and the customer it's tagged with (so
// admins/developers viewing that customer's chats find it — same metadata
// shape as useCometChat.ts's createSupportGroup): the creator, the staff
// account, the customer and everyone assigned to them. Best-effort: a failed
// lookup leaves those people out.
async function peopleOf(
  profile: any,
  customerId?: string,
  slug?: string,
): Promise<{ memberUids: Set<string>; resolvedCustomerId?: string }> {
  const memberUids = new Set<string>();
  if (profile?.id) memberUids.add(profile.id);
  if (SUPPORT_OWNER_UID) memberUids.add(SUPPORT_OWNER_UID);
  const assignmentsUrl = (id: string, onlyDev = false) =>
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?customer_id=${id}${onlyDev ? "&onlyDev=true" : ""}`;

  try {
    if (profile?.role === "stakeholder") {
      const stakeholderRes = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?developer=${profile.id}`,
        { headers: API_JSON_HEADERS },
      );
      const stakeholderAssignments: any[] = await stakeholderRes.json();
      const customerIds: string[] = stakeholderAssignments.map((a) => a.customer_id).filter(Boolean);
      if (customerIds.length === 0) {
        return { memberUids };
      }
      customerIds.forEach((id) => memberUids.add(id));
      await fetchAssigneeUids(assignmentsUrl(customerIds[0]!, true), memberUids);
      return { memberUids, resolvedCustomerId: customerIds[0] };
    }
    if (profile?.role === "customer") {
      await fetchAssigneeUids(assignmentsUrl(profile.id), memberUids);
      return { memberUids, resolvedCustomerId: profile.id };
    }
    // Developer/admin: the customer picked (`customerId`), else the one the
    // page's own slug belongs to — not the creator's id, which isn't a
    // customer_id at all here.
    const picked = customerId ?? (slug ? await resolveCustomerIdBySlug(slug) : null);
    if (!picked) {
      return { memberUids };
    }
    memberUids.add(picked);
    await fetchAssigneeUids(assignmentsUrl(picked), memberUids);
    return { memberUids, resolvedCustomerId: picked };
  } catch {
    return { memberUids, resolvedCustomerId: profile?.role === "customer" ? profile.id : undefined };
  }
}

// Creates the group `guid` with the people of its customer as members: the
// creator, the customer and everyone assigned to them (resolved from the
// creator's role, or from `customerId` / the page's `slug`), then hands
// ownership to the staff account so the creator can leave it later. Tagged
// with the customer, so each customer's chat list finds it.
async function createGroupWithPeople({
  guid,
  name,
  metadata,
  profile,
  slug,
  customerId,
}: {
  guid: string;
  name: string;
  metadata: Record<string, unknown>;
  profile: any;
  slug?: string;
  customerId?: string;
}): Promise<CometChat.Group> {
  const deterministicGuid = guid;
  const { memberUids, resolvedCustomerId } = await peopleOf(profile, customerId, slug);

  await Promise.all(
    Array.from(memberUids).map(async (uid) => {
      try {
        await CometChat.getUser(uid);
      } catch (e: any) {
        if (e?.code === "ERR_UID_NOT_FOUND") {
          const u = new CometChat.User(uid);
          u.setName(uid);
          await CometChat.createUser(u, COMETCHAT_CONSTANTS.AUTH_KEY);
        }
      }
    }),
  );

  const group = new CometChat.Group(deterministicGuid, name, CometChat.GROUP_TYPE.PUBLIC, "");
  group.setMetadata({ ...(resolvedCustomerId && { customerId: resolvedCustomerId }), ...metadata });
  const members = Array.from(memberUids).map(
    (uid) => new CometChat.GroupMember(uid, CometChat.GROUP_MEMBER_SCOPE.PARTICIPANT),
  );

  const response = await CometChat.createGroupWithMembers(group, members, []);

  if (SUPPORT_OWNER_UID && profile?.id !== SUPPORT_OWNER_UID) {
    try {
      await CometChat.transferGroupOwnership(deterministicGuid, SUPPORT_OWNER_UID);
    } catch (transferErr) {
      console.error("Failed to transfer issue group ownership:", transferErr);
    }
  }

  return (response as any).group ?? response;
}

// The customer a chat started by this person belongs to: the one picked
// (developers/admins), the customer themself, a stakeholder's customer, or
// the one the page's slug belongs to.
async function customerOf(profile: any, customerId?: string, slug?: string): Promise<string | null> {
  if (customerId) {
    return customerId;
  }
  if (profile?.role === "customer") {
    return profile.id;
  }
  if (profile?.role === "stakeholder") {
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assignments?developer=${profile.id}`,
        { headers: API_JSON_HEADERS },
      );
      const assignments: any[] = await res.json();
      const id = assignments.map((a) => a.customer_id).find(Boolean);
      if (id) {
        return id;
      }
    } catch {}
  }
  return slug ? resolveCustomerIdBySlug(slug) : null;
}

export type TopicGroupOutcome = "created" | "joined" | "member";

type TopicPlace = { customerId?: string; slug?: string };

async function topicGroupGuid(topic: ChatTopic, profile: any, { customerId, slug }: TopicPlace) {
  const customer = await customerOf(profile, customerId, slug);
  if (!customer && topic.type !== "ticket") {
    throw new Error("Couldn't tell which project this chat is for");
  }
  return { customer, guid: topicGuid(customer ?? "", topic) };
}

async function groupOrNull(guid: string): Promise<CometChat.Group | null> {
  try {
    return await CometChat.getGroup(guid);
  } catch {
    return null;
  }
}

// The chat a topic already has, if any: so "New Chat" can say so before
// opening it (General: "Open it", or pick another name).
export async function findTopicGroup(topic: ChatTopic, profile: any, place: TopicPlace): Promise<CometChat.Group | null> {
  const { guid } = await topicGroupGuid(topic, profile, place);
  return groupOrNull(guid);
}

// "New Chat" about a topic (SPA-647): its chat if there's one already —
// joining it when they aren't in it (any member can leave a chat, and
// start it again later) — else a new one with the customer's people in it.
// Never a second chat for the same topic: a General chat's name is its id,
// so a name already taken opens that chat.
export async function openTopicGroup(
  topic: ChatTopic,
  profile: any,
  { customerId, slug }: TopicPlace,
): Promise<{ group: CometChat.Group; outcome: TopicGroupOutcome }> {
  const { customer, guid } = await topicGroupGuid(topic, profile, { customerId, slug });

  const existing = await groupOrNull(guid);
  if (existing) {
    if (existing.getHasJoined()) {
      return { group: existing, outcome: "member" };
    }
    await CometChat.joinGroup(guid, CometChat.GROUP_TYPE.PUBLIC as unknown as CometChat.GroupType, "");
    return { group: await CometChat.getGroup(guid), outcome: "joined" };
  }

  const name = topic.type === "ticket" ? await resolveGroupName(topicChatName(topic)) : topicChatName(topic);
  const group = await createGroupWithPeople({
    guid,
    name,
    // issueId: a ticket's chat links to its ticket (ChatTicketLink). topic:
    // what the chat is about, for anything that needs to tell later.
    metadata: {
      ...(topic.type === "ticket" && { issueId: topic.id }),
      topic: { type: topic.type, id: topic.id },
      ...(slug && { projectSlug: slug }),
    },
    profile,
    slug,
    customerId: customer ?? undefined,
  });
  return { group, outcome: "created" };
}

export function getOrCreateIssueGroup(
  issueId: string,
  issueTitle: string,
  profile: any,
  slug?: string,
): Promise<CometChat.Group> {
  if (groupCreationInFlight.has(issueId)) {
    return groupCreationInFlight.get(issueId)!;
  }
  const promise = buildIssueGroup(issueId, issueTitle, profile, slug);
  groupCreationInFlight.set(issueId, promise);
  // The caller gets `promise` itself (and its failure); this one only cleans up.
  promise.finally(() => groupCreationInFlight.delete(issueId)).catch(() => {});
  return promise;
}
