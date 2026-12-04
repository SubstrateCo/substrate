import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { actorIdentity } from "@/lib/actors/identity";

export function AttentionAgentAvatar({
  avatar,
  name,
}: {
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  return (
    <ActionTooltip label={name}>
      <span role="img" aria-label={name} className="inline-flex shrink-0">
        <ActorAvatar actor={actorIdentity({ type: "agent", name, avatar })} size="sm" />
      </span>
    </ActionTooltip>
  );
}
