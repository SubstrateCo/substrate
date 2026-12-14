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

/** The avatar fill is translucent, so each slot gets an opaque backing over the one below. */
function Slot({
  agent = false,
  surface,
  children,
}: {
  agent?: boolean;
  surface: keyof typeof surfaces;
  children: ReactNode;
}) {
  return (
    <span
      className={cn("inline-flex ring-2", surfaces[surface], agent ? "rounded-md" : "rounded-full")}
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
  size = "sm",
  surface = "surface",
  limit,
  total = actors.length,
}: {
  actors: readonly { key: string; actor: ActorIdentity }[];
  size?: keyof typeof sizes;
  surface?: keyof typeof surfaces;
  limit?: number;
  total?: number;
}) {
  const shown = actors.slice(0, limit ?? (total > 4 ? 3 : 4));
  const rest = total - shown.length;
  return (
    <span aria-hidden="true" className={cn("flex shrink-0", sizes[size].stack)}>
      {shown.map(({ key, actor }) => (
        <Slot key={key} agent={actor.kind === "agent"} surface={surface}>
          <ActorAvatar actor={actor} size={size} />
        </Slot>
      ))}
      {rest > 0 && (
        <Slot surface={surface}>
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
