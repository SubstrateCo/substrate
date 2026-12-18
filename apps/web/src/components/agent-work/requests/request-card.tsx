import type { AgentRequestPayload, AgentRequestView } from "@substrate/contracts/agent-work";
import { hiddenConversation } from "@substrate/contracts/agent-work";
import type { RecordLabel } from "@substrate/contracts/context/input";
import { ApiError } from "@substrate/contracts/http-result";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { DecisionActions } from "../attention/decision-actions";
import { ProposalPreview } from "./proposal-preview";
import { QuestionsRequest } from "./questions-request";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { MessageCard, MessageCardBody } from "@/components/messaging/messages/message-card";
import { Fold } from "@/components/motion/fold";
import { ActorKindTag } from "@/components/people/actor-avatar";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { useNow } from "@/hooks/timing/use-now";
import { actorIdentity } from "@/lib/actors/identity";
import { proposalResultLink } from "@/lib/agent-work/links";
import {
  proposalDetailTask,
  proposalRecordIds,
  proposalTarget,
  proposalTargetDeleted,
  proposalTargetHidden,
  proposalTargetLoading,
  type ProposalLookups,
  type ProposalTarget,
} from "@/lib/agent-work/requests/proposal-target";
import {
  isOpenRequest,
  requestDeadline,
  requestOutcome,
  type RequestOutcomeTone,
} from "@/lib/agent-work/requests/requests";
import { formatDuration } from "@/lib/agent-work/time";
import type { RecordLink } from "@/lib/navigation/record-links";
import { useRequestAction, type RequestAction } from "@/queries/agent-work/mutations";
import { recordLabelsOptions } from "@/queries/context/links";
import { projectQueryOptions } from "@/queries/tasks/options";
import {
  ArrowUpRight,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Hand,
  Hourglass,
  Lightbulb,
  Reply,
  type LucideIcon,
} from "lucide-react";

const hiddenRequestTitle = "A request you can’t open";
/** A proposal whose record is gone can only be dismissed: the owner could open it, so say so. */
export const proposalDeletedNotice = "The record was deleted. This request can no longer run.";

const LIVE_WINDOW_MS = 10_000;

function useArrivedLive(createdAt: string | Date) {
  const [mountedAt] = useState(Date.now);
  return Math.abs(mountedAt - new Date(createdAt).getTime()) < LIVE_WINDOW_MS;
}

const failures: Record<RequestAction["kind"], string> = {
  respond: "We couldn’t send your answer. Try again.",
  approve: "We couldn’t approve this. Try again.",
  decline: "We couldn’t decline this. Try again.",
};

const labelBatch = 50;

function useProposalTarget(
  organizationId: string,
  request: AgentRequestView,
  { enabled = true }: { enabled?: boolean } = {},
): ProposalTarget | null {
  const action = enabled ? request.proposal?.action : undefined;
  const ids = action ? proposalRecordIds(action) : [];
  const batches = Array.from({ length: Math.ceil(ids.length / labelBatch) }, (_, index) =>
    ids.slice(index * labelBatch, (index + 1) * labelBatch),
  );
  const reads = useQueries({
    queries: batches.map((batch) => recordLabelsOptions(organizationId, batch)),
  });
  const labels = new Map<string, RecordLabel>(
    reads.flatMap((read) => (read.data ?? []).map((label) => [label.id, label] as const)),
  );
  const pending = reads.some((read) => read.isPending);
  const failed = reads.some((read) => read.isError);

  const taskId = action && proposalDetailTask(action);
  const taskLabel = taskId ? labels.get(taskId) : undefined;
  const projectId = taskLabel?.type === "task" ? (taskLabel.location ?? undefined) : undefined;
  const detail = useQuery(projectQueryOptions(organizationId, projectId));
  if (!action) return null;

  const lookups: ProposalLookups = {
    organizationId,
    deletedIds: request.proposal?.deletedRecordIds,
    label: (id) => {
      const label = labels.get(id);
      if (label) return label;
      return pending && !failed ? undefined : null;
    },
    project: (id) => {
      if (id !== projectId) return null;
      if (detail.isPending) return undefined;
      return detail.error ? null : detail.data;
    },
  };
  return proposalTarget(action, lookups);
}

function failure(error: Error, fallback: string) {
  return error instanceof ApiError && error.code === "CONFLICT"
    ? "Already answered on another device."
    : actionErrorMessage(error, fallback);
}

function RequestResult({
  request,
  link,
}: {
  request: AgentRequestView;
  link?: { link: RecordLink; label: string };
}) {
  const { payload } = request;
  let title = hiddenRequestTitle;
  if (payload) title = payload.type === "proposal" ? payload.summary : payload.title;
  // A single question names itself better than its card title.
  if (payload?.type === "questions" && payload.questions.length === 1)
    title = payload.questions[0]!.question;
  const outcome = requestOutcome(request);
  const { icon: Icon, className } = outcomeLooks[outcome.tone];
  return (
    <div className="mt-1 grid min-w-0 gap-0.5 text-xs">
      <p className="flex min-w-0 items-center gap-x-1.5 text-muted-foreground">
        <span className="max-w-1/2 shrink-0 truncate font-medium text-foreground">
          {request.agent.name}
        </span>
        <span className="shrink-0 empty:hidden">
          <ProviderTag request={request} />
        </span>
        <span className="min-w-0 truncate" title={title}>
          {title}
        </span>
      </p>
      <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        <span className={`inline-flex items-center gap-1 font-medium ${className}`}>
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          {outcome.status}
        </span>
        {link && (
          <Link
            {...link.link}
            className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
          >
            {link.label}
            <ArrowUpRight aria-hidden="true" className="size-3" />
          </Link>
        )}
      </p>
      {outcome.detail && (
        <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">{outcome.detail}</p>
      )}
    </div>
  );
}

/** Each outcome's icon and colour. Failed alone takes the error colour; its icon and word say it too. */
const outcomeLooks: Record<RequestOutcomeTone, { icon: LucideIcon; className: string }> = {
  done: { icon: CircleCheck, className: "text-foreground [&>svg]:text-success" },
  failed: { icon: CircleAlert, className: "text-destructive" },
  declined: { icon: CircleX, className: "text-foreground [&>svg]:text-muted-foreground" },
  expired: { icon: Clock, className: "text-foreground [&>svg]:text-muted-foreground" },
  answered: { icon: Reply, className: "text-foreground [&>svg]:text-muted-foreground" },
  waiting: { icon: Hourglass, className: "text-foreground [&>svg]:text-muted-foreground" },
};

function Deadline({ deadline }: { deadline: number }) {
  const now = useNow(true);
  const remaining = deadline - now;
  return remaining > 0 ? <>Expires in {formatDuration(remaining)}</> : <>Expired</>;
}

function RequestError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <DecisionActions>
      <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
        <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        {message}
      </p>
    </DecisionActions>
  );
}

function ApprovalRequest({
  payload,
  pendingOptionId,
  onRespond,
}: {
  payload: Extract<AgentRequestPayload, { type: "approval" }>;
  pendingOptionId?: string;
  onRespond: (optionId: string) => void;
}) {
  const pending = pendingOptionId !== undefined;
  const styled = [
    ...payload.options.filter((option) => option.style === "approve"),
    ...payload.options.filter((option) => option.style === "deny"),
  ];
  const primary = styled.length ? styled : payload.options.slice(0, 2);
  const more = styled.length
    ? payload.options.filter((option) => option.style === "neutral")
    : payload.options.slice(2);
  const sendingMore = more.find((option) => option.id === pendingOptionId);
  return (
    <div className="grid min-w-0 gap-2.5">
      {payload.detail && (
        <CodeBlock size="sm" wrap viewport="expanded">
          <CodeBlockContent>{payload.detail}</CodeBlockContent>
        </CodeBlock>
      )}
      <DecisionActions>
        <div className="flex flex-wrap gap-2">
          {primary.map((option) => (
            <PendingButton
              key={option.id}
              type="button"
              size="sm-wrap"
              touchTarget="coarse"
              variant={option.style === "approve" ? "default" : "outline"}
              disabled={pending}
              pending={option.id === pendingOptionId}
              onClick={() => onRespond(option.id)}
            >
              {option.label}
            </PendingButton>
          ))}
          {more.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <PendingButton
                  type="button"
                  size="sm"
                  touchTarget="coarse"
                  variant="ghost"
                  disabled={pending}
                  pending={!!sendingMore}
                >
                  More
                  <ChevronDown aria-hidden="true" data-icon="inline-end" />
                </PendingButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {more.map((option) => (
                  <DropdownMenuItem key={option.id} onSelect={() => onRespond(option.id)}>
                    {option.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </DecisionActions>
    </div>
  );
}

/** An external agent's request names its provider beside its name; a harness agent's names none. */
function ProviderTag({ request }: { request: AgentRequestView }) {
  const { name, provider } = request.agent;
  if (!provider) return null;
  return <ActorKindTag actor={actorIdentity({ type: "agent", name, provider })} size="sm" />;
}

export function RequestCard({
  request,
  inline = false,
}: {
  request: AgentRequestView;
  inline?: boolean;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const attempt = useRequestAction(userId, organizationId);
  const deadline = requestDeadline(request);
  const now = useExpiryTime(isOpenRequest(request) && request.expiresAt ? [request.expiresAt] : []);
  const expired = isOpenRequest(request) && deadline !== null && now >= deadline;
  const open = isOpenRequest(request) && !expired;
  const target = useProposalTarget(organizationId, request, { enabled: open });
  const deleted = !!target && proposalTargetDeleted(target);
  const arriving = useArrivedLive(request.createdAt);
  if (!open)
    return (
      <Fold state="closed">
        <RequestResult
          request={expired ? { ...request, status: "expired" } : request}
          link={proposalResultLink(organizationId, request)}
        />
      </Fold>
    );
  const pending = attempt.isPending ? attempt.variables : undefined;
  const error = attempt.isError
    ? failure(attempt.error, failures[attempt.variables.kind])
    : undefined;
  const requestId = request.id;
  const context = request.proposal?.context;
  const { payload } = request;
  const busy = attempt.isPending;
  let title = hiddenRequestTitle;
  let meta: ReactNode;
  let body: ReactNode;
  if (!payload)
    body = (
      <p className="text-xs text-muted-foreground">
        {request.agent.name} needs you in {hiddenConversation.toLowerCase()}.
      </p>
    );
  else if (payload.type === "proposal") {
    title = `${request.agent.name} proposes`;
    if (deadline) meta = <Deadline deadline={deadline} />;
    body = (
      <>
        {request.proposal && target ? (
          <ProposalPreview target={target} />
        ) : (
          <p className="text-xs text-muted-foreground">The proposed action is unavailable.</p>
        )}
        {context &&
          target &&
          !deleted &&
          !proposalTargetHidden(target) &&
          !proposalTargetLoading(target) && (
            <div className="grid gap-1 text-xs text-muted-foreground">
              <p className="wrap-anywhere">
                Why now: {context.whyNow}
                {request.place.access === "visible" && ` · ${request.place.conversationName}`}
              </p>
              {context.evidence && (
                <p className="wrap-anywhere">Source message: “{context.evidence}”</p>
              )}
              <p>
                Approval applies once
                {context.records > 0 &&
                  ` · ${context.records} record${context.records === 1 ? "" : "s"}`}
                {context.messages > 0 &&
                  ` · ${context.messages} message${context.messages === 1 ? "" : "s"}`}
                {context.turnTokens !== null &&
                  ` · Turn usage: ${context.turnTokens.toLocaleString()} tokens`}
              </p>
            </div>
          )}
        {deleted && <p className="text-xs text-muted-foreground">{proposalDeletedNotice}</p>}
        {!deleted && target && proposalTargetHidden(target) && (
          <p className="text-xs text-muted-foreground">
            You can’t open everything this changes, so you can’t approve it.
          </p>
        )}
        <RequestError message={error} />
        <DecisionActions>
          <div className="flex flex-wrap gap-2">
            {!deleted && (
              <PendingButton
                type="button"
                size="sm"
                touchTarget="coarse"
                disabled={
                  busy ||
                  !request.proposal ||
                  !target ||
                  proposalTargetLoading(target) ||
                  proposalTargetHidden(target)
                }
                pending={pending?.kind === "approve"}
                onClick={() =>
                  attempt.mutate({
                    kind: "approve",
                    requestId,
                    action: request.proposal?.action ?? null,
                  })
                }
              >
                {target?.type === "delete_records" ? "Delete all" : "Approve"}
              </PendingButton>
            )}
            <PendingButton
              type="button"
              size="sm"
              touchTarget="coarse"
              variant="outline"
              disabled={busy}
              pending={pending?.kind === "decline"}
              onClick={() => attempt.mutate({ kind: "decline", requestId })}
            >
              {deleted ? "Dismiss" : "Decline"}
            </PendingButton>
          </div>
        </DecisionActions>
      </>
    );
  } else {
    title =
      payload.type === "questions" && request.turnId === null
        ? `${request.agent.name} has a question`
        : payload.title;
    if (deadline) meta = <Deadline deadline={deadline} />;
    const response = pending?.kind === "respond" ? pending.response : undefined;
    body = (
      <>
        {payload.type === "approval" ? (
          <ApprovalRequest
            payload={payload}
            pendingOptionId={response?.type === "approval" ? response.optionId : undefined}
            onRespond={(optionId) =>
              attempt.mutate({
                kind: "respond",
                requestId,
                response: { type: "approval", optionId },
              })
            }
          />
        ) : (
          <QuestionsRequest
            key={request.id}
            payload={payload}
            pending={busy}
            onSubmit={(response) => attempt.mutate({ kind: "respond", requestId, response })}
          />
        )}
        <RequestError message={error} />
      </>
    );
  }
  return (
    <Fold state="open">
      {inline ? (
        <section aria-label={title} className="grid min-w-0 gap-4 text-sm">
          {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
          {body}
        </section>
      ) : (
        <MessageCard
          icon={payload?.type === "proposal" ? Lightbulb : Hand}
          tone="attention"
          title={title}
          tag={request.agent.provider && <ProviderTag request={request} />}
          meta={meta}
          arriving={arriving}
        >
          <MessageCardBody>{body}</MessageCardBody>
        </MessageCard>
      )}
    </Fold>
  );
}
