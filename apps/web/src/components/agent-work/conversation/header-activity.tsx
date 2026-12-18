import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentWorkHeaderContext } from "./agent-work-context";
import { useLiveListMotion } from "@/components/motion/use-live-list-motion";
import { useLivePresenceMotion } from "@/components/motion/use-live-presence-motion";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { OwnedAgentsList } from "@/components/people/owned-agents-list";
import { PersonRow } from "@/components/people/person-row";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WorkMood } from "@/lib/agent-work/status";
import { cn } from "cn";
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
  queueLabel?: string;
};

type AgentGroup = { owner: HeaderAgentActivity["owner"]; agents: HeaderAgentActivity[] };

function agentRow(agent: HeaderAgentActivity) {
  let content = agent.row;
  if (!content) {
    content = agent.queued ? (
      <Item asChild size="xs" wrap="never">
        <li>
          <ItemMedia>
            <ActorAvatar
              actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
              size="sm"
              mood="waiting"
            />
          </ItemMedia>
          <ItemContent>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{agent.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {agent.queueLabel ?? "Queued"}
              </span>
            </div>
            {agent.status}
          </ItemContent>
        </li>
      </Item>
    ) : (
      <PersonRow
        actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
        mood={agent.mood ?? undefined}
        status={agent.status}
      />
    );
  }
  return <Fragment key={agent.id}>{content}</Fragment>;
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
  if (!agents.length) return null;
  const groups = new Map<string, AgentGroup>();
  for (const agent of agents) {
    const key = agent.owner ? `owner:${agent.owner.userId}` : `agent:${agent.id}`;
    const group = groups.get(key);
    if (group) group.agents.push(agent);
    else groups.set(key, { owner: agent.owner, agents: [agent] });
  }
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
  const onlyQueued = queued === agents.length;
  const singleQueued = onlyQueued && agents.length === 1 ? agents[0] : undefined;
  const working = agents.length - queued;
  const label = [working && `${working} working`, queued && `${queued} queued`]
    .filter(Boolean)
    .join(", ");
  let caption: ReactNode;
  if (compact) caption = agents.length > 1 && <span className="tabular-nums">{agents.length}</span>;
  else if (singleQueued)
    caption = (
      <>
        <span className="max-w-32 truncate text-sm">{singleQueued.name}</span>
        <span className="text-xs text-muted-foreground">Queued</span>
      </>
    );
  else
    caption = (
      <span className="whitespace-nowrap tabular-nums">
        {onlyQueued
          ? `${queued} queued`
          : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
      </span>
    );
  let popoverAlign: "start" | "center" | "end" = "start";
  if (onlyQueued) popoverAlign = compact ? "end" : "center";
  return (
    <Popover open={mode !== "closed"} onOpenChange={(open) => setMode(open ? "pinned" : "closed")}>
      <PopoverTrigger asChild>
        <Button
          ref={activity}
          variant="ghost"
          size={compact ? "selection" : "default"}
          aria-label={label}
          data-workspace-agent-activity
          hitSlop={compact ? undefined : "coarse"}
          onClick={(event) => {
            event.preventDefault();
            clearTimeout(closeTimer.current);
            setMode((current) => (current === "pinned" ? "closed" : "pinned"));
          }}
          onPointerEnter={(event) => event.pointerType === "mouse" && enter()}
          onPointerLeave={(event) => event.pointerType === "mouse" && leave()}
        >
          <span className="inline-flex items-center gap-2">
            <span className="relative inline-flex">
              {singleQueued ? (
                <ActorAvatar
                  actor={{ kind: "agent", name: singleQueued.name, avatar: singleQueued.avatar }}
                  size="sm"
                  mood="waiting"
                />
              ) : (
                <ActorAvatarStack
                  actors={(compact ? agents.slice(0, 1) : agents).map((agent) => ({
                    key: agent.id,
                    actor: { kind: "agent", name: agent.name, avatar: agent.avatar },
                  }))}
                  size="sm"
                  surface={surface}
                />
              )}
              {onlyQueued && (
                <Clock3
                  aria-hidden="true"
                  className={`absolute -right-1 -bottom-0.5 size-3 rounded-full text-muted-foreground ${surface === "rail" ? "bg-rail" : "bg-surface"}`}
                />
              )}
            </span>
            {caption}
          </span>
          {!compact && <ChevronDown aria-hidden="true" data-icon="inline-end" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        side="bottom"
        align={popoverAlign}
        collisionPadding={12}
        width={onlyQueued && compact ? "default" : "content"}
        aria-label={queued ? "Agent activity" : "Agents working"}
        onPointerEnter={enter}
        onFocusCapture={() => setMode("pinned")}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a[href]")) setMode("closed");
        }}
        onPointerLeave={(event) => event.pointerType === "mouse" && leave()}
        onOpenAutoFocus={(event) => {
          if (mode === "hover") event.preventDefault();
        }}
      >
        <div
          className={cn(
            "flex max-h-(--radix-popover-content-available-height) min-h-0 max-w-full min-w-0 flex-col",
            onlyQueued && !compact && "w-72",
            !onlyQueued && "w-96",
          )}
        >
          <ActivityList groups={groups} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
