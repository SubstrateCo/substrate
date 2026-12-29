import type {
  AgentQueuedWorkView,
  AgentRequestView,
  AgentStatusView,
  AgentWorkItemView,
  AgentWorkSessionView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import { hiddenConversation, parseSessionKey, wakeReason } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { NeedsAttention } from "../../attention/needs-attention";
import { RequestCard } from "../../requests/request-card";
import { InboxReceipt } from "../../turns/turn-work";
import { useLocalTranscript, useStopTurn } from "../../work-hooks";
import { WorkStatusTag } from "../../work-ui";
import { DisableProactiveAssistance, ResumeDevice, SourceControls } from "./source-controls";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { RecordSection } from "@/components/layout/record-section";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { outputLabel, outputLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { interruptibleTurn, turnLabel, turnTone } from "@/lib/agent-work/status";
import {
  queueReasons,
  queueStatus,
  workSubject,
  type WorkEntry,
} from "@/lib/agent-work/work-console";
import { agentLink, messageLink, taskLink } from "@/lib/navigation/record-links";
import { useAttentionAction, useItemCommand } from "@/queries/agent-work/mutations";
import { ArrowRight, ArrowUpRight, FileText, Square, Trash2 } from "lucide-react";

const arrowLinkClass =
  "flex w-fit max-w-full items-center gap-2 text-sm wrap-anywhere text-primary hover:underline [@media(pointer:coarse)]:min-h-11";

export function StopWorkButton({ turn }: { turn: AgentWorkTurnView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  if (!onStop && !stopping) return null;
  return (
    <div className="grid w-fit shrink-0">
      <Button variant="outline" size="sm" touchTarget="coarse" disabled={stopping} onClick={onStop}>
        <Square aria-hidden />
        {stopping ? "Stopping…" : "Stop"}
      </Button>
    </div>
  );
}

export function RemoveQueuedWork({
  items,
  onRemoved,
}: {
  items: readonly AgentWorkItemView[];
  onRemoved?: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const remove = useAttentionAction(userId, organizationId);
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <div className="grid w-fit shrink-0">
        <Button
          type="button"
          variant="destructive-ghost"
          size="sm"
          touchTarget="coarse"
          disabled={remove.isPending}
          onClick={() => {
            remove.reset();
            setConfirming(true);
          }}
        >
          <Trash2 aria-hidden="true" />
          Remove from queue
        </Button>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Remove this work from the queue?"
          description={`Removes ${items.length === 1 ? "this input" : `all ${items.length} inputs in this batch`} so the agent will not run it. Source messages and records are kept.`}
          confirmLabel="Remove from queue"
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            void remove
              .mutateAsync({ kind: "discard", ids: items.map((item) => item.id) })
              .then(() => {
                setConfirming(false);
                onRemoved?.();
              })
              .catch(() => {})
          }
        />
      )}
    </>
  );
}

function ScheduledWake({ item }: { item: AgentWorkItemView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const cancel = useItemCommand(userId, organizationId, "cancel-wake");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">
        Wakes at <Timestamp value={item.availableAt} format="datetime" />
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        touchTarget="coarse"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate(item.id)}
      >
        {cancel.isPending ? "Cancelling…" : "Cancel wake"}
      </Button>
    </div>
  );
}

function waitNote(
  reason: Extract<WorkEntry, { kind: "queue" }>["queue"]["waitReason"],
  deviceName?: string,
) {
  if (reason === "desktop_offline")
    return `Open Substrate on ${deviceName ?? "the home desktop"} and select this workspace to pick up the work.`;
  if (reason === "pickup")
    return "A recent desktop heartbeat does not confirm that its work loop is responding. No pickup has been confirmed yet.";
  if (reason === "session_closed") return "Open the source conversation and send a new message.";
  return undefined;
}

type SourceMessage = { messageId: string; conversationId: string };

export function queuedSources(queue: AgentQueuedWorkView) {
  const sourceMessages: SourceMessage[] = [];
  const subscriptions = new Set<string>();
  const reasons = new Set<string>();
  for (const { sourceRef, source } of queue.items) {
    if (!sourceRef) continue;
    if (sourceRef.source === "owner_message") sourceMessages.push(sourceRef);
    if (sourceRef.source === "subscription_event") subscriptions.add(sourceRef.subscriptionId);
    if (!queue.wakeReasons && source !== "thread_context") reasons.add(wakeReason(sourceRef));
  }
  return {
    sourceMessages,
    matchedMessages: queue.matchedMessages,
    subscriptionIds: [...subscriptions],
    wakeReasons: queue.wakeReasons ?? [...reasons],
  };
}

function WorkSources({
  organizationId,
  session,
  turn,
  sources,
  previews,
  subscriptionIds,
}: {
  organizationId: string;
  session?: AgentWorkSessionView;
  turn?: AgentWorkTurnView;
  sources: SourceMessage[];
  previews: Record<string, string>;
  subscriptionIds: string[];
}) {
  if ((turn && !turn.placeVisible) || session?.placeVisible === false)
    return <p className="text-sm text-muted-foreground">{hiddenConversation}</p>;
  const key = turn?.sessionKey ?? session?.key;
  const parsed = key && parseSessionKey(key);
  const agentId = turn?.userAgentId ?? session?.userAgentId;
  let controls;
  if (parsed && agentId) {
    if (parsed.kind === "task")
      controls = (
        <>
          <Link
            {...taskLink(organizationId, parsed.id)}
            className="text-sm text-primary hover:underline"
          >
            View task
          </Link>
          {subscriptionIds.map((id) => (
            <SourceControls key={id} agentId={agentId} kind="subscription" id={id} />
          ))}
        </>
      );
    else if (parsed.kind === "routine" || parsed.kind === "subscription")
      controls = <SourceControls agentId={agentId} kind={parsed.kind} id={parsed.id} />;
    else if (parsed.kind === "memory")
      controls = (
        <Link
          {...agentLink(organizationId, agentId, { view: "profile" })}
          className="text-sm text-primary hover:underline"
        >
          View memory
        </Link>
      );
  }
  if (controls || sources.length)
    return (
      <>
        {controls}
        {sources.map((source, index) => {
          const label = sources.length > 1 ? `Source message ${index + 1}` : "Open source message";
          return (
            <Link
              key={source.messageId}
              {...messageLink(organizationId, source.conversationId, source.messageId)}
              aria-label={label}
              className="grid w-fit max-w-full gap-1 text-sm wrap-anywhere text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
            >
              <span className="flex items-center gap-2">
                {label}
                <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
              </span>
              {previews[source.messageId] && (
                <span className="text-sm text-foreground">
                  {workSubject(previews[source.messageId])}
                </span>
              )}
            </Link>
          );
        })}
      </>
    );
  const place = session?.origin ?? session?.destination;
  if (place)
    return (
      <Link
        {...messageLink(organizationId, place.conversationId, place.threadId ?? undefined)}
        className="text-sm text-primary hover:underline"
      >
        Open conversation
      </Link>
    );
  return (
    <p className="text-sm text-muted-foreground">
      {session?.kind === "routine" ? "Scheduled routine" : "No accessible source message"}
    </p>
  );
}

export function WorkDetail({
  entry,
  currentTurns,
  session,
  name,
  status,
  requests,
  sourcePreviews,
  now,
  onBack,
  onSelectTurn,
  onTranscript,
}: {
  entry: WorkEntry;
  currentTurns: readonly AgentWorkTurnView[];
  session?: AgentWorkSessionView;
  name: string;
  status?: AgentStatusView;
  requests: readonly AgentRequestView[];
  sourcePreviews: Record<string, string>;
  now: number;
  onBack: () => void;
  onSelectTurn: (id: string) => void;
  onTranscript: (id: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const turn = entry.kind === "turn" ? entry.turn : undefined;
  const queue = entry.kind === "queue" ? entry.queue : undefined;
  const canInterrupt = currentTurns.some(
    (current) => current.sessionId === queue?.sessionId && interruptibleTurn(current),
  );
  const local = useLocalTranscript(userId, organizationId, turn);
  const open = requests.filter(
    (request) => turn?.placeVisible && request.turnId === turn.id && isOpenRequest(request),
  );
  const workStatus =
    entry.kind === "turn"
      ? { tone: turnTone(entry.turn, open[0]), label: turnLabel(entry.turn, now, open[0]) }
      : queueStatus(entry.queue);
  const startedAt =
    entry.kind === "turn"
      ? (entry.turn.startedAt ?? entry.turn.createdAt)
      : entry.queue.items[0]?.createdAt;
  const blockingTurnId = queue?.blockingTurnId;
  let desktopInfo: string | undefined;
  if (turn?.deviceName) desktopInfo = `Desktop: ${turn.deviceName}`;
  else if (status?.device) desktopInfo = `Home desktop: ${status.device.name}`;
  const work = entry.kind === "turn" ? entry.turn : queuedSources(entry.queue);
  const anchors =
    turn?.requestAnchors.flatMap((anchor) =>
      anchor.anchorMessageId && session?.origin
        ? [{ messageId: anchor.anchorMessageId, conversationId: session.origin.conversationId }]
        : [],
    ) ?? [];
  const messages = [...work.sourceMessages, ...anchors, ...(work.matchedMessages ?? [])];
  const links = [...new Map(messages.map((message) => [message.messageId, message])).values()];
  const outputs = turn?.outputs.filter((output) => output.kind !== "request") ?? [];
  const note = queue ? waitNote(queue.waitReason, status?.device?.name) : undefined;
  const needsSettings =
    queue && ["no_desktop", "agent_off", "background_paused"].includes(queue.waitReason);
  return (
    <section aria-label="Work details" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageSheetHeader
        title="Work details"
        actions={
          turn &&
          local && (
            <IconAction label="Transcript" onClick={() => onTranscript(turn.id)}>
              <FileText aria-hidden="true" />
            </IconAction>
          )
        }
      />
      <PageSheetBody>
        <div className="grid min-w-0 content-start gap-6 wrap-anywhere">
          <header className="grid min-w-0 gap-2">
            <Heading level={2} variant="record">
              {entry.subject}
            </Heading>
            <div className="flex flex-wrap items-center gap-2">
              <WorkStatusTag status={workStatus} />
              <span className="text-xs text-muted-foreground">
                {turn ? "Started " : "Queued "}
                {startedAt && <Timestamp value={startedAt} />}
              </span>
              {queue && queue.items.length > 1 && (
                <span className="text-xs text-muted-foreground">
                  {queue.items.length} inputs in this batch
                </span>
              )}
            </div>
            {queue && <RemoveQueuedWork items={queue.items} onRemoved={onBack} />}
            {turn && <StopWorkButton turn={turn} />}
            {turn?.inferredReply && <DisableProactiveAssistance agentId={turn.userAgentId} />}
          </header>
          {turn?.placeVisible && turn.status === "needs_attention" && (
            <RecordSection title="Needs you">
              <NeedsAttention turn={turn} agentName={name} />
            </RecordSection>
          )}
          {open.length > 0 && (
            <RecordSection title="Needs your response">
              {open.map((request) => (
                <RequestCard key={request.id} request={request} inline />
              ))}
            </RecordSection>
          )}
          {turn?.activity && (
            <RecordSection title="Latest activity">
              <p className="text-sm">{turn.activity}</p>
            </RecordSection>
          )}
          {turn?.placeVisible && (turn.finishedAt || outputs.length > 0) && (
            <RecordSection title="Results" count={outputs.length || undefined}>
              {outputs.length ? (
                outputs.map((output) => {
                  const link = outputLink(organizationId, output);
                  const label = output.kind === "message" ? "Published reply" : outputLabel(output);
                  return link ? (
                    <Link key={output.id} {...link} className={arrowLinkClass}>
                      {label}
                      <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
                    </Link>
                  ) : (
                    <p key={output.id} className="text-sm">
                      {label}
                    </p>
                  );
                })
              ) : (
                <p className="text-sm text-muted-foreground">
                  {turn.outcome === "silent"
                    ? "Checked · nothing to report"
                    : "No published results"}
                </p>
              )}
            </RecordSection>
          )}
          {queue && (
            <RecordSection
              title={queue.waitReason === "uncertain" ? "Needs your decision" : "Why it’s waiting"}
            >
              <p className="text-sm">{queueReasons[queue.waitReason]}</p>
              {note && <p className="text-sm text-muted-foreground">{note}</p>}
              {queue.waitReason === "background_paused" && status?.device && session && (
                <ResumeDevice agentId={session.userAgentId} device={status.device} />
              )}
              {needsSettings && (
                <div className="grid w-fit shrink-0">
                  <Button asChild variant="outline" size="sm">
                    <Link
                      {...agentLink(organizationId, session?.userAgentId, {
                        settings: "running",
                        view: "work",
                      })}
                    >
                      {queue.waitReason === "no_desktop"
                        ? "Choose a desktop"
                        : "Open agent settings"}
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              )}
              {blockingTurnId && (
                <div className="grid w-fit shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSelectTurn(blockingTurnId)}
                  >
                    Open earlier work
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              )}
              {queue.items
                .filter((item) => item.source === "self_wake" && item.status === "pending")
                .map((item) => (
                  <ScheduledWake key={item.id} item={item} />
                ))}
              {queue.items
                .filter((item) => item.held || item.status === "uncertain")
                .map((item) => (
                  <InboxReceipt
                    key={item.id}
                    item={item}
                    context={{
                      agentName: name,
                      ahead: 0,
                      busy: false,
                      device: status?.device,
                      canInterrupt,
                    }}
                  />
                ))}
            </RecordSection>
          )}
          {work.wakeReasons.length > 0 && (
            <RecordSection title={queue ? "Why this work is queued" : "Why this work started"}>
              <p className="text-sm">{work.wakeReasons.join(" · ")}</p>
              {desktopInfo && <p className="text-sm text-muted-foreground">{desktopInfo}</p>}
            </RecordSection>
          )}
          <RecordSection title="From" count={links.length > 1 ? links.length : undefined}>
            <WorkSources
              organizationId={organizationId}
              turn={turn}
              session={session}
              sources={links}
              previews={sourcePreviews}
              subscriptionIds={work.subscriptionIds ?? []}
            />
          </RecordSection>
        </div>
      </PageSheetBody>
    </section>
  );
}
