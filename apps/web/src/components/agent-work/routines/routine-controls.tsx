import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import { Check, MessageSquare, Pencil, Trash2 } from "lucide-react";

export type RoutineRowActions = {
  onEdit: (routine: AgentRoutineView) => void;
  onAskAgent: (routine: AgentRoutineView) => void;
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
  canApprove = false,
) {
  const status = approvalStatus(routine, now);
  const inline = placement === "detail";
  return {
    status,
    editDelete: (
      <DropdownMenu>
        <MoreActionsTrigger label={`Actions for ${routine.name}`} />
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => actions.onEdit(routine)}>
            <Pencil aria-hidden /> Edit routine
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.onAskAgent(routine)}>
            <MessageSquare aria-hidden /> Ask agent to edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => actions.onDelete(routine)}>
            <Trash2 aria-hidden /> Delete routine
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
    approve: inline && status === "pending" && (
      <PendingButton
        type="button"
        size="sm"
        aria-label={`Approve ${routine.name}`}
        disabled={!canApprove || !!actions.approvingId}
        pending={actions.approvingId === routine.id}
        onClick={() => actions.onApprove(routine)}
      >
        <Check aria-hidden="true" />
        Approve routine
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
