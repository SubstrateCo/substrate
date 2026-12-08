import type {
  AgentRequestView,
  AgentWorkItemView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useRef, useState } from "react";

import { NeedsAttention } from "../attention/needs-attention";
import type { TurnVisibilityChange } from "../conversation/turn-visibility";
import { useStopTurn } from "./use-stop-turn";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { MessageCard, MessageCardBody } from "@/components/messaging/messages/message-card";
import { Button } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { useVisibilityReport } from "@/hooks/use-visibility-report";
import {
  itemStatus,
  stoppedNeedsYouLabel,
  turnLabel,
  turnTone,
  type ItemContext,
  type WorkTone,
} from "@/lib/agent-work/status";
import { useDiscardItem, useResendItem, useSendNow } from "@/queries/agent-work/mutations";
import { cn } from "cn";
import { Check, ChevronRight, CircleAlert, Clock, Square, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";

type TurnProps = {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
  onTranscript: (turnId: string) => void;
  onVisibilityChange?: TurnVisibilityChange;
};

export function TurnStatus(props: TurnProps) {
  return <LiveTurnStatus {...props} />;
}

function ToneIcon({ tone }: { tone: WorkTone }) {
  if (tone === "done")
    return <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
  if (tone === "failed")
    return <X aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />;
  if (tone === "attention")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
  return null;
}

function LiveTurnStatus({ turn, openRequest, onTranscript, onVisibilityChange }: TurnProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useVisibilityReport(ref, turn.id, onVisibilityChange);
  const { userId, organizationId } = useWorkspaceScope();
  const now = useNow(liveTurnStatuses.includes(turn.status));
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  const tone = turnTone(turn, openRequest);
  const label = turnLabel(turn, now, openRequest);
  return (
    <span ref={ref} data-turn-status={turn.id} className="flex min-w-0 flex-1">
      <span className="flex max-w-full min-w-0 flex-1 items-center gap-1">
        <ActionTooltip label="Open transcript">
          <Pressable
            onClick={() => onTranscript(turn.id)}
            className="group/status flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ToneIcon tone={tone} />
            <span className={cn("truncate tabular-nums", toneText[tone])}>{label}</span>
            <ChevronRight
              aria-hidden="true"
              className="size-3 shrink-0 opacity-0 transition-opacity group-hover/status:opacity-100 group-focus-visible/status:opacity-100"
            />
            <span className="sr-only">Open transcript</span>
          </Pressable>
        </ActionTooltip>
        {(onStop || stopping) && (
          <ActionTooltip label="Stop run">
            <PendingButton
              type="button"
              size="icon-xs"
              variant="destructive-ghost"
              // oxlint-disable-next-line shadcn/no-restyle -- Stop an active run stays red at rest; it is not a muted delete-row action. It sits at the end of the byline.
              className="ml-auto data-[size^=icon]:text-destructive"
              aria-label="Stop run"
              pending={stopping}
              onClick={onStop}
            >
              <Square aria-hidden="true" />
            </PendingButton>
          </ActionTooltip>
        )}
      </span>
    </span>
  );
}

/** Only work that needs an owner decision stays in the message log. */
export function TurnWork({
  turn,
  agentName,
  uncertainItemIds,
}: {
  turn: AgentWorkTurnView;
  agentName: string;
  uncertainItemIds?: readonly string[];
}) {
  if (turn.status !== "needs_attention") return null;
  return (
    <div className="pr-4 pl-16">
      <MessageCard icon={TriangleAlert} tone="attention" title={stoppedNeedsYouLabel}>
        <MessageCardBody>
          <NeedsAttention turn={turn} agentName={agentName} uncertainItemIds={uncertainItemIds} />
        </MessageCardBody>
      </MessageCard>
    </div>
  );
}

export function InboxReceiptView({
  label,
  tone,
  onSendNow,
  sending,
  uncertain,
  resolving = false,
}: {
  label: string;
  tone: WorkTone;
  onSendNow?: () => void;
  sending: boolean;
  uncertain?: { onResend: () => void; onDiscard: () => void };
  resolving?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <Clock aria-hidden="true" className="size-3.5 shrink-0" />
      <span
        role="status"
        className={cn("tabular-nums", tone === "attention" && "font-medium text-warning-text")}
      >
        {label}
      </span>
      {onSendNow && (
        <Button
          type="button"
          size="xs"
          variant="link"
          disabled={sending}
          onClick={() => setConfirming(true)}
        >
          Send now
        </Button>
      )}
      {uncertain && (
        <>
          <Button
            type="button"
            size="xs"
            variant="link"
            disabled={resolving}
            onClick={uncertain.onResend}
          >
            Resend
          </Button>
          <Button
            type="button"
            size="xs"
            variant="link"
            disabled={resolving}
            onClick={uncertain.onDiscard}
          >
            Discard
          </Button>
        </>
      )}
      {confirming && onSendNow && (
        <ConfirmDialog
          title="Send now?"
          description="Stops the current work and starts again with this message."
          confirmLabel="Send now"
          pending={sending}
          onConfirm={() => {
            onSendNow();
            setConfirming(false);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

export function InboxReceipt({ item, context }: { item: AgentWorkItemView; context: ItemContext }) {
  const { userId, organizationId } = useWorkspaceScope();
  const sendNow = useSendNow(userId, organizationId);
  const resend = useResendItem(userId, organizationId);
  const discard = useDiscardItem(userId, organizationId);
  const status = itemStatus(item, context);
  return (
    <InboxReceiptView
      label={status.label}
      tone={status.tone}
      sending={sendNow.isPending}
      resolving={resend.isPending || discard.isPending}
      uncertain={
        status.uncertain
          ? {
              onResend: () =>
                resend.mutate(item.id, {
                  onError: (error) =>
                    toast.error(actionErrorMessage(error, "We couldn’t resend the message.")),
                }),
              onDiscard: () =>
                discard.mutate(item.id, {
                  onError: (error) =>
                    toast.error(actionErrorMessage(error, "We couldn’t discard the message.")),
                }),
            }
          : undefined
      }
      onSendNow={
        status.sendNow
          ? () =>
              sendNow.mutate(item.id, {
                onError: (error) =>
                  toast.error(actionErrorMessage(error, "We couldn’t send this now. Try again.")),
              })
          : undefined
      }
    />
  );
}
