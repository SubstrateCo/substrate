import { useState } from "react";

import { WorkspaceScreen } from "./screen";
import { SourceMessageActionSheet } from "./source-message-action";
import { ConversationList, MessagingScreen, ThreadScreen } from "@/components/messaging";
import type { MessageSource } from "@/features/messaging/types";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";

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

export function ConversationRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const source = useSourceAction();
  const params = useLocalSearchParams<{ conversationId: string; messageId?: string }>();
  const conversationId = firstParam(params.conversationId);
  return (
    <WorkspaceScreen>
      <MessagingScreen
        organizationId={organizationId}
        conversationId={conversationId}
        targetMessageId={firstParam(params.messageId)}
        onBack={() => navigation.back("/messages")}
        onOpenConversations={() => navigation.back("/messages")}
        onOpenThread={(threadId, id = conversationId) => {
          if (id) navigation.openThread(id, threadId);
        }}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openTarget}
        onCreateFromMessage={source.open}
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
        onCreateFromMessage={source.open}
      />
      {source.sheet}
    </>
  );
}
