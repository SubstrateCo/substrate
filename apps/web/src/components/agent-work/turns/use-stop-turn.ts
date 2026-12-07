import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { liveTurnStatuses } from "@substrate/contracts/agent-work";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useStop } from "@/queries/agent-work/mutations";
import { toast } from "sonner";

export function useStopTurn(userId: string, organizationId: string, turn?: AgentWorkTurnView) {
  const stop = useStop(userId, organizationId);
  const live = !!turn && liveTurnStatuses.includes(turn.status);
  return {
    onStop:
      live && turn.status !== "stopping"
        ? () =>
            stop.mutate(turn.id, {
              onError: (error) =>
                toast.error(actionErrorMessage(error, "We couldn’t stop this work.")),
            })
        : undefined,
    stopping: stop.isPending || turn?.status === "stopping",
  };
}
