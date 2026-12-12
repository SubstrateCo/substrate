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
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { MessageCard, MessageCardBody } from "@/components/messaging/messages/message-card";
import { Button } from "@/components/ui/button";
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
import { Check, CircleAlert, Clock, FileText, Square, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";

type TurnProps = {
  turn: AgentWorkTurnView;
  openRequest?: AgentRequestView;
  onTranscript: (turnId: string) => void;
  onVisibilityChange?: TurnVisibilityChange;
};

function ToneIcon({ tone }: { tone: WorkTone }) {
  if (tone === "done")
    return <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
  if (tone === "failed")
    return <X aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />;
  if (tone === "attention")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
  return null;
}

export function TurnStatus({ turn, openRequest, onTranscript, onVisibilityChange }: TurnProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useVisibilityReport(ref, turn.id, onVisibilityChange);
  const scope = useWorkspaceScope();
  const now = useNow(liveTurnStatuses.includes(turn.status));
  const tone = turnTone(turn, openRequest);
  const label = turnLabel(turn, now, openRequest);
  const prefix = "Worked for ";
  return (
    <span ref={ref} data-turn-status={turn.id} className="flex min-w-0 flex-1">
      <span className="flex max-w-full min-w-0 flex-1 items-center gap-1 max-md:pointer-coarse:justify-end max-md:pointer-coarse:gap-0">
        <span className="flex min-w-0 items-center gap-1.5 px-1 text-xs text-muted-foreground max-md:pointer-coarse:gap-1 max-md:pointer-coarse:px-0">
          <ToneIcon tone={tone} />
          <span className={cn("truncate tabular-nums", toneText[tone])}>
            {label.startsWith(prefix) ? (
              <>
                <span className="max-md:pointer-coarse:sr-only">{prefix}</span>
                {label.slice(prefix.length)}
              </>
            ) : (
              label
            )}
          </span>
        </span>
        <TurnActions {...scope} turn={turn} onTranscript={onTranscript} size="icon-xs" />
      </span>
    </span>
  );
}

export function TurnActions({
  userId,
  organizationId,
  turn,
  onTranscript,
  size,
}: Pick<TurnProps, "turn" | "onTranscript"> & {
  userId: string;
  organizationId: string;
  size: "icon-xs" | "icon-sm";
}) {
  const { onStop, stopping } = useStopTurn(userId, organizationId, turn);
  return (
    <>
      <IconAction
        label="Open transcript"
        size={size}
        // oxlint-disable-next-line shadcn/no-restyle -- Match the adjacent Stop action's touch target without enlarging desktop bylines.
        className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        onClick={() => onTranscript(turn.id)}
      >
        <FileText aria-hidden="true" />
      </IconAction>
      {(onStop || stopping) && (
        <ActionTooltip label="Stop run">
          <PendingButton
            type="button"
            size={size}
            variant="destructive-ghost"
            // oxlint-disable-next-line shadcn/no-restyle -- Preserve the red Stop action and provide a full touch target without enlarging desktop bylines.
            className="data-[size^=icon]:text-destructive [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            aria-label="Stop run"
            pending={stopping}
            onClick={onStop}
          >
            <Square aria-hidden="true" />
          </PendingButton>
        </ActionTooltip>
      )}
    </>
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
    <div className="min-w-0 px-4 sm:pl-16">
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
          // oxlint-disable-next-line shadcn/no-restyle -- Keep queue controls tappable in message bylines.
          className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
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
            // oxlint-disable-next-line shadcn/no-restyle -- Keep recovery controls tappable in message bylines.
            className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            variant="link"
            disabled={resolving}
            onClick={uncertain.onResend}
          >
            Resend
          </Button>
          <Button
            type="button"
            size="xs"
            // oxlint-disable-next-line shadcn/no-restyle -- Match the adjacent Resend action's touch target.
            className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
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
