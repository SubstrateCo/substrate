import { isDirectConversation, type ConversationKind } from "../input";

type ConversationFacts = {
  kind: ConversationKind;
  organizationId: string;
  createdBy: string;
  joined?: boolean;
  canManage?: boolean;
  canPost?: boolean;
};

type MemberFacts = {
  type: "human" | "agent";
  userId?: string | null;
  organizationId: string;
  /** The server sets this only for the viewer's own agents. */
  agentId?: string | null;
};

/** Public channels can be joined; private conversations need an invitation, discussions inherit access. */
export function canJoin(conversation: ConversationFacts & { private?: boolean }) {
  return conversation.kind === "channel" && conversation.private === false && !conversation.joined;
}

/** A member leaves anywhere but a DM or a record discussion. */
export function canLeave(conversation: ConversationFacts) {
  return (
    !!conversation.joined &&
    !isDirectConversation(conversation.kind) &&
    conversation.kind !== "discussion"
  );
}

/** Record commenters and conversation members manage their own agents, not human access. */
export function canManageOwnAgents(conversation: ConversationFacts) {
  if (conversation.kind === "discussion") return !!conversation.canPost;
  return canLeave(conversation);
}

/** The viewer owns a conversation they created and still manage. */
export function isOwner(conversation: ConversationFacts, viewerId: string) {
  return conversation.createdBy === viewerId && !!conversation.canManage;
}

/**
 * Who may become the new owner: people of the host organization other than the current owner,
 * even when partners share the conversation. Agents never own a conversation.
 */
export function ownerCandidates<Member extends MemberFacts>(
  conversation: Pick<ConversationFacts, "organizationId" | "createdBy"> & {
    members: readonly Member[];
  },
) {
  return conversation.members.filter(
    (member) =>
      member.type === "human" &&
      !!member.userId &&
      member.organizationId === conversation.organizationId &&
      member.userId !== conversation.createdBy,
  );
}

/** Managers remove people of the host organization, never themselves or the owner. */
export function canRemovePerson(
  conversation: ConversationFacts,
  viewerId: string,
  member: MemberFacts,
) {
  return (
    !!conversation.canManage &&
    member.type === "human" &&
    member.organizationId === conversation.organizationId &&
    member.userId !== viewerId &&
    member.userId !== conversation.createdBy
  );
}

/** Any member removes their own agent. No one removes another person's agent. */
export function canRemoveMember(
  conversation: ConversationFacts,
  viewerId: string,
  member: MemberFacts,
) {
  if (member.type === "agent") return !!member.agentId && canManageOwnAgents(conversation);
  return canRemovePerson(conversation, viewerId, member);
}

/**
 * The channels a thread can move to from another conversation. The server refuses channels shared
 * with other organizations, so they are not offered.
 */
export function threadDestinations<
  C extends { id: string; kind: ConversationKind; partner: boolean; canPost: boolean },
>(conversations: readonly C[], fromConversationId: string) {
  return conversations.filter(
    (conversation) =>
      conversation.kind === "channel" &&
      !conversation.partner &&
      conversation.canPost &&
      conversation.id !== fromConversationId,
  );
}
