import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { useAgentWorkEnv } from "../env";
import { haptic } from "@/components/ui/haptics";
import { useRoutineActions } from "@/features/agent-work/mutations";
import { errorText } from "@/features/records/format";
import { captureToast } from "@/lib/toast";

/** Approve and pause or resume a routine, with the web's toasts. */
export function useRoutineControls() {
  const { scope } = useAgentWorkEnv();
  const actions = useRoutineActions(scope);
  const toggles = useRoutineActions(scope);
  return {
    actions,
    approvingId: actions.approve.isPending ? actions.approve.variables.routineId : undefined,
    togglingId: toggles.update.isPending ? toggles.update.variables.routineId : undefined,
    approve: (routine: AgentRoutineView) => {
      const feedback = captureToast();
      actions.approve.mutate(
        { routineId: routine.id, revision: routine.revision },
        {
          onSuccess: () => {
            haptic("success");
            feedback.success(`${routine.name} approved.`);
          },
          onError: (error) =>
            feedback.error(
              errorText(
                error,
                "We couldn't approve this routine. It may have changed; check it and try again.",
              ),
            ),
        },
      );
    },
    setEnabled: (routine: AgentRoutineView, enabled: boolean) => {
      const feedback = captureToast();
      toggles.update.mutate(
        { routineId: routine.id, changes: { enabled } },
        {
          onSuccess: () => feedback.success(`${routine.name} ${enabled ? "turned on" : "paused"}.`),
          onError: (error) =>
            feedback.error(errorText(error, "We couldn't change this routine. Try again.")),
        },
      );
    },
  };
}
