import type { NotificationActor } from "@substrate/contracts/notifications/inbox";

import { AgentFace } from "@/components/messaging/shared/agent-face";
import type { AvatarSize } from "@/components/messaging/shared/avatar-size";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";

/** Who did what an update says: an agent's face or a person's picture. */
export function ActorAvatar({ actor, size }: { actor: NotificationActor; size: AvatarSize }) {
  if (actor.kind === "agent")
    return <AgentFace name={actor.name} code={actor.avatar} size={size} ambient="off" />;
  return <PersonAvatar name={actor.name} image={actor.image} size={size} />;
}
