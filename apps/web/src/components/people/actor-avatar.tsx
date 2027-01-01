import type { Mood } from "@substrate/agent-avatars/config";
import type { PresenceState } from "@substrate/contracts/presence";

import { memo } from "react";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { Tag } from "@/components/feedback/badges/tag";
import { PersonAvatar, type PersonAvatarSize } from "@/components/people/person-avatar";
import { actorKindLabel, type ActorIdentity } from "@/lib/actors/identity";
import { providerLabel } from "@/lib/external-assistants/providers";

function actorIdentityEqual(
  a: ActorIdentity | null | undefined,
  b: ActorIdentity | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.name !== b.name) return false;
  if (a.kind === "agent" && b.kind === "agent") {
    return a.avatar === b.avatar && (a.provider ?? null) === (b.provider ?? null);
  }
  if (a.kind === "person" && b.kind === "person") {
    return a.image === b.image;
  }
  return false;
}

type ActorAvatarProps = {
  actor: ActorIdentity | null | undefined;
  size?: PersonAvatarSize;
  agentRenderSize?: number;
  mood?: Mood;
  className?: string;
  presence?: PresenceState | "unknown";
};

function areActorAvatarPropsEqual(prev: ActorAvatarProps, next: ActorAvatarProps): boolean {
  return (
    (prev.size ?? "sm") === (next.size ?? "sm") &&
    prev.agentRenderSize === next.agentRenderSize &&
    prev.mood === next.mood &&
    prev.className === next.className &&
    prev.presence === next.presence &&
    actorIdentityEqual(prev.actor, next.actor)
  );
}

export const ActorAvatar = memo(function ActorAvatar({
  actor,
  size = "sm",
  agentRenderSize,
  mood,
  className,
  presence,
}: ActorAvatarProps) {
  if (actor?.kind === "agent")
    return (
      <AgentAvatarView
        avatar={actor.avatar}
        size={size}
        renderSize={agentRenderSize}
        mood={mood}
        className={className}
      />
    );
  return (
    <PersonAvatar
      name={actor?.name}
      image={actor?.image}
      size={size}
      className={className}
      presence={presence}
    />
  );
}, areActorAvatarPropsEqual);

export function ActorKindTag({
  actor,
  size,
  className,
}: {
  actor: ActorIdentity | undefined;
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
