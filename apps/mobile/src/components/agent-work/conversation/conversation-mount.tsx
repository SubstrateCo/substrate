import { useMemo, useSyncExternalStore } from "react";

import { VisibleMessagesContext } from "./context";
import { ConversationAgentWork } from "./conversation-agent-work";
import { ConversationAgentNotice, MessageAgentWork } from "./slots";
import type {
  AgentWorkMountProps,
  AgentWorkSlots,
  VisibleMessages,
} from "@/components/messaging/conversation/agent-work-mount";

const noMessages: ReadonlySet<string> = new Set();

/** The notice reads the messages on screen itself, so a scroll renders only the notice. */
function VisibleNotice({ visibleMessages }: { visibleMessages: VisibleMessages }) {
  const ids = useSyncExternalStore(visibleMessages.subscribe, visibleMessages.get);
  const visible = useMemo(() => new Set(ids), [ids]);
  return (
    <VisibleMessagesContext.Provider value={visible}>
      <ConversationAgentNotice />
    </VisibleMessagesContext.Provider>
  );
}

/** Fills a conversation or thread screen's agent work slots. */
export function ConversationAgentWorkMount({
  conversation,
  threadId,
  messageIds,
  visibleMessages,
  onShowMessage,
  children,
}: AgentWorkMountProps) {
  const slots: AgentWorkSlots = {
    // oxlint-disable-next-line react/no-unstable-nested-components -- The timeline calls this render callback directly; React never mounts it as a component.
    below: (message) => <MessageAgentWork messageId={message.id} fromAgent={message.fromAgent} />,
    aboveComposer: <VisibleNotice visibleMessages={visibleMessages} />,
  };
  return (
    <ConversationAgentWork
      conversation={conversation}
      threadId={threadId ?? null}
      messageIds={messageIds}
      visibleMessageIds={noMessages}
      onShowMessage={onShowMessage}
    >
      {children(slots)}
    </ConversationAgentWork>
  );
}
