import type { ActorType } from "../../records/registry";
import type { ConversationKind } from "../input";

type NamedConversation = {
  name: string | null;
  kind: ConversationKind;
  subject?: { title: string } | null;
};

type ConversationMember = {
  type: ActorType;
  userId: string | null;
  name: string;
  agentId?: string | null;
};

export function conversationName(conversation: NamedConversation): string {
  if (conversation.subject) return conversation.subject.title;
  return conversation.name || (conversation.kind === "channel" ? "Untitled channel" : "Only you");
}

export function agentDirectMessage<
  C extends { kind: ConversationKind; joined: boolean; members: readonly ConversationMember[] },
>(conversations: readonly C[], agentId: string): C | undefined {
  return conversations.find(
    (conversation) =>
      conversation.kind === "agent_dm" &&
      conversation.joined &&
      conversation.members.some((member) => member.type === "agent" && member.agentId === agentId),
  );
}

export function humanMembers(
  members: readonly ConversationMember[] = [],
): { userId: string; name: string }[] {
  return members.flatMap((member) =>
    member.type === "human" && member.userId ? [{ userId: member.userId, name: member.name }] : [],
  );
}
