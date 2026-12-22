import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import type { WorkMood } from "@/lib/agent-work/status";

export type WorkspaceActivityRun = {
  id: string;
  label: string;
  location: ReactNode;
  timer?: ReactNode;
  actions?: ReactNode;
  status?: ReactNode;
};

export function WorkspaceAgentActivity({
  name,
  avatar,
  runs,
  status,
  mood = "working",
}: {
  name: string;
  avatar: AgentAvatarCode | null;
  runs: readonly WorkspaceActivityRun[];
  status?: ReactNode;
  mood?: WorkMood | null;
}) {
  return (
    <li className="min-w-0">
      <Item size="xs" wrap="never">
        <ItemMedia>
          <ActorAvatar actor={{ kind: "agent", name, avatar }} size="sm" mood={mood ?? undefined} />
        </ItemMedia>
        <ItemContent>
          <div className="flex min-w-0">
            <ItemTitle>
              <span className="truncate" title={name}>
                {name}
              </span>
            </ItemTitle>
          </div>
        </ItemContent>
        <span className="max-w-1/2 truncate text-xs text-muted-foreground">{status}</span>
      </Item>
      {runs.length > 0 && (
        <ul
          aria-label={`Work by ${name}`}
          className="relative mr-2.5 ml-10 pb-1 before:absolute before:-top-2 before:-left-4.5 before:h-2 before:border-l before:border-border"
        >
          {runs.map((run) => (
            <li
              key={run.id}
              aria-label={run.label}
              className="relative flex min-h-7 min-w-0 items-center gap-2 py-0.5 before:absolute before:top-0 before:-left-4.5 before:h-1/2 before:w-3 before:rounded-bl-md before:border-b before:border-l before:border-border after:absolute after:inset-y-0 after:-left-4.5 after:border-l after:border-border last:after:hidden pointer-coarse:min-h-12"
            >
              <div className="min-w-0 flex-1">{run.location}</div>
              {run.status && (
                <span className="shrink-0 text-xs text-muted-foreground">{run.status}</span>
              )}
              {run.timer && <div className="shrink-0">{run.timer}</div>}
              {run.actions && <div className="shrink-0">{run.actions}</div>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
