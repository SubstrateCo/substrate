import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { ConversationKindIcon } from "./conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { actorIdentity, type TypedActor } from "@/lib/actors/identity";

export function ConversationAvatar({
  kind,
  members,
  viewerId,
}: {
  kind: ConversationKind;
  members: readonly (TypedActor & { actorId: string; userId: string | null })[];
  viewerId?: string;
}) {
  const icon = <ConversationKindIcon kind={kind} className="size-4 shrink-0" />;
  if (kind === "group" || kind === "channel") return icon;
  const others = members.filter((member) => !viewerId || member.userId !== viewerId);
  const participants = others.length ? others : members;
  if (!participants.length) return icon;
  const partner = participants[0];
  if (partner.type === "agent") return <ActorAvatar actor={actorIdentity(partner)} size="xs" />;
  if (!partner.image) return icon;
  return (
    <Avatar aria-hidden="true" size="xs">
      <AvatarImage src={partner.image} alt="" />
      <AvatarFallback>{icon}</AvatarFallback>
    </Avatar>
  );
}
