import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";

export function QueuedAgentRow({
  name,
  avatar,
  label,
  children,
}: {
  name: string;
  avatar: AgentAvatarCode | null;
  label: string;
  children: ReactNode;
}) {
  return (
    <Item asChild size="xs" className="flex-nowrap">
      <li>
        <ItemMedia>
          <ActorAvatar actor={{ kind: "agent", name, avatar }} size="sm" mood="waiting" />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
          </div>
          {children}
        </ItemContent>
      </li>
    </Item>
  );
}
