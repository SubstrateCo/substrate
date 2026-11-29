import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { ActorAvatar } from "@/components/people/actor-avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { actorIdentity } from "@/lib/actors/identity";

export function AttentionAgentAvatar({
  avatar,
  name,
}: {
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={name} className="inline-flex shrink-0">
          <ActorAvatar actor={actorIdentity({ type: "agent", name, avatar })} size="sm" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}
