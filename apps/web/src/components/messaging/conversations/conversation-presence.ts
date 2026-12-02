import type { ConversationKind } from "@substrate/contracts/messaging/input";

import type { TypedActor } from "@/lib/actors/identity";

export function conversationPresenceActor(
  kind: ConversationKind | undefined,
  members: readonly (TypedActor & { actorId: string; userId: string | null })[],
  viewerId?: string,
) {
  if (kind !== "dm") return undefined;
  if (members.length === 0) return undefined;
  const partner = members.find((member) => !viewerId || member.userId !== viewerId) ?? members[0];
  return partner.type === "human" ? partner.actorId : undefined;
}
