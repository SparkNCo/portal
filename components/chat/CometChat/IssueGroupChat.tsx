"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { CometChat } from "@cometchat/chat-sdk-javascript";
import { Loader2 } from "lucide-react";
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
import { useMarkOpenChatRead, useUnreadChats } from "../unread-chats";

// Who sent a CometChat message (SDK object or raw payload).
const senderUidOf = (m: any): string | undefined => m?.getSender?.()?.getUid?.() ?? m?.sender?.uid;

export function IssueGroupChat({
  user,
  group,
  onCreateGroup,
  onGroupCreated,
}: {
  readonly user: CometChat.User;
  readonly group: CometChat.Group | null;
  /** Creates the CometChat group (and adds all members) — only called when the first message is sent. */
  readonly onCreateGroup: () => Promise<CometChat.Group>;
  readonly onGroupCreated: (group: CometChat.Group) => void;
}) {
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const guid = group?.getGuid();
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
  // Reading the ticket's chat here counts as read, same as on the Chat page.
  const { unreadChatIds, markRead } = useUnreadChats();
  useMarkOpenChatRead(guid, unreadChatIds, markRead);

  useEffect(() => {
    if (!guid) {
      setLoading(false);
      return;
    }
    fetchMessages(guid);
  }, [guid]);

  useEffect(() => {
    if (!guid) return;
    const listenerId = `issue-chat-${guid}`;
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
    return () => CometChat.removeMessageListener(listenerId);
  }, [guid]);

  useEffect(() => {
    // Older messages were just added on top: stay where the user is.
    if (older.keepPositionRef.current) {
      older.keepPositionRef.current = false;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const fetchMessages = async (activeGuid: string) => {
    try {
      setLoading(true);
      if (!group?.getHasJoined()) {
        await CometChat.joinGroup(
          activeGuid,
          CometChat.GROUP_TYPE.PUBLIC as unknown as CometChat.GroupType,
          "",
        );
      }
      const req = new CometChat.MessagesRequestBuilder()
        .setGUID(activeGuid)
        .setLimit(MESSAGES_PAGE_SIZE)
        .build();
      const page = await req.fetchPrevious();
      older.started(req, page);
      const msgs = withoutActions(page);
      // Keep anything already shown that the history doesn't have yet — on a
      // ticket's first message this fetch runs while that message is sending.
      setMessages((prev) => mergeMessages(msgs, prev));
    } catch (err) {
      console.error("Fetch issue messages error:", err);
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async (text: string, files: File[]) => {
    setSending(true);
    try {
      let activeGuid = guid;
      if (!activeGuid) {
        const created = await onCreateGroup();
        onGroupCreated(created);
        activeGuid = created.getGuid();
      }
      const sent = await sendGroupMessages(activeGuid, text, files, replies.replyToId);
      replies.cancelReply();
      // The first message creates the group, which also fetches its history —
      // that may already include this message (see mergeMessages).
      setMessages((prev) => mergeMessages(prev, sent));
    } catch (err) {
      console.error("Send issue message error:", err);
      throw err;
    } finally {
      setSending(false);
    }
  };

  if (loading) return <ChatSpinner size="sm" />;

  const dayStarts = markDayStarts(messages, getMessageDate);

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <div ref={replies.listRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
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
        {sending && !guid ? (
          <div className="flex flex-col items-center justify-center gap-2 py-6 smalltext text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Creating chat and adding users…
          </div>
        ) : (
          messages.length === 0 && (
            <p className="smalltext text-muted-foreground text-center py-4 italic">
              No messages yet. Start the conversation.
            </p>
          )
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
                compact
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

      <div className="px-3 py-2 border-t border-border">
        <ChatComposer
          onSend={sendMessage}
          compact
          placeholder="Type a message…"
          mentionOptions={mentionOptions}
          replyingTo={replies.replyingTo}
          onCancelReply={replies.cancelReply}
        />
      </div>
    </div>
  );
}
