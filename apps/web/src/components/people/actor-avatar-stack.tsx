import type { ReactNode } from "react";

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

/**
 * Overlapping avatars. By default, past four actors the last slot counts the rest.
 * Decorative: name the actors in the text beside the stack.
 */
export function ActorAvatarStack({
  actors,
  size,
  surface = "surface",
  limit,
  total: actorCount,
}: {
  actors: readonly { key: string; actor: ActorIdentity }[];
  size: keyof typeof sizes;
  surface?: keyof typeof surfaces;
  limit?: number;
  total?: number;
}) {
  const total = actorCount ?? actors.length;
  const shown = actors.slice(0, limit ?? (total > 4 ? 3 : 4));
  const rest = total - shown.length;
  const overlapping = shown.length + (rest > 0 ? 1 : 0) > 1;
  return (
    <span aria-hidden="true" className={cn("flex shrink-0", sizes[size].stack)}>
      {shown.map(({ key, actor }) => (
        <Slot key={key} agent={actor.kind === "agent"} surface={surface} overlapping={overlapping}>
          <ActorAvatar actor={actor} size={size} />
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
}
