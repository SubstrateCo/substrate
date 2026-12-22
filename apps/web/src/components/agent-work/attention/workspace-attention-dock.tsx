import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { ExecutionLimit } from "../conversation/execution-limit";
import { describeSchedule } from "../routines/schedule";
import { PropertyRows, SourceWarning } from "../work-ui";
import { AgentDecisionDeck } from "./agent-decision-deck";
import { AttentionEntryBody } from "./attention-entry-body";
import { DecisionActions } from "./decision-actions";
import {
  dockDeckGroups,
  emptyDockDeck,
  openDockDeck,
  reconcileDockDeck,
  selectDeckEntry,
  type DeckTurn,
} from "./dock-deck";
import { dockEntries, type DockEntry } from "./dock-entries";
import { isAccessFailure } from "@/api/access-failure";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneFill } from "@/components/feedback/badges/tag-styles";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { useWorkspaceDockBottom } from "@/components/layout/workspace/workspace-dock-context";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  useWorkspaceScope,
  WorkspaceScopeContext,
} from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { formatZonedDateTime } from "@/lib/format/date";
import { resourceState } from "@/lib/resource-state";
import { useRoutineActions } from "@/queries/agent-work/mutations";
import { needsYouOptions } from "@/queries/agent-work/server";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { Hand, X } from "lucide-react";

function RoutineDecision({ routine }: { routine: AgentRoutineView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { approve } = useRoutineActions(userId, organizationId);
  const destination = useQuery(
    conversationsQueryOptions(organizationId, routine.destination.conversationId),
  );
  const conversation = resourceState(destination).data?.find(
    (row) => row.id === routine.destination.conversationId,
  );
  let destinationLabel = "A conversation you can’t open";
  if (destination.isPending) destinationLabel = "Loading destination…";
  if (conversation) destinationLabel = conversationName(conversation);
  return (
    <section aria-label="Routine approval" className="grid min-w-0 gap-5">
      <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{routine.prompt}</p>
      <PropertyRows
        rows={[
          ["Schedule", describeSchedule(routine.cron)],
          ["Time zone", routine.timezone],
          ["Destination", destinationLabel],
          routine.expiresAt
            ? ["Ends", formatZonedDateTime(routine.expiresAt, routine.timezone)]
            : null,
          routine.maxRuns !== null && [
            "Runs",
            `${routine.runsStarted} of ${routine.maxRuns} started`,
          ],
        ]}
      />
      <SourceWarning source="schedule" />
      {!routine.enabled && <p className="text-xs text-muted-foreground">Stays paused.</p>}
      <DecisionActions>
        {approve.error && (
          <p role="alert" className="text-sm text-destructive">
            {actionErrorMessage(
              approve.error,
              "Couldn’t approve this routine. Review the current version and try again.",
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <PendingButton
            size="sm"
            touchTarget="coarse"
            pending={approve.isPending}
            disabled={!conversation}
            onClick={() => approve.mutate({ routineId: routine.id, revision: routine.revision })}
          >
            Approve routine
          </PendingButton>
        </div>
      </DecisionActions>
    </section>
  );
}

function DecisionBody({ entry }: { entry: DockEntry }) {
  if (entry.kind === "routine") return <RoutineDecision routine={entry.approval.routine} />;
  if (entry.kind === "limit")
    return <ExecutionLimit warning={entry.held.warning} compact canContinue={!!entry.held.place} />;
  return <AttentionEntryBody entry={entry} />;
}

export function WorkspaceAttentionDock({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string;
}) {
  const live = useRealtimeLive(organizationId);
  const query = useQuery(needsYouOptions(userId, organizationId, live));
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const state = resourceState(query);
  const entries = useMemo(() => dockEntries(state.data), [state.data]);
  const groups = useMemo(() => dockDeckGroups(entries), [entries]);
  const [open, setOpen] = useState(false);
  const [deck, setDeck] = useState(emptyDockDeck);
  const [turn, setTurn] = useState<DeckTurn | null>(null);
  const selectedId = deck.agentId ? deck.pages[deck.agentId] : null;
  const bottom = useWorkspaceDockBottom();
  const wide = useMinWidth("md");
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const count = entries.length;
  if (!query.error) {
    const reconciled = reconcileDockDeck(deck, entries);
    if (reconciled !== deck) setDeck(reconciled);
    if (!count && open) setOpen(false);
  }
  const receipt = open && !!deck.agentId && !selectedId;
  useEffect(() => {
    if (receipt) panel.current?.focus({ preventScroll: true });
  }, [receipt]);
  const changeOpen = (next: boolean) => {
    if (next) {
      setDeck((current) => openDockDeck(current, groups));
      setTurn(null);
    }
    setOpen(next);
  };
  const chooseAgent = (id: string) => {
    const group = groups.find((item) => item.id === id);
    const entry = group?.entries.find((item) => item.id === deck.pages[id]) ?? group?.entries[0];
    if (!entry) return;
    setDeck((current) => selectDeckEntry(current, entry));
    setTurn(null);
  };
  const chooseEntry = (entry: DockEntry, direction: -1 | 1) => {
    setDeck((current) => selectDeckEntry(current, entry));
    setTurn((current) => ({ id: entry.id, sequence: (current?.sequence ?? 0) + 1, direction }));
  };
  const rail = [...groups];
  if (deck.agentId && !groups.some((group) => group.id === deck.agentId))
    rail.push({
      id: deck.agentId,
      name: catalog.data?.agents.find((agent) => agent.id === deck.agentId)?.name ?? "Agent",
      entries: [],
    });
  const visited = entries.filter((entry) => deck.visited.includes(entry.id));
  // Question forms own their drafts. Keep them mounted across closes until resolution.
  const keepDrafts = visited.some(
    (entry) => entry.kind === "request" && entry.group === "Questions",
  );
  const style: CSSProperties & { "--attention-dock-bottom": string } = {
    "--attention-dock-bottom": `${bottom}px`,
  };
  let announcement = query.isPending ? "" : "Nothing needs you";
  if (count)
    announcement = `${count} agent ${count === 1 ? "decision needs" : "decisions need"} you`;
  if (query.error) announcement = "Couldn’t refresh Needs you";
  if (state.status === "unavailable" || isAccessFailure(catalog.error)) return null;
  let notice = null;
  if (state.status === "error")
    notice = (
      <div className="p-4">
        <ErrorState
          variant="compact"
          title="Couldn’t load decisions"
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  else if (query.error)
    notice = (
      <div className="p-4">
        <StaleNotice title="Decisions may be out of date." onRetry={() => void query.refetch()} />
      </div>
    );
  return (
    <WorkspaceScopeContext value={{ userId, organizationId }}>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {(count > 0 || query.error) && (
        <div
          className="absolute right-4 bottom-(--attention-dock-bottom) z-30 rounded-lg bg-popover shadow-floating"
          style={style}
        >
          <Popover open={open} onOpenChange={changeOpen}>
            <PopoverTrigger asChild>
              <Button
                ref={trigger}
                variant="outline"
                size="selection"
                aria-label={
                  count
                    ? `Needs you, ${count} pending ${count === 1 ? "decision" : "decisions"}`
                    : "Couldn’t load Needs you"
                }
                data-workspace-attention-dock
                onPointerDown={() => {
                  if (!open && document.activeElement instanceof HTMLElement)
                    opener.current = document.activeElement;
                }}
              >
                <Hand aria-hidden="true" className="size-3.5 text-warning-text" />
                Needs you
                {count > 0 && (
                  <span
                    className={cn(
                      "min-w-5 rounded-full px-1 text-xs text-warning-text tabular-nums",
                      toneFill.warning,
                    )}
                  >
                    {count}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            {!wide && (
              <PopoverAnchor asChild>
                <div
                  aria-hidden="true"
                  className="fixed inset-x-3 bottom-(--phone-keyboard,0px) h-0"
                />
              </PopoverAnchor>
            )}
            <PopoverContent
              forceMount={keepDrafts || undefined}
              ref={panel}
              side="top"
              align={wide ? "end" : "center"}
              sideOffset={wide ? 8 : 12}
              collisionPadding={12}
              variant="reference"
              width="content"
              aria-label="Needs you"
              tabIndex={-1}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                panel.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                const target = trigger.current ?? opener.current;
                if (target?.isConnected) target.focus({ preventScroll: true });
              }}
            >
              <div
                className={cn(
                  "flex max-h-(--radix-popover-content-available-height) min-h-0 w-120 max-w-full min-w-0 flex-col",
                  count > 0 && "h-116",
                  count > 0 && "max-md:h-(--phone-dialog-height,100dvh)",
                )}
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Hand aria-hidden="true" className="size-4 text-warning-text" />
                    <Heading level={2}>Needs you</Heading>
                    {count > 0 && (
                      <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
                    )}
                  </div>
                  <IconAction label="Close needs you" onClick={() => changeOpen(false)}>
                    <X aria-hidden="true" />
                  </IconAction>
                </div>
                <AgentDecisionDeck
                  groups={rail}
                  state={deck}
                  visited={visited}
                  turn={turn}
                  disabled={!!query.error}
                  notice={notice}
                  avatarFor={(id) =>
                    catalog.data?.agents.find((agent) => agent.id === id)?.avatar ?? null
                  }
                  onSelectAgent={chooseAgent}
                  onSelectEntry={chooseEntry}
                  renderDecision={(entry) => <DecisionBody entry={entry} />}
                />
              </div>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </WorkspaceScopeContext>
  );
}
