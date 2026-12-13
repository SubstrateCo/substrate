import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { DecisionActionTarget } from "./decision-actions-context";
import { useAgentRailMotion, useDecisionFade } from "./deck-motion";
import {
  adjacentDecision,
  type AgentDecisionDeck as DeckGroup,
  type DeckTurn,
  type DockDeckState,
} from "./dock-deck";
import type { DockEntry } from "./dock-entries";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { toneFill } from "@/components/feedback/badges/tag-styles";
import { PageTurn } from "@/components/motion/page-turn";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";

function AgentDecisionCount({ count }: { count: number }) {
  const fade = useDecisionFade(count === 0);
  return (
    <span ref={fade} className="block">
      {count ? count : <Check aria-hidden="true" className="size-3" />}
    </span>
  );
}

export function AgentDecisionDeck({
  groups,
  state,
  visited,
  turn,
  disabled,
  notice,
  avatarFor,
  onSelectAgent,
  onSelectEntry,
  renderDecision,
}: {
  groups: readonly DeckGroup[];
  state: DockDeckState;
  visited: readonly DockEntry[];
  turn: DeckTurn | null;
  disabled: boolean;
  notice: ReactNode;
  avatarFor: (id: string) => AgentAvatarCode | null;
  onSelectAgent: (id: string) => void;
  onSelectEntry: (entry: DockEntry, direction: -1 | 1) => void;
  renderDecision: (entry: DockEntry) => ReactNode;
}) {
  const [actionTarget, setActionTarget] = useState<HTMLDivElement | null>(null);
  const group = groups.find((item) => item.id === state.agentId);
  const selectedId = group ? state.pages[group.id] : undefined;
  const selected = group?.entries.find((entry) => entry.id === selectedId);
  const previous = adjacentDecision(group, selectedId, -1);
  const next = adjacentDecision(group, selectedId, 1);
  const position = group?.entries.findIndex((entry) => entry.id === selectedId) ?? -1;
  const scroll = useRef<HTMLDivElement>(null);
  const rail = useAgentRailMotion(groups.map((agent) => agent.id));
  const receipt = useDecisionFade(!selected && !!group);
  useLayoutEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A page switch resets the shared scroll region, not its drafts.
  }, [state.agentId, selectedId]);
  if (!groups.length) return <div className="min-w-0">{notice}</div>;
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Agents needing you"
        className="w-14 shrink-0 overflow-y-auto overscroll-contain border-r bg-inset p-1"
      >
        <ul ref={rail} className="relative flex flex-col gap-1">
          {groups.map((agent) => (
            <li key={agent.id}>
              <ActionTooltip label={`${agent.name} · ${agent.entries.length}`}>
                <Button
                  variant="ghost"
                  size="icon-touch"
                  aria-label={`${agent.name}, ${agent.entries.length} pending ${agent.entries.length === 1 ? "decision" : "decisions"}`}
                  aria-pressed={agent.id === state.agentId}
                  onClick={() => onSelectAgent(agent.id)}
                  className="relative"
                >
                  <ActorAvatar
                    actor={{ kind: "agent", name: agent.name, avatar: avatarFor(agent.id) }}
                  />
                  <span
                    className={cn(
                      "absolute top-0 right-0 min-w-4 rounded-full px-1 text-xs text-warning-text tabular-nums",
                      toneFill.warning,
                    )}
                  >
                    <AgentDecisionCount count={agent.entries.length} />
                  </span>
                </Button>
              </ActionTooltip>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {group && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2">
            <span className="min-w-0 truncate text-sm font-medium">{group.name}</span>
            {selected && group.entries.length > 1 && (
              <div
                className="flex shrink-0 items-center gap-0.5"
                role="group"
                aria-label="Decision navigation"
              >
                <span
                  role="status"
                  aria-label={`Decision ${position + 1} of ${group.entries.length}`}
                  className="mr-1 text-xs text-muted-foreground tabular-nums"
                >
                  {position + 1} / {group.entries.length}
                </span>
                <IconAction
                  label="Previous decision"
                  touchTarget="coarse-square"
                  disabled={!previous}
                  onClick={() => previous && onSelectEntry(previous, -1)}
                >
                  <ChevronLeft aria-hidden="true" />
                </IconAction>
                <IconAction
                  label="Next decision"
                  touchTarget="coarse-square"
                  disabled={!next}
                  onClick={() => next && onSelectEntry(next, 1)}
                >
                  <ChevronRight aria-hidden="true" />
                </IconAction>
              </div>
            )}
          </div>
        )}
        <div
          ref={scroll}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        >
          {notice}
          {visited.map((entry) => {
            const active = entry.id === selected?.id;
            const question =
              entry.kind === "request" && entry.request.payload?.type === "questions";
            return (
              <PageTurn
                key={entry.id}
                active={active}
                turn={turn?.id === entry.id ? turn.sequence : 0}
                direction={turn?.direction ?? 1}
              >
                <section aria-label="Decision details" className="grid min-w-0 gap-4 p-4">
                  {!question && (
                    <Heading level={3} variant="record">
                      {entry.subject}
                    </Heading>
                  )}
                  <DecisionActionTarget value={active ? actionTarget : null}>
                    <fieldset disabled={disabled || !active} className="grid min-w-0 gap-4">
                      {renderDecision(entry)}
                    </fieldset>
                  </DecisionActionTarget>
                </section>
              </PageTurn>
            );
          })}
          {!selected && group && (
            <div className="grid justify-items-center gap-3 px-4 py-8" role="status">
              <span ref={receipt} className="grid justify-items-center gap-3">
                <Check aria-hidden="true" className="size-5 text-success" />
                <span className="text-sm">Done</span>
              </span>
              {group.entries[0] && (
                <Button
                  variant="outline"
                  size="sm"
                  touchTarget="coarse"
                  aria-label="Review next decision"
                  onClick={() => onSelectEntry(group.entries[0]!, 1)}
                >
                  Next
                </Button>
              )}
            </div>
          )}
        </div>
        {selected && (
          <fieldset
            disabled={disabled}
            aria-label="Decision actions"
            className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-3"
          >
            <div ref={setActionTarget} className="contents" />
          </fieldset>
        )}
      </div>
    </div>
  );
}
