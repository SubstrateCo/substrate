import { memo, type ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";

const sizes = {
  sm: { stack: "-space-x-1.5", count: "size-6" },
  md: { stack: "-space-x-2", count: "size-8" },
} as const;

const surfaces = {
  surface: "bg-surface ring-surface",
  rail: "bg-rail ring-rail",
} as const;

/** Overlapping slots need an opaque backing because the avatar fill is translucent. */
function Slot({
  agent = false,
  surface,
  overlapping,
  children,
}: {
  agent?: boolean;
  surface: keyof typeof surfaces;
  overlapping: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex",
        overlapping && ["ring-2", surfaces[surface]],
        agent ? "rounded-md" : "rounded-full",
      )}
    >
      {children}
    </span>
  );
}

type ActorAvatarStackProps = {
  actors: readonly { key: string; actor: ActorIdentity }[];
  size: keyof typeof sizes;
  agentRenderSize?: number;
  surface?: keyof typeof surfaces;
};

function actorIdentityEqual(a: ActorIdentity, b: ActorIdentity): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.name !== b.name) return false;
  if (a.kind === "agent" && b.kind === "agent") {
    return a.avatar === b.avatar && (a.provider ?? null) === (b.provider ?? null);
  }
  if (a.kind === "person" && b.kind === "person") {
    return a.image === b.image;
  }
  return false;
}

function areActorAvatarStackPropsEqual(
  prev: ActorAvatarStackProps,
  next: ActorAvatarStackProps,
): boolean {
  const sizeChanged = prev.size !== next.size || prev.agentRenderSize !== next.agentRenderSize;
  if (
    sizeChanged ||
    (prev.surface ?? "surface") !== (next.surface ?? "surface") ||
    prev.actors.length !== next.actors.length
  ) {
    return false;
  }
  if (prev.actors === next.actors) return true;
  const shownCount = prev.actors.length > 4 ? 3 : prev.actors.length;
  for (let i = 0; i < shownCount; i++) {
    const a = prev.actors[i]!;
    const b = next.actors[i]!;
    if (a.key !== b.key || !actorIdentityEqual(a.actor, b.actor)) return false;
  }
  return true;
}

/**
 * Overlapping avatars. By default, past four actors the last slot counts the rest.
 * Decorative: name the actors in the text beside the stack.
 */
export const ActorAvatarStack = memo(function ActorAvatarStack({
  actors,
  size,
  agentRenderSize,
  surface = "surface",
}: ActorAvatarStackProps) {
  const total = actors.length;
  const shown = actors.slice(0, total > 4 ? 3 : 4);
  const rest = total - shown.length;
  const overlapping = shown.length + (rest > 0 ? 1 : 0) > 1;
  return (
    <span aria-hidden="true" className={cn("flex shrink-0", sizes[size].stack)}>
      {shown.map(({ key, actor }) => (
        <Slot key={key} agent={actor.kind === "agent"} surface={surface} overlapping={overlapping}>
          <ActorAvatar actor={actor} size={size} agentRenderSize={agentRenderSize} />
        </Slot>
      ))}
      {rest > 0 && (
        <Slot surface={surface} overlapping={overlapping}>
          <span
            className={cn(
              "inline-flex items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground tabular-nums",
              sizes[size].count,
            )}
          >
            +{rest}
          </span>
        </Slot>
      )}
    </span>
  );
}, areActorAvatarStackPropsEqual);
