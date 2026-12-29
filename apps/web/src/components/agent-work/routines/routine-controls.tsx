import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { EditDeleteActions } from "../work-ui";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Switch } from "@/components/ui/switch";
import { needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import { Check } from "lucide-react";

export type RoutineRowActions = {
  onEdit: (routine: AgentRoutineView) => void;
  onDelete: (routine: AgentRoutineView) => void;
  onApprove: (routine: AgentRoutineView) => void;
  onEnabledChange: (routine: AgentRoutineView, enabled: boolean) => void;
  approvingId?: string;
  togglingId?: string;
};

function approvalStatus(routine: AgentRoutineView, now: number) {
  if (routineEnded(routine, now)) return "ended";
  return needsApproval(routine) ? "pending" : "approved";
}

export function routineControls(
  routine: AgentRoutineView,
  now: number,
  actions: RoutineRowActions,
  placement: "row" | "detail",
) {
  const status = approvalStatus(routine, now);
  const inline = placement === "detail";
  return {
    status,
    editDelete: (
      <EditDeleteActions
        inline={inline}
        name={routine.name}
        onEdit={() => actions.onEdit(routine)}
        onDelete={() => actions.onDelete(routine)}
      />
    ),
    approve: status === "pending" && (
      <PendingButton
        type="button"
        size="sm"
        variant={inline ? undefined : "outline"}
        aria-label={`Approve ${routine.name}`}
        disabled={!!actions.approvingId}
        pending={actions.approvingId === routine.id}
        onClick={() => actions.onApprove(routine)}
      >
        {inline && <Check aria-hidden="true" />}
        {inline ? "Approve routine" : "Approve"}
      </PendingButton>
    ),
    toggle: status === "approved" && (
      <Switch
        key="enabled"
        aria-label={`Run ${routine.name} on schedule`}
        checked={routine.enabled}
        disabled={actions.togglingId === routine.id}
        onCheckedChange={(enabled) => actions.onEnabledChange(routine, enabled)}
      />
    ),
  } as const;
}
