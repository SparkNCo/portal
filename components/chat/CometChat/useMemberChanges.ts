import { type Dispatch, type SetStateAction, useEffect } from "react";
import { CometChat } from "@cometchat/chat-sdk-javascript";
import { mergeMessages } from "./chatUtils";

// Someone leaving the open chat, or being removed from it, while it's on
// screen: its "left" line goes in right away (SPA-647; memberChangeText).
export function useMemberChanges(guid: string | null | undefined, setMessages: Dispatch<SetStateAction<any[]>>) {
  useEffect(() => {
    if (!guid) {
      return;
    }
    const listenerId = `member-changes-${guid}`;
    const add = (message: any, group: CometChat.Group | undefined) => {
      if (group?.getGuid?.() === guid) {
        setMessages((prev) => mergeMessages(prev, [message]));
      }
    };
    CometChat.addGroupListener(
      listenerId,
      new CometChat.GroupListener({
        onGroupMemberLeft: (message: any, _leftUser: CometChat.User, group: CometChat.Group) => add(message, group),
        onGroupMemberKicked: (message: any, _kicked: CometChat.User, _by: CometChat.User, group: CometChat.Group) =>
          add(message, group),
      }),
    );
    return () => CometChat.removeGroupListener(listenerId);
  }, [guid, setMessages]);
}
