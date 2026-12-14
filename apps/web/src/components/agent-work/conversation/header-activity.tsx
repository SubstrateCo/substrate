import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentWorkHeaderContext } from "./agent-work-context";
import { useLiveListMotion } from "@/components/motion/use-live-list-motion";
import { useLivePresenceMotion } from "@/components/motion/use-live-presence-motion";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { OwnedAgentsList } from "@/components/people/owned-agents-list";
import { PersonRow } from "@/components/people/person-row";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WorkMood } from "@/lib/agent-work/status";
import { ChevronDown, Clock3 } from "lucide-react";

export type HeaderAgentActivity = {
  id: string;
  name: string;
  avatar: AgentAvatarCode | null;
  owner?: { userId: string; name: string; image?: string | null };
  mood: WorkMood | null;
  status: ReactNode;
  row?: ReactNode;
  queued?: boolean;
};

type AgentGroup = { owner: HeaderAgentActivity["owner"]; agents: HeaderAgentActivity[] };

function agentRow(agent: HeaderAgentActivity) {
  return (
    <Fragment key={agent.id}>
      {agent.row ?? (
        <PersonRow
          actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
          mood={agent.mood ?? undefined}
          status={agent.status}
        />
      )}
    </Fragment>
  );
}

function OwnedActivityList({
  owner,
  agents,
}: {
  owner: NonNullable<HeaderAgentActivity["owner"]>;
  agents: HeaderAgentActivity[];
}) {
  const list = useLiveListMotion(agents.map((agent) => agent.id));
  return agents.some((agent) => agent.row) ? (
    <ul ref={list} tabIndex={-1} aria-label={`Agents of ${owner.name}`} className="relative">
      {agents.map(agentRow)}
    </ul>
  ) : (
    <OwnedAgentsList ref={list} tabIndex={-1} ownerName={owner.name}>
      {agents.map(agentRow)}
    </OwnedAgentsList>
  );
}

function ActivityList({ groups }: { groups: Map<string, AgentGroup> }) {
  const list = useLiveListMotion(
    [...groups].flatMap(([key, { owner, agents }]) =>
      owner ? [key, `${key}:agents`] : agents.map((agent) => agent.id),
    ),
    {
      resize: true,
      membership: [...groups.values()].flatMap(({ agents }) => agents.map((agent) => agent.id)),
    },
  );
  return (
    <ul
      ref={list}
      tabIndex={-1}
      className="relative max-h-96 min-h-0 overflow-y-auto overscroll-contain p-1"
    >
      {[...groups].flatMap(([key, { owner, agents }]) =>
        owner
          ? [
              <PersonRow
                key={key}
                actor={{ kind: "person", name: owner.name, image: owner.image ?? null }}
              />,
              <li key={`${key}:agents`}>
                <OwnedActivityList owner={owner} agents={agents} />
              </li>,
            ]
          : agents.map(agentRow),
      )}
    </ul>
  );
}

export function AgentWorkHeader({ threadId }: { threadId: string | null }) {
  return useContext(AgentWorkHeaderContext)?.(threadId);
}

export function HeaderActivity({
  agents: entries,
  surface = "surface",
  compact = false,
}: {
  compact?: boolean;
  agents: readonly HeaderAgentActivity[];
  surface?: "surface" | "rail";
}) {
  const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
  const activity = useLivePresenceMotion();
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (!entries.length) clearTimeout(closeTimer.current);
  }, [entries.length]);
  if (!entries.length && mode !== "closed") setMode("closed");
  const byAgent = new Map<string, HeaderAgentActivity>();
  for (const entry of entries) {
    const current = byAgent.get(entry.id);
    byAgent.set(
      entry.id,
      current
        ? {
            ...current,
            queued: current.queued && entry.queued,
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
  const groups = new Map<string, AgentGroup>();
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
  const queued = agents.filter((agent) => agent.queued).length;
  const working = agents.length - queued;
  const label = [working && `${working} working`, queued && `${queued} queued`]
    .filter(Boolean)
    .join(", ");
  const summary = (
    <span className="inline-flex items-center gap-2">
      <ActorAvatarStack
        actors={(compact ? agents.slice(0, 1) : agents).map((agent) => ({
          key: agent.id,
          actor: { kind: "agent", name: agent.name, avatar: agent.avatar },
        }))}
        size="sm"
        surface={surface}
      />
      {queued > 0 && (
        <Clock3 aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      {compact ? (
        agents.length > 1 && <span className="tabular-nums">{agents.length}</span>
      ) : (
        <span className="whitespace-nowrap tabular-nums">
          {queued === agents.length
            ? `${queued} queued`
            : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
        </span>
      )}
    </span>
  );
  return (
    <Popover open={mode !== "closed"} onOpenChange={(open) => setMode(open ? "pinned" : "closed")}>
      <PopoverTrigger asChild>
        <Button
          ref={activity}
          variant="ghost"
          size={compact ? "selection" : "default"}
          aria-label={label}
          data-workspace-agent-activity
          className={
            compact
              ? "min-w-11"
              : "relative after:absolute after:inset-x-0 after:inset-y-0 [@media(pointer:coarse)]:after:-inset-y-2"
          }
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
          {!compact && <ChevronDown aria-hidden="true" data-icon="inline-end" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        side="bottom"
        align="start"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-96"
        aria-label={queued ? "Agent activity" : "Agents working"}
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
        <ActivityList groups={groups} />
      </PopoverContent>
    </Popover>
  );
}
