import type { AgentWorkItemView } from "@substrate/contracts/agent-work";
import {
  itemStatus,
  queuedMood,
  type ItemContext,
  type WorkTone,
} from "@substrate/contracts/agent-work/presentation/status";

import { useState } from "react";
import { View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { PendingReply } from "./pending-reply";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useDiscardItem, useResendItem, useSendNow } from "@/features/agent-work/mutations";
import { useAgentAvatar } from "@/features/agents/queries";
import { errorText } from "@/features/records/format";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Clock } from "lucide-react-native";

/** A queued message's place in line, with Send now, or Resend and Discard when uncertain. */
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
    <View className="mt-1 flex-row flex-wrap items-center gap-x-2">
      <Icon as={Clock} className="size-3.5 text-muted-foreground" />
      <Text
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
        className={cn(
          "text-xs text-muted-foreground",
          tone === "attention" && "font-medium text-warning-text",
        )}
      >
        {label}
      </Text>
      {onSendNow ? (
        <Button
          size="sm"
          variant="link"
          className="min-h-8 px-1"
          disabled={sending}
          onPress={() => setConfirming(true)}
        >
          <Text className="text-xs">Send now</Text>
        </Button>
      ) : null}
      {uncertain ? (
        <>
          <Button
            size="sm"
            variant="link"
            className="min-h-8 px-1"
            disabled={resolving}
            onPress={uncertain.onResend}
          >
            <Text className="text-xs">Resend</Text>
          </Button>
          <Button
            size="sm"
            variant="link"
            className="min-h-8 px-1"
            disabled={resolving}
            onPress={uncertain.onDiscard}
          >
            <Text className="text-xs">Discard</Text>
          </Button>
        </>
      ) : null}
      {confirming && onSendNow ? (
        <ConfirmSheet
          title="Send now?"
          description="Stops the current work and starts again with this message."
          confirmLabel="Send now"
          pending={sending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            onSendNow();
            setConfirming(false);
          }}
        />
      ) : null}
    </View>
  );
}

/** An owner message that waits for its agent: a pending reply, or a receipt under the message. */
export function InboxReceipt({
  item,
  agentId,
  context,
  asReply = false,
}: {
  item: AgentWorkItemView;
  agentId: string;
  context: ItemContext;
  asReply?: boolean;
}) {
  const { scope } = useAgentWorkEnv();
  const sendNow = useSendNow(scope);
  const resend = useResendItem(scope);
  const discard = useDiscardItem(scope);
  const avatar = useAgentAvatar(scope, agentId);
  const status = itemStatus(item, context);
  if (asReply)
    return (
      <PendingReply
        name={context.agentName}
        avatar={avatar}
        mood={queuedMood}
        tone={status.tone}
        status={<Text className="text-xs text-muted-foreground">{status.label}</Text>}
        line="Hasn't started yet"
      />
    );
  // Captured when the person acts, so a toast does not outlive a workspace switch.
  const toast = (fallback: string) => {
    const feedback = captureToast();
    return (error: Error) => feedback.error(errorText(error, fallback));
  };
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
                resend.mutate(item.id, { onError: toast("We couldn't resend the message.") }),
              onDiscard: () =>
                discard.mutate(item.id, { onError: toast("We couldn't discard the message.") }),
            }
          : undefined
      }
      onSendNow={
        status.sendNow
          ? () =>
              sendNow.mutate(item.id, { onError: toast("We couldn't send this now. Try again.") })
          : undefined
      }
    />
  );
}
