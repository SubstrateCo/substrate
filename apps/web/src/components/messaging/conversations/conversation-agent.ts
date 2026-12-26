import type { Conversation } from "@/lib/messaging/conversations";

export function ownedConversationAgent<
  Member extends Pick<Conversation["members"][number], "type" | "ownerUserId">,
>(conversation: { kind: Conversation["kind"]; members: Member[] }, userId: string) {
  return conversation.kind === "agent_dm"
    ? conversation.members.find(
        (member) => member.type === "agent" && member.ownerUserId === userId,
      )
    : undefined;
}
