import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";
import {
  attentionFailures,
  stoppedActions,
  uncertainActions,
} from "@substrate/contracts/agent-work/presentation/actions";
import { attentionReasonText } from "@substrate/contracts/agent-work/presentation/status";

import { View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { PendingButton } from "../pending-button";
import { ActionError, TechnicalDetails } from "../work-ui";
import { Text } from "@/components/ui/text";
import { useAttentionAction } from "@/features/agent-work/mutations";
import { errorText } from "@/features/records/format";

/** Why work stopped, and Retry, Start fresh and Dismiss; or Resend and Discard for input. */
export function NeedsAttention({
  turn,
  agentName,
  uncertainItemIds = [],
}: {
  turn: Pick<AgentWorkTurnView, "id" | "attentionReason"> & { error?: string | null };
  agentName: string;
  uncertainItemIds?: readonly string[];
}) {
  const { scope } = useAgentWorkEnv();
  const attempt = useAttentionAction(scope);
  const pending = attempt.isPending ? attempt.variables.kind : undefined;
  const failure = attempt.isError
    ? errorText(attempt.error, attentionFailures[attempt.variables.kind])
    : undefined;
  const uncertain = turn.attentionReason === "uncertain_input" && uncertainItemIds.length > 0;
  const error = turn.error ?? null;
  return (
    <View className="gap-2.5">
      <Text className="text-sm">{attentionReasonText(turn.attentionReason, agentName)}</Text>
      {error?.trim() ? <TechnicalDetails>{error}</TechnicalDetails> : null}
      <ActionError message={failure} />
      <View className="flex-row flex-wrap gap-2">
        {(uncertain ? uncertainActions : stoppedActions).map(({ action, label, variant }) => (
          <PendingButton
            key={action}
            size="sm"
            variant={variant}
            disabled={!!pending}
            pending={pending === action}
            label={label}
            onPress={() =>
              attempt.mutate({ kind: action, ids: uncertain ? uncertainItemIds : [turn.id] })
            }
          />
        ))}
      </View>
    </View>
  );
}
