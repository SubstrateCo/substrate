import type { Mood } from "@substrate/agent-avatars/config";
import type { PresenceState } from "@substrate/contracts/presence";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { Tag } from "@/components/feedback/badges/tag";
import { PersonAvatar, type PersonAvatarSize } from "@/components/people/person-avatar";
import { actorKindLabel, type ActorIdentity } from "@/lib/actors/identity";
import { providerLabel } from "@/lib/external-assistants/providers";

export function ActorAvatar({
  actor,
  size = "sm",
  mood,
  className,
  presence,
  presenceCompact,
}: {
  actor: ActorIdentity | null | undefined;
  size?: PersonAvatarSize;
  mood?: Mood;
  className?: string;
  presence?: PresenceState | "unknown";
  presenceCompact?: boolean;
}) {
  if (actor?.kind === "agent")
    return <AgentAvatarView avatar={actor.avatar} size={size} mood={mood} className={className} />;
  return (
    <PersonAvatar
      name={actor?.name}
      image={actor?.image}
      size={size}
      className={className}
      presence={presence}
      presenceCompact={presenceCompact}
    />
  );
}

export function ActorKindTag({
  actor,
  size,
  className,
}: {
  actor: ActorIdentity | null | undefined;
  size?: "default" | "sm";
  className?: string;
}) {
  if (actor?.kind !== "agent") return null;
  if (actor.provider)
    return (
      <Tag
        size={size}
        className={className}
        icon={<ProviderMark provider={actor.provider} size="xs" />}
      >
        {providerLabel(actor.provider)}
        <span className="sr-only"> assistant</span>
      </Tag>
    );
  return (
    <Tag size={size} className={className}>
      Agent
    </Tag>
  );
}

export function ActorKindSuffix({ actor }: { actor: ActorIdentity | null | undefined }) {
  if (actor?.kind !== "agent") return null;
  return <span className="sr-only">, {actorKindLabel(actor)}</span>;
}
