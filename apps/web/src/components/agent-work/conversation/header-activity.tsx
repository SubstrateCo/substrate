import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentWorkHeaderContext } from "./agent-work-context";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { WorkMood } from "@/lib/agent-work/status";
import { ChevronDown } from "lucide-react";

export type HeaderAgentActivity = {
  id: string;
  name: string;
  avatar: AgentAvatarCode | null;
  owner?: string;
  mood: WorkMood | null;
  status: ReactNode;
};

export function AgentWorkHeader({ threadId }: { threadId: string | null }) {
  return useContext(AgentWorkHeaderContext)?.(threadId);
}

export function HeaderActivity({
  agents: entries,
  thread = false,
}: {
  agents: readonly HeaderAgentActivity[];
  thread?: boolean;
}) {
  const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
  const touch = useMediaQuery("(pointer: coarse)");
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
  const label = `${agents.length} ${agents.length === 1 ? "agent" : "agents"} active`;
  return (
    <Popover open={mode !== "closed"} onOpenChange={(open) => setMode(open ? "pinned" : "closed")}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size={touch ? "selection" : "sm"}
          aria-label={label}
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
          <span aria-hidden="true" className="flex shrink-0 -space-x-1">
            {agents.slice(0, 3).map((agent, index) => (
              <span key={agent.id} className={index ? "hidden sm:inline-flex" : "inline-flex"}>
                <ActorAvatar
                  actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
                  size="xs"
                />
              </span>
            ))}
          </span>
          <span className="whitespace-nowrap tabular-nums">
            {agents.length}
            <span className="hidden sm:inline"> active</span>
          </span>
          <ChevronDown aria-hidden="true" data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        align="end"
        collisionPadding={12}
        className="w-72"
        aria-label={thread ? "Agents in this thread" : "Agents in this conversation"}
        onPointerEnter={enter}
        onFocusCapture={() => setMode("pinned")}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") leave();
        }}
        onOpenAutoFocus={(event) => {
          if (mode === "hover") event.preventDefault();
        }}
      >
        <div className="border-b px-3 py-2">
          <p className="text-sm font-medium">
            {thread ? "Agents in this thread" : "Agents in this conversation"}
          </p>
        </div>
        <ul className="max-h-80 overflow-y-auto p-1">
          {agents.map((agent) => (
            <Item key={agent.id} asChild size="xs">
              <li>
                <ItemMedia>
                  <ActorAvatar
                    actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
                    mood={agent.mood ?? undefined}
                  />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <ItemTitle className="min-w-0 flex-1">
                      <span className="truncate">{agent.name}</span>
                    </ItemTitle>
                    <ItemActions className="max-w-36 min-w-0">{agent.status}</ItemActions>
                  </div>
                  {agent.owner && (
                    <p title={agent.owner} className="truncate text-xs text-muted-foreground">
                      {agent.owner}
                    </p>
                  )}
                </ItemContent>
              </li>
            </Item>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
