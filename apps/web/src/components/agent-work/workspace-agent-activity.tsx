import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";

export type WorkspaceActivityRun = {
  id: string;
  label: string;
  location: ReactNode;
  timer: ReactNode;
  actions: ReactNode;
};

export function WorkspaceAgentActivity({
  name,
  avatar,
  runs,
  fallback,
}: {
  name: string;
  avatar: AgentAvatarCode | null;
  runs: readonly WorkspaceActivityRun[];
  fallback?: ReactNode;
}) {
  return (
    <li className="min-w-0 border-b border-border last:border-b-0">
      <Item size="xs" className="flex-nowrap">
        <ItemMedia>
          <ActorAvatar actor={{ kind: "agent", name, avatar }} size="xs" mood="working" />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <div className="flex min-w-0">
            <ItemTitle>
              <span className="truncate" title={name}>
                {name}
              </span>
            </ItemTitle>
          </div>
          {!runs.length && fallback}
        </ItemContent>
        {runs.length > 0 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {runs.length} {runs.length === 1 ? "run" : "runs"}
          </span>
        )}
      </Item>
      {runs.length > 0 && (
        <ul aria-label={`Work by ${name}`} className="mx-2 border-t border-border">
          {runs.map((run) => (
            <li
              key={run.id}
              aria-label={run.label}
              className="flex min-w-0 items-center gap-2 border-b border-border px-1 py-1 last:border-b-0"
            >
              <div className="min-w-0 flex-1">{run.location}</div>
              <div className="shrink-0">{run.timer}</div>
              <div className="shrink-0">{run.actions}</div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
