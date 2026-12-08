"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { CometChat } from "@cometchat/chat-sdk-javascript";
import { Users } from "lucide-react";
import { ChatSpinner } from "./ChatSpinner";
import { MessageBubble } from "./MessageBubble";
import { getMessageDate, mergeMessages, memberChangeText, replaceMessage, sendGroupMessages, withoutActions } from "./chatUtils";
import { useMemberChanges } from "./useMemberChanges";
import { MemberChangeLine } from "../MemberChangeLine";
import { DateDivider, markDayStarts } from "../DateDivider";
import { ChatComposer } from "../ChatComposer";
import { useGroupMembers } from "./useGroupMembers";
import { mentionablePeople } from "../mentions";
import { useMessageReplies } from "./useMessageReplies";
import { MESSAGES_PAGE_SIZE, useOlderMessages } from "./useOlderMessages";
import { ChatTicketLink } from "../ChatTicketLink";
import { issueIdFromGroupGuid } from "@/lib/chat-ticket";

// Who sent a CometChat message (SDK object or raw payload).
const senderUidOf = (m: any): string | undefined => m?.getSender?.()?.getUid?.() ?? m?.sender?.uid;

type Props = Readonly<{
  user: CometChat.User;
  group: CometChat.Group;
  /** A message was just sent here (the chat list moves this chat to the top). */
  onActivity?: () => void;
}>;

export default function GroupChat({ user, group, onActivity }: Props) {
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const guid = group.getGuid();
  // The group's people: who can be @mentioned (everyone but the user), and
  // the names behind the mentions in its messages.
  const members = useGroupMembers(guid);
  const mentionOptions = mentionablePeople(members, user.getUid());
  // Replying to a message (quoting it), and jumping to a quoted one.
  const replies = useMessageReplies(messages, members);
  // "Load earlier messages": the chat opens with only its latest ones.
  const older = useOlderMessages(replies.listRef, setMessages);
  // Someone leaving it while it's open (SPA-647).
  useMemberChanges(guid, setMessages);

  useEffect(() => {
    fetchMessages();
  }, [guid]);

  useEffect(() => {
    const listenerId = `group-chat-${guid}`;
    CometChat.addMessageListener(
      listenerId,
      new CometChat.MessageListener({
        onTextMessageReceived: (msg: CometChat.TextMessage) => {
          if (msg.getReceiverId() === guid) {
            setMessages((prev) => mergeMessages(prev, [msg]));
          }
        },
        onMediaMessageReceived: (msg: CometChat.MediaMessage) => {
          if (msg.getReceiverId() === guid) {
            setMessages((prev) => mergeMessages(prev, [msg]));
          }
        },
        // Someone edited or deleted a message: swap it in place.
        onMessageEdited: (msg: CometChat.BaseMessage) => {
          if (msg.getReceiverId() === guid) {
            setMessages((prev) => replaceMessage(prev, msg));
          }
        },
        onMessageDeleted: (msg: CometChat.BaseMessage) => {
          if (msg.getReceiverId() === guid) {
            setMessages((prev) => replaceMessage(prev, msg));
          }
        },
      }),
    );
    return () => {
      CometChat.removeMessageListener(listenerId);
    };
  }, [guid]);

  useEffect(() => {
    // Older messages were just added on top: stay where the user is.
    if (older.keepPositionRef.current) {
      older.keepPositionRef.current = false;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const fetchMessages = async () => {
    try {
      setLoading(true);
      if (!group.getHasJoined()) {
        await CometChat.joinGroup(guid, CometChat.GROUP_TYPE.PUBLIC as unknown as CometChat.GroupType, "");
      }
      const req = new CometChat.MessagesRequestBuilder()
        .setGUID(guid)
        .setLimit(MESSAGES_PAGE_SIZE)
        .build();
      const page = await req.fetchPrevious();
      older.started(req, page);
      const msgs = withoutActions(page);
      setMessages(msgs);
    } catch (err) {
      console.error("Fetch group messages error:", err);
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async (text: string, files: File[]) => {
    try {
      const sent = await sendGroupMessages(guid, text, files, replies.replyToId);
      replies.cancelReply();
      setMessages((prev) => mergeMessages(prev, sent));
      onActivity?.();
    } catch (err) {
      console.error("Send group message error:", err);
      throw err;
    }
  };

  if (loading) return <ChatSpinner label="Loading messages..." />;

  const dayStarts = markDayStarts(messages, getMessageDate);

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-background">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b">
        <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
          <Users className="w-4 h-4 text-primary" />
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <div className="smalltext font-semibold truncate">{group.getName()}</div>
          {/* A ticket's chat links to the ticket: its id is in the group's
              metadata, or (older groups) in the group id itself. */}
          <ChatTicketLink
            issueId={((group.getMetadata() as { issueId?: string } | undefined)?.issueId) ?? issueIdFromGroupGuid(guid)}
          />
        </div>
      </div>

      {/* Messages */}
      <div ref={replies.listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {older.hasMore && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={older.loadOlder}
              disabled={older.loadingOlder}
              className="rounded-full border border-border px-3 py-1 smalltext text-muted-foreground hover:text-primary hover:border-primary transition-colors disabled:opacity-60"
            >
              {older.loadingOlder ? "Loading…" : "Load earlier messages"}
            </button>
          </div>
        )}
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground">
            <Users className="w-8 h-8 opacity-30" />
            <p className="text-sm md:smalltext">No messages yet. Say hello!</p>
          </div>
        )}

        {messages.map((msg, i) => (
          <Fragment key={msg.getId?.() ?? i}>
            {dayStarts[i] && <DateDivider date={dayStarts[i]} />}
            {memberChangeText(msg) ? (
              <MemberChangeLine text={memberChangeText(msg)!} />
            ) : (
              <MessageBubble
                msg={msg}
                index={i}
                user={user}
                onMessageChanged={(updated) => setMessages((prev) => replaceMessage(prev, updated))}
                knownUsers={members}
                onReply={replies.startReply}
                findMessage={replies.findMessage}
                onJumpToMessage={replies.jumpToMessage}
                highlighted={replies.highlightedId === String(msg.getId?.() ?? "")}
                isLast={i === messages.length - 1}
                continuesGroup={
                  i > 0 &&
                  !dayStarts[i] &&
                  !memberChangeText(messages[i - 1]) &&
                  senderUidOf(messages[i - 1]) === senderUidOf(msg)
                }
              />
            )}
          </Fragment>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-4 py-3 border-t">
        <ChatComposer
          onSend={sendMessage}
          mentionOptions={mentionOptions}
          replyingTo={replies.replyingTo}
          onCancelReply={replies.cancelReply}
        />
      </div>
    </div>
  );
}
