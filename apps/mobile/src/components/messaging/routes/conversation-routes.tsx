import { useState } from "react";

import { ConversationList } from "../conversation-list/conversation-list";
import { MessagingScreen } from "../conversation/messaging-screen";
import { ThreadScreen } from "../thread/thread-screen";
import { ConversationAgentWorkMount } from "@/components/agent-work/conversation";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { SourceMessageActionSheet } from "@/components/workspace/source-message-action";
import type { MessageSource } from "@/features/messaging/types";
import { useWorkspace } from "@/features/workspace/context";
import { asHref, conversationHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

/** Chat's start: the conversation list, as the web phone layout shows its sidebar. */
export function ConversationListRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen testID="chat-screen">
      <ConversationList
        organizationId={organizationId}
        onSelect={(id) => navigation.openConversation(id)}
      />
    </WorkspaceScreen>
  );
}

/** Creates a task or CRM record from a message, over the conversation or thread. */
function useSourceAction() {
  const navigation = useWorkspaceNavigation();
  const [source, setSource] = useState<MessageSource>();
  const sheet = source ? (
    <SourceMessageActionSheet
      key={`${source.kind}:${source.messageId}`}
      source={source}
      onClose={() => setSource(undefined)}
      onOpenRecord={navigation.openRecord}
      onOpenConversation={(id, messageId) => {
        setSource(undefined);
        navigation.openConversation(id, messageId);
      }}
    />
  ) : null;
  return { open: setSource, sheet };
}

/** Opens a message in a conversation; `replace` swaps the current screen, as for a moved thread. */
function openMessage(conversationId: string, messageId: string, replace = false) {
  const href = asHref(conversationHref(conversationId, messageId));
  if (replace) router.replace(href);
  else router.push(href);
}

export function ConversationRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const source = useSourceAction();
  const params = useLocalSearchParams<{ conversationId: string; messageId?: string }>();
  const conversationId = firstParam(params.conversationId) ?? "";
  return (
    <WorkspaceScreen>
      <MessagingScreen
        organizationId={organizationId}
        conversationId={conversationId}
        targetMessageId={firstParam(params.messageId)}
        onBack={() => navigation.back("/messages")}
        onOpenConversations={() => navigation.back("/messages")}
        onOpenThread={(threadId, id = conversationId) => navigation.openThread(id, threadId)}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openTarget}
        onOpenMessage={openMessage}
        onCreateFromMessage={source.open}
        agentWork={ConversationAgentWorkMount}
      />
      {source.sheet}
    </WorkspaceScreen>
  );
}

export function ThreadRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const source = useSourceAction();
  const params = useLocalSearchParams<{ conversationId: string; threadId: string }>();
  const conversationId = firstParam(params.conversationId) ?? "";
  const threadId = firstParam(params.threadId) ?? "";
  return (
    <>
      <ThreadScreen
        organizationId={organizationId}
        conversationId={conversationId}
        threadId={threadId}
        onBack={() => navigation.back(`/messages/${conversationId}`)}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openTarget}
        onOpenMessage={openMessage}
        onCreateFromMessage={source.open}
        agentWork={ConversationAgentWorkMount}
      />
      {source.sheet}
    </>
  );
}
