import type { ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";

const sizes = {
  sm: { stack: "-space-x-1.5", count: "size-6" },
  md: { stack: "-space-x-2", count: "size-8" },
} as const;

/** The avatar fill is translucent, so each slot gets an opaque backing over the one below. */
function Slot({ agent = false, children }: { agent?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex bg-background ring-2 ring-background",
        agent ? "rounded-md" : "rounded-full",
      )}
    >
      {children}
    </span>
  );
}

/**
 * Overlapping avatars. Past `max` actors, the last slot counts the rest.
 * Decorative: name the actors in the text beside the stack.
 */
export function ActorAvatarStack({
  actors,
  max = 4,
  size = "sm",
}: {
  actors: readonly { key: string; actor: ActorIdentity }[];
  max?: number;
  size?: keyof typeof sizes;
}) {
  const shown = actors.length > max ? actors.slice(0, max - 1) : actors;
  const rest = actors.length - shown.length;
  return (
    <span aria-hidden="true" className={cn("flex shrink-0", sizes[size].stack)}>
      {shown.map(({ key, actor }) => (
        <Slot key={key} agent={actor.kind === "agent"}>
          <ActorAvatar actor={actor} size={size} />
        </Slot>
      ))}
      {rest > 0 && (
        <Slot>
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
