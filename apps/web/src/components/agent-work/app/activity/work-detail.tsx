import type {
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
import { useLocalTranscript } from "../../transcript/use-local-transcript";
import { useStopTurn } from "../../turns/use-stop-turn";
import { WorkStatusTag } from "../../work-ui";
import { DisableProactiveAssistance, ResumeDevice, SourceControls } from "./source-controls";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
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
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import {
  queueReasons,
  queueStatus,
  workSubject,
  type WorkEntry,
} from "@/lib/agent-work/work-console";
import { agentLink, messageLink, taskLink } from "@/lib/navigation/record-links";
import { useAttentionAction, useCancelWake } from "@/queries/agent-work/mutations";
import { ArrowRight, ArrowUpRight, FileText, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";

export function StopWorkButton({ turn }: { turn: AgentWorkTurnView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  if (!onStop && !stopping) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      // oxlint-disable-next-line shadcn/no-restyle -- Keep work controls easy to tap without changing desktop density.
      className="w-fit [@media(pointer:coarse)]:min-h-11"
      disabled={stopping}
      onClick={onStop}
    >
      <Square aria-hidden />
      {stopping ? "Stopping…" : "Stop"}
    </Button>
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
      <Button
        type="button"
        variant="destructive-ghost"
        size="sm"
        // oxlint-disable-next-line shadcn/no-restyle -- Keep queue removal easy to tap without changing desktop density.
        className="w-fit [@media(pointer:coarse)]:min-h-11"
        disabled={remove.isPending}
        onClick={() => {
          remove.reset();
          setConfirming(true);
        }}
      >
        <Trash2 aria-hidden="true" />
        Remove from queue
      </Button>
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
            // The refetched activity drops the batch and unmounts these details first, so
            // mutate's own callbacks would not run.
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

/** A wake the agent set for itself, which the owner can cancel before it runs. */
function ScheduledWake({ item }: { item: AgentWorkItemView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const cancel = useCancelWake(userId, organizationId);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">
        Wakes at <Timestamp value={item.availableAt} format="datetime" />
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        // oxlint-disable-next-line shadcn/no-restyle -- Keep wake cancellation easy to tap without changing desktop density.
        className="[@media(pointer:coarse)]:min-h-11"
        disabled={cancel.isPending}
        onClick={() =>
          cancel.mutate(item.id, {
            onError: (error) =>
              toast.error(actionErrorMessage(error, "We couldn’t cancel the wake. Try again.")),
          })
        }
      >
        {cancel.isPending ? "Cancelling…" : "Cancel wake"}
      </Button>
    </div>
  );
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
  sources: { messageId: string; conversationId: string }[];
  previews: Record<string, string>;
  subscriptionIds: string[];
}) {
  if (session?.placeVisible === false)
    return <p className="text-sm text-muted-foreground">{hiddenConversation}</p>;
  const key = turn?.sessionKey ?? session?.key;
  const source = key && parseSessionKey(key);
  const agentId = turn?.userAgentId ?? session?.userAgentId;
  let controls;
  if (source && agentId) {
    if (source.kind === "task")
      controls = (
        <>
          <Link
            {...taskLink(organizationId, source.id)}
            className="text-sm text-primary hover:underline"
          >
            View task
          </Link>
          {subscriptionIds.map((id) => (
            <SourceControls key={id} agentId={agentId} kind="subscription" id={id} />
          ))}
        </>
      );
    if (source.kind === "routine" || source.kind === "subscription")
      controls = <SourceControls agentId={agentId} kind={source.kind} id={source.id} />;
    if (source.kind === "memory")
      controls = (
        <Link
          {...agentLink(organizationId, agentId, { settings: "memory" })}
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
  let label = "No accessible source message";
  if (session?.kind === "routine") label = "Scheduled routine";
  return <p className="text-sm text-muted-foreground">{label}</p>;
}

export function WorkDetail({
  entry,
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
  const local = useLocalTranscript(userId, organizationId, turn);
  const queue = entry.kind === "queue" ? entry.queue : undefined;
  const open = requests.filter(
    (request) => turn?.placeVisible && request.turnId === turn.id && isOpenRequest(request),
  );
  const workStatus = turn
    ? { tone: turnTone(turn, open[0]), label: turnLabel(turn, now, open[0]) }
    : queueStatus(queue!);
  const sources =
    turn?.sourceMessages ??
    queue?.items.flatMap((item) => {
      const ref = item.sourceRef;
      return ref?.source === "owner_message" ? [{ ...ref, createdAt: item.createdAt }] : [];
    }) ??
    [];
  const anchors =
    turn?.requestAnchors.flatMap((anchor) =>
      anchor.anchorMessageId && session?.origin
        ? [{ messageId: anchor.anchorMessageId, conversationId: session.origin.conversationId }]
        : [],
    ) ?? [];
  const matched = turn?.matchedMessages ?? queue?.matchedMessages ?? [];
  const links = [
    ...new Map(
      [...sources, ...anchors, ...matched].map((source) => [source.messageId, source]),
    ).values(),
  ];
  const outputs = turn?.outputs.filter((output) => output.kind !== "request") ?? [];
  const blocked = queue?.blockingTurnId;
  const subscriptionIds = turn?.subscriptionIds ?? [
    ...new Set(
      queue?.items.flatMap((item) =>
        item.sourceRef?.source === "subscription_event" ? [item.sourceRef.subscriptionId] : [],
      ),
    ),
  ];
  const reasons = turn?.wakeReasons ??
    queue?.wakeReasons ?? [
      ...new Set(
        queue?.items.flatMap((item) =>
          item.sourceRef && item.source !== "thread_context" ? [wakeReason(item.sourceRef)] : [],
        ) ?? [],
      ),
    ];
  const settings =
    queue && ["no_desktop", "agent_off", "background_paused"].includes(queue.waitReason);
  let resultNote = "No published results yet";
  if (turn?.finishedAt) resultNote = "No published results";
  if (turn?.outcome === "silent") resultNote = "Checked · nothing to report";
  const results = turn && (
    <RecordSection title="Results" count={outputs.length || undefined}>
      {outputs.length ? (
        outputs.map((output) => {
          const link = outputLink(organizationId, output);
          const label = output.kind === "message" ? "Published reply" : outputLabel(output);
          return link ? (
            <Link
              key={output.id}
              {...link}
              className="flex w-fit max-w-full items-center gap-2 text-sm wrap-anywhere text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
            >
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
        <p className="text-sm text-muted-foreground">{resultNote}</p>
      )}
    </RecordSection>
  );
  return (
    <section aria-label="Work details" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageSheetHeader
        title="Work details"
        actions={
          turn && local && (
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
                <Timestamp
                  value={turn?.startedAt ?? turn?.createdAt ?? queue!.items[0]!.createdAt}
                />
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
          {turn?.placeVisible && (turn.finishedAt || outputs.length > 0) ? results : null}
          {queue && (
            <RecordSection
              title={queue.waitReason === "uncertain" ? "Needs your decision" : "Why it’s waiting"}
            >
              <p className="text-sm">{queueReasons[queue.waitReason]}</p>
              {queue.waitReason === "desktop_offline" && (
                <p className="text-sm text-muted-foreground">
                  Open Substrate on {status?.device?.name ?? "the home desktop"} and select this
                  workspace to pick up the work.
                </p>
              )}
              {queue.waitReason === "pickup" && (
                <p className="text-sm text-muted-foreground">
                  A recent desktop heartbeat does not confirm that its work loop is responding. No
                  pickup has been confirmed yet.
                </p>
              )}
              {queue.waitReason === "session_closed" && (
                <p className="text-sm text-muted-foreground">
                  Open the source conversation and send a new message.
                </p>
              )}
              {queue.waitReason === "background_paused" && status?.device && session && (
                <ResumeDevice agentId={session.userAgentId} device={status.device} />
              )}
              {settings && (
                <Button asChild variant="outline" size="sm" className="w-fit">
                  <Link
                    {...agentLink(organizationId, session?.userAgentId, {
                      settings: "running",
                      view: "work",
                    })}
                  >
                    {queue.waitReason === "no_desktop" ? "Choose a desktop" : "Open agent settings"}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              )}
              {blocked && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => onSelectTurn(blocked)}
                >
                  Open earlier work
                  <ArrowRight aria-hidden="true" />
                </Button>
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
                    context={{ agentName: name, ahead: 0, busy: false, device: status?.device }}
                  />
                ))}
            </RecordSection>
          )}
          {reasons.length > 0 && (
            <RecordSection title={queue ? "Why this work is queued" : "Why this work started"}>
              <p className="text-sm">{reasons.join(" · ")}</p>
              {turn?.deviceName ? (
                <p className="text-sm text-muted-foreground">Desktop: {turn.deviceName}</p>
              ) : (
                status?.device && (
                  <p className="text-sm text-muted-foreground">
                    Home desktop: {status.device.name}
                  </p>
                )
              )}
            </RecordSection>
          )}
          <RecordSection title="From" count={links.length > 1 ? links.length : undefined}>
            {turn && !turn.placeVisible ? (
              <p className="text-sm text-muted-foreground">{hiddenConversation}</p>
            ) : (
              <WorkSources
                organizationId={organizationId}
                turn={turn}
                session={session}
                sources={links}
                previews={sourcePreviews}
                subscriptionIds={subscriptionIds}
              />
            )}
          </RecordSection>
        </div>
      </PageSheetBody>
    </section>
  );
}
