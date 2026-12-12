import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { PresenceState } from "@substrate/contracts/presence";

import { ConversationKindIcon } from "./conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import type { PersonAvatarSize } from "@/components/people/person-avatar";
import { actorIdentity, type TypedActor } from "@/lib/actors/identity";

export function ConversationAvatar({
  kind,
  members,
  viewerId,
  presence,
  presenceCompact,
  size = "xs",
}: {
  kind: ConversationKind;
  members: readonly (TypedActor & { actorId: string; userId: string | null })[];
  viewerId?: string;
  presence?: PresenceState | "unknown";
  presenceCompact?: boolean;
  size?: PersonAvatarSize;
}) {
  const icon = <ConversationKindIcon kind={kind} className="size-4 shrink-0" />;
  if (kind === "group" || kind === "channel") return icon;
  const others = members.filter((member) => !viewerId || member.userId !== viewerId);
  const participants = others.length ? others : members;
  if (!participants.length) return icon;
  const partner = participants[0];
  if (partner.type === "agent") return <ActorAvatar actor={actorIdentity(partner)} size={size} />;
  return (
    <ActorAvatar
      actor={actorIdentity(partner)}
      size={size}
      presence={presence}
      presenceCompact={presenceCompact}
    />
  );
}
