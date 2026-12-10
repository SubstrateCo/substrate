import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { AgentWorkActivityContext, AgentWorkHeaderContext } from "./agent-work-context";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WorkMood } from "@/lib/agent-work/status";
import { ChevronUp } from "lucide-react";

export type HeaderAgentActivity = {
  id: string;
  name: string;
  avatar: AgentAvatarCode | null;
  owner?: string;
  activity?: string;
  mood: WorkMood | null;
  status: ReactNode;
};

export function AgentWorkHeader({ threadId }: { threadId: string | null }) {
  return useContext(AgentWorkHeaderContext)?.(threadId);
}

/** Fixed composer chrome: additional working agents never add rows or move the draft. */
export function AgentWorkFooter({ threadId }: { threadId: string | null }) {
  const activity = useContext(AgentWorkActivityContext);
  return <div className="flex h-9 shrink-0 items-center px-4">{activity?.(threadId)}</div>;
}

export function ThreadWorkingSummary({
  threadId,
  onOpen,
}: {
  threadId: string;
  onOpen: () => void;
}) {
  return useContext(AgentWorkActivityContext)?.(threadId, onOpen);
}

export function HeaderActivity({
  agents: entries,
  thread = false,
  onOpen,
}: {
  agents: readonly HeaderAgentActivity[];
  thread?: boolean;
  /** A collapsed thread navigates to its one full indicator rather than duplicating the popup. */
  onOpen?: () => void;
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
  const summary = (
    <>
      <span aria-hidden="true" className="flex shrink-0 -space-x-1">
        {agents.slice(0, 3).map((agent) => (
          <ActorAvatar
            key={agent.id}
            actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
            size="xs"
          />
        ))}
      </span>
      <span className="whitespace-nowrap tabular-nums">{label}</span>
    </>
  );
  if (onOpen)
    return (
      <Button type="button" variant="link" size="xs" onClick={onOpen}>
        {summary}
      </Button>
    );
  return (
    <Popover open={mode !== "closed"} onOpenChange={(open) => setMode(open ? "pinned" : "closed")}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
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
          {summary}
          <ChevronUp aria-hidden="true" data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        side="top"
        align="start"
        collisionPadding={12}
        className="w-96"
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
                    <ItemActions className="max-w-44 min-w-0">{agent.status}</ItemActions>
                  </div>
                  {agent.owner && (
                    <p title={agent.owner} className="truncate text-xs text-muted-foreground">
                      {agent.owner}
                    </p>
                  )}
                  {agent.activity && (
                    <p className="truncate text-xs text-muted-foreground">{agent.activity}</p>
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
