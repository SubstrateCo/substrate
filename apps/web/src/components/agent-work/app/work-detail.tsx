import type {
  AgentRequestView,
  AgentStatusView,
  AgentWorkHelperView,
  AgentWorkSessionView,
} from "@substrate/contracts/agent-work";
import { wakeReason } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { InboxReceipt } from "../inbox-receipt";
import { NeedsAttention } from "../needs-attention";
import { RequestCard } from "../requests/request-card";
import { useStopTurn } from "../use-stop-turn";
import { WorkStatusTag } from "../work-status-tag";
import { RemoveQueuedWork } from "./remove-queued-work";
import { ScheduledWake } from "./scheduled-wake";
import { WorkSources } from "./work-sources";
import { RecordSection } from "@/components/layout/record-section";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { outputLabel, outputLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests";
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import { queueReasons, queueStatus, type WorkEntry } from "@/lib/agent-work/work-console";
import { agentLink } from "@/lib/navigation/record-links";
import { ArrowLeft, ArrowRight, ArrowUpRight, FileText, Square } from "lucide-react";

export function WorkDetail({
  entry,
  session,
  name,
  status,
  requests,
  helper,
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
  helper?: AgentWorkHelperView;
  sourcePreviews: Record<string, string>;
  now: number;
  onBack: () => void;
  onSelectTurn: (id: string) => void;
  onTranscript: (id: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const turn = entry.kind === "turn" ? entry.turn : undefined;
  const queue = entry.kind === "queue" ? entry.queue : undefined;
  const open = requests.filter((request) => request.turnId === turn?.id && isOpenRequest(request));
  const workStatus = turn
    ? { tone: turnTone(turn, open[0]), label: turnLabel(turn, now, open[0]) }
    : queueStatus(queue!);
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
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
  const links = [
    ...new Map([...sources, ...anchors].map((source) => [source.messageId, source])).values(),
  ];
  const outputs = turn?.outputs.filter((output) => output.kind !== "request") ?? [];
  const blocked = queue?.blockingTurnId;
  const reasons = turn?.wakeReasons ?? [
    ...new Set(
      queue?.items.flatMap((item) =>
        item.sourceRef && item.source !== "thread_context" ? [wakeReason(item.sourceRef)] : [],
      ) ?? [],
    ),
  ];
  const settings = queue && ["no_desktop", "agent_off"].includes(queue.waitReason);
  let resultNote = "No published results yet";
  if (turn?.finishedAt) resultNote = "No published results";
  if (turn?.outcome === "silent") resultNote = "Checked · nothing to report";
  return (
    <section aria-label="Work details" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back to work
        </Button>
        <div className="flex items-center gap-2">
          {queue && <RemoveQueuedWork items={queue.items} onRemoved={onBack} />}
          {turn && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onTranscript(turn.id)}>
              <FileText aria-hidden="true" />
              Transcript
            </Button>
          )}
          {onStop && (
            <Button type="button" variant="outline" size="sm" disabled={stopping} onClick={onStop}>
              <Square aria-hidden="true" />
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto grid w-full max-w-3xl content-start gap-6">
          <header className="grid gap-2">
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
          </header>
          {reasons.length > 0 && (
            <RecordSection title="Why this work started">
              <p className="text-sm">{reasons.join(" · ")}</p>
            </RecordSection>
          )}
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
                    agentId={session?.userAgentId ?? ""}
                    context={{ agentName: name, ahead: 0, busy: false, device: status?.device }}
                  />
                ))}
            </RecordSection>
          )}
          {turn?.status === "needs_attention" && (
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
          <RecordSection title="From" count={links.length > 1 ? links.length : undefined}>
            <WorkSources
              organizationId={organizationId}
              session={session}
              sources={links}
              previews={sourcePreviews}
            />
          </RecordSection>
          {turn?.activity && (
            <RecordSection title="Latest activity">
              <p className="text-sm">{turn.activity}</p>
            </RecordSection>
          )}
          {turn && (
            <RecordSection title="Results" count={outputs.length || undefined}>
              {outputs.length ? (
                outputs.map((output) => {
                  const link = outputLink(organizationId, output);
                  const label = output.kind === "message" ? "Published reply" : outputLabel(output);
                  return link ? (
                    <Link
                      key={output.id}
                      {...link}
                      className="flex w-fit items-center gap-2 text-sm text-primary hover:underline"
                    >
                      {label}
                      <ArrowUpRight aria-hidden="true" className="size-3.5" />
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
          )}
          {helper?.report && (
            <RecordSection title="Helper report">
              <MessageMarkdown body={helper.report} />
            </RecordSection>
          )}
        </div>
      </div>
    </section>
  );
}
