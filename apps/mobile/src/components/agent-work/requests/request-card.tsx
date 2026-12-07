import type { AgentRequestPayload, AgentRequestView } from "@substrate/contracts/agent-work";
import {
  approvalOptions,
  hiddenRequestTitle,
  requestFailure,
  requestPending,
  requestTitle,
  type RequestAction,
} from "@substrate/contracts/agent-work/presentation/actions";
import { hiddenConversation } from "@substrate/contracts/agent-work/presentation/hidden-records";
import { proposalResultLink } from "@substrate/contracts/agent-work/presentation/links";
import {
  proposalTargetHidden,
  proposalTargetLoading,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-target";
import {
  isOpenRequest,
  requestDeadline,
  requestOutcome,
} from "@substrate/contracts/agent-work/presentation/requests/requests";
import { formatDuration } from "@substrate/contracts/agent-work/presentation/time";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { MessageCard } from "../message-card";
import { PendingButton } from "../pending-button";
import { ActionError } from "../work-ui";
import { ProposalPreview } from "./proposal-preview";
import { QuestionsRequest } from "./questions-request";
import { Fold } from "@/components/motion";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { workLinks } from "@/features/agent-work/links";
import { useRequestAction } from "@/features/agent-work/mutations";
import { useNow } from "@/features/agent-work/use-now";
import { useProposalTarget } from "@/features/agent-work/use-proposal-target";
import { errorText } from "@/features/records/format";
import { ActionSheet } from "@/features/records/ui/sheet";
import { ArrowUpRight, ChevronDown, Hand, Lightbulb, type LucideIcon } from "lucide-react-native";

function RequestResult({ request }: { request: AgentRequestView }) {
  const { openLink } = useAgentWorkEnv();
  const link = proposalResultLink(workLinks, request);
  const title = requestTitle(request);
  return (
    <View className="mt-1 flex-row flex-wrap items-center gap-x-1.5">
      <Text className="shrink text-xs text-muted-foreground" numberOfLines={1}>
        {title}
      </Text>
      <Text className="text-xs text-muted-foreground">· {requestOutcome(request)}</Text>
      {link ? (
        <Pressable
          role="link"
          pressScale={false}
          hitSlop={8}
          onPress={() => openLink(link.link)}
          className="flex-row items-center gap-0.5"
        >
          <Text className="text-xs font-medium text-primary">{link.label}</Text>
          <Icon as={ArrowUpRight} className="size-3 text-primary" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Counts down to a blocking request's deadline, every second. */
function Deadline({ deadline }: { deadline: number }) {
  const now = useNow(true);
  const remaining = deadline - now;
  return (
    <Text className="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
      {remaining > 0 ? `Expires in ${formatDuration(remaining)}` : "Expired"}
    </Text>
  );
}

function RequestFrame({
  inline,
  title,
  icon,
  meta,
  createdAt,
  children,
}: {
  inline: boolean;
  title: string;
  icon: LucideIcon;
  meta?: ReactNode;
  createdAt: string;
  children: ReactNode;
}) {
  if (inline)
    return (
      <View accessibilityLabel={title} className="gap-4">
        {meta}
        {children}
      </View>
    );
  return (
    <MessageCard icon={icon} tone="attention" title={title} meta={meta} createdAt={createdAt}>
      {children}
    </MessageCard>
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
  const [more, setMore] = useState(false);
  const pending = pendingOptionId !== undefined;
  const { primary, more: others } = approvalOptions(payload);
  const sendingMore = others.some((option) => option.id === pendingOptionId);
  return (
    <View className="gap-2.5">
      {payload.detail ? (
        <View className="max-h-48 rounded-md bg-muted px-2.5 py-2">
          <Text className="font-mono text-xs" selectable>
            {payload.detail}
          </Text>
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {primary.map((option) => (
          <PendingButton
            key={option.id}
            size="sm"
            variant={option.style === "approve" ? "default" : "outline"}
            disabled={pending}
            pending={option.id === pendingOptionId}
            label={option.label}
            onPress={() => onRespond(option.id)}
          />
        ))}
        {others.length > 0 ? (
          <PendingButton
            size="sm"
            variant="ghost"
            disabled={pending}
            pending={sendingMore}
            label="More"
            trailingIcon={ChevronDown}
            accessibilityHint="Shows more answers"
            onPress={() => setMore(true)}
          />
        ) : null}
      </View>
      {more ? (
        <ActionSheet
          title={payload.title}
          onClose={() => setMore(false)}
          actions={others.map((option) => ({
            label: option.label,
            onPress: () => onRespond(option.id),
          }))}
        />
      ) : null}
    </View>
  );
}

/**
 * A request from an agent: questions to answer, an approval with its options, or a proposal to
 * approve or decline. Once answered it folds into its outcome. In the timeline it is a card; in
 * Needs you and work details it is `inline`.
 */
export function RequestCard({
  request,
  inline = false,
}: {
  request: AgentRequestView;
  inline?: boolean;
}) {
  const { scope } = useAgentWorkEnv();
  const attempt = useRequestAction(scope);
  const open = isOpenRequest(request);
  const target = useProposalTarget(scope, request, { enabled: open });
  if (!open)
    return (
      <Fold state="closed">
        <RequestResult request={request} />
      </Fold>
    );
  const pending = attempt.isPending ? requestPending(attempt.variables) : undefined;
  const error = attempt.isError
    ? requestFailure(attempt.error, attempt.variables, errorText)
    : undefined;
  const requestId = request.id;
  const deadline = requestDeadline(request);
  const { payload } = request;
  const busy = !!pending;
  const run = (input: RequestAction) => {
    haptic("selection");
    attempt.mutate(input, {
      onSuccess: () => haptic(input.kind === "decline" ? "warning" : "success"),
    });
  };
  let body: ReactNode;
  if (!payload)
    body = (
      <RequestFrame
        inline={inline}
        icon={Hand}
        title={hiddenRequestTitle}
        createdAt={request.createdAt}
      >
        <Text className="text-xs text-muted-foreground">
          {request.agent.name} needs you in {hiddenConversation.toLowerCase()}.
        </Text>
      </RequestFrame>
    );
  else if (payload.type === "proposal")
    body = (
      <RequestFrame
        inline={inline}
        icon={Lightbulb}
        title={`${request.agent.name} proposes`}
        createdAt={request.createdAt}
      >
        {request.proposal && target ? (
          <ProposalPreview target={target} />
        ) : (
          <Text className="text-xs text-muted-foreground">The proposed action is unavailable.</Text>
        )}
        {target && proposalTargetHidden(target) ? (
          <Text className="text-xs text-muted-foreground">
            You can’t open everything this changes, so you can’t approve it.
          </Text>
        ) : null}
        <ActionError message={error} />
        <View className="flex-row flex-wrap gap-2">
          <PendingButton
            size="sm"
            disabled={
              busy ||
              !request.proposal ||
              !target ||
              proposalTargetLoading(target) ||
              proposalTargetHidden(target)
            }
            pending={pending?.kind === "approve"}
            label={target?.type === "delete_records" ? "Delete all" : "Approve"}
            onPress={() =>
              run({ kind: "approve", requestId, action: request.proposal?.action ?? null })
            }
          />
          <PendingButton
            size="sm"
            variant="outline"
            disabled={busy}
            pending={pending?.kind === "decline"}
            label="Decline"
            onPress={() => run({ kind: "decline", requestId })}
          />
        </View>
      </RequestFrame>
    );
  else
    body = (
      <RequestFrame
        inline={inline}
        icon={Hand}
        title={payload.title}
        meta={deadline ? <Deadline deadline={deadline} /> : undefined}
        createdAt={request.createdAt}
      >
        {payload.type === "approval" ? (
          <ApprovalRequest
            payload={payload}
            pendingOptionId={pending?.kind === "option" ? pending.optionId : undefined}
            onRespond={(optionId) =>
              run({ kind: "respond", requestId, response: { type: "approval", optionId } })
            }
          />
        ) : (
          <QuestionsRequest
            key={request.id}
            payload={payload}
            pending={busy}
            onSubmit={(response) => run({ kind: "respond", requestId, response })}
          />
        )}
        <ActionError message={error} />
      </RequestFrame>
    );
  return <Fold state="open">{body}</Fold>;
}
