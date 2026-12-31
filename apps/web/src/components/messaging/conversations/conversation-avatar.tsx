import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { PresenceState } from "@substrate/contracts/presence";

import { memo } from "react";

import { ConversationKindIcon } from "./conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import type { PersonAvatarSize } from "@/components/people/person-avatar";
import { actorIdentity, type TypedActor } from "@/lib/actors/identity";

export const ConversationAvatar = memo(function ConversationAvatar({
  kind,
  members,
  viewerId,
  presence,
  size = "xs",
}: {
  kind: ConversationKind;
  members: readonly (TypedActor & { actorId: string; userId: string | null })[];
  viewerId?: string;
  presence?: PresenceState | "unknown";
  size?: PersonAvatarSize;
}) {
  if (kind === "group" || kind === "channel")
    return <ConversationKindIcon kind={kind} className="size-4 shrink-0" />;
  const partner = members.find((member) => !viewerId || member.userId !== viewerId) ?? members[0];
  if (!partner) return <ConversationKindIcon kind={kind} className="size-4 shrink-0" />;
  if (partner.type === "agent") return <ActorAvatar actor={actorIdentity(partner)} size={size} />;
  return <ActorAvatar actor={actorIdentity(partner)} size={size} presence={presence} />;
});
