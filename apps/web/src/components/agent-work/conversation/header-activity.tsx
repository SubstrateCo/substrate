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

/** One desktop status row; on phones attention stays closest to the composer. */
export function AgentWorkFooter({
  threadId,
  notice,
}: {
  threadId: string | null;
  notice: ReactNode;
}) {
  const activity = useContext(AgentWorkActivityContext);
  return (
    <div className="flex shrink-0 flex-col md:flex-row md:items-end">
      <div className="flex h-9 shrink-0 items-center px-4 md:order-last [@media(pointer:coarse)]:h-11">
        {activity?.(threadId)}
      </div>
      <div className="min-w-0 md:flex-1">{notice}</div>
    </div>
  );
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
          <ChevronUp aria-hidden="true" data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        side="top"
        align="start"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-96"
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
        <ul className="max-h-80 min-h-0 overflow-y-auto overscroll-contain p-1">
          {agents.map((agent) => (
            <Item key={agent.id} asChild size="xs">
              <li>
                <ItemMedia className="self-start">
                  <ActorAvatar
                    actor={{ kind: "agent", name: agent.name, avatar: agent.avatar }}
                    mood={agent.mood ?? undefined}
                  />
                </ItemMedia>
                <ItemContent className="@container min-w-0">
                  <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 @max-xs:flex-col">
                    <ItemTitle className="min-w-24 flex-1">
                      <span className="wrap-anywhere">{agent.name}</span>
                    </ItemTitle>
                    <ItemActions className="max-w-full min-w-0 shrink-0">
                      {agent.status}
                    </ItemActions>
                  </div>
                  {agent.owner && (
                    <p title={agent.owner} className="truncate text-xs text-muted-foreground">
                      {agent.owner}
                    </p>
                  )}
                  {agent.activity && (
                    <p className="text-xs wrap-anywhere text-muted-foreground">{agent.activity}</p>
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
