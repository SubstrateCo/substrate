import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentWorkHeaderContext } from "./agent-work-context";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { OwnedAgentsList } from "@/components/people/owned-agents-list";
import { PersonRow } from "@/components/people/person-row";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WorkMood } from "@/lib/agent-work/status";
import { ChevronDown } from "lucide-react";

export type HeaderAgentActivity = {
  id: string;
  name: string;
  avatar: AgentAvatarCode | null;
  owner?: { userId: string; name: string; image?: string | null };
  mood: WorkMood | null;
  status: ReactNode;
  row?: ReactNode;
};

export function AgentWorkHeader({ threadId }: { threadId: string | null }) {
  return useContext(AgentWorkHeaderContext)?.(threadId);
}

export function HeaderActivity({
  agents: entries,
  surface = "surface",
}: {
  agents: readonly HeaderAgentActivity[];
  surface?: "surface" | "rail";
}) {
  const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const byAgent = new Map<string, HeaderAgentActivity>();
  for (const entry of entries) {
    const current = byAgent.get(entry.id);
    byAgent.set(
      entry.id,
      current
        ? {
            ...current,
            status: (
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {current.status}
                {entry.status}
              </div>
            ),
          }
        : entry,
    );
  }
  const agents = [...byAgent.values()];
  const groups = new Map<
    string,
    { owner: HeaderAgentActivity["owner"]; agents: HeaderAgentActivity[] }
  >();
  for (const agent of agents) {
    const key = agent.owner ? `owner:${agent.owner.userId}` : `agent:${agent.id}`;
    const group = groups.get(key);
    if (group) group.agents.push(agent);
    else groups.set(key, { owner: agent.owner, agents: [agent] });
  }
  if (!agents.length) return null;
  const enter = () => {
    clearTimeout(closeTimer.current);
    setMode((current) => (current === "closed" ? "hover" : current));
  };
  const leave = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setMode((current) => (current === "hover" ? "closed" : current));
    }, 150);
  };
  const label = `${agents.length} working`;
  const row = (agent: HeaderAgentActivity) =>
    agent.row ?? (
      <PersonRow
        key={agent.id}
        actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
        mood={agent.mood ?? undefined}
        status={agent.status}
      />
    );
  const summary = (
    <span className="inline-flex items-center gap-2">
      <ActorAvatarStack
        actors={agents.map((agent) => ({
          key: agent.id,
          actor: { kind: "agent", name: agent.name, avatar: agent.avatar },
        }))}
        size="sm"
        surface={surface}
      />
      <span className="whitespace-nowrap tabular-nums">
        {agents.length} {agents.length === 1 ? "agent" : "agents"}
      </span>
    </span>
  );
  return (
    <Popover open={mode !== "closed"} onOpenChange={(open) => setMode(open ? "pinned" : "closed")}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="default"
          aria-label={label}
          data-workspace-agent-activity
          // oxlint-disable-next-line shadcn/no-restyle -- Extend only the touch hit area, never the original compact button background.
          className="relative after:absolute after:inset-x-0 after:inset-y-0 [@media(pointer:coarse)]:after:-inset-y-2"
          onClick={(event) => {
            event.preventDefault();
            clearTimeout(closeTimer.current);
            setMode((current) => (current === "pinned" ? "closed" : "pinned"));
          }}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") enter();
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") leave();
          }}
        >
          {summary}
          <ChevronDown aria-hidden="true" data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        side="bottom"
        align="start"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-96"
        aria-label="Agents working"
        onPointerEnter={enter}
        onFocusCapture={() => setMode("pinned")}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a[href]")) {
            setMode("closed");
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") leave();
        }}
        onOpenAutoFocus={(event) => {
          if (mode === "hover") event.preventDefault();
        }}
      >
        <ul className="max-h-96 min-h-0 overflow-y-auto overscroll-contain p-1 [&_[data-slot=item]]:py-1.5">
          {[...groups].flatMap(([key, { owner, agents: owned }]) =>
            owner
              ? [
                  <PersonRow
                    key={key}
                    actor={{ kind: "person", name: owner.name, image: owner.image ?? null }}
                  />,
                  <li key={`${key}:agents`}>
                    {owned.some((agent) => agent.row) ? (
                      <ul aria-label={`Agents of ${owner.name}`}>{owned.map(row)}</ul>
                    ) : (
                      <OwnedAgentsList ownerName={owner.name}>{owned.map(row)}</OwnedAgentsList>
                    )}
                  </li>,
                ]
              : owned.map(row),
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
