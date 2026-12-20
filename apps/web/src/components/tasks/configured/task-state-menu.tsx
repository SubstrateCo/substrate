import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { Task } from "../types";
import { taskLifecycle, taskState, taskStateWrite } from "./task-runtime";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function TaskStateMenu({
  task,
  onChange,
  disabled = false,
}: {
  task: Task;
  onChange?: (id: string, stateId: string) => void;
  disabled?: boolean;
}) {
  const state = taskState(task);
  const states = taskLifecycle(task)?.states ?? [];
  if (!onChange)
    return (
      <span className="flex size-6 shrink-0 items-center justify-center" title={state?.name}>
        <TaskStatusIcon status={task.status} />
      </span>
    );
  return (
    <DropdownMenu>
      <ActionTooltip label={state?.name ?? "Change status"}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label={`Change status of ${task.title}: ${state?.name ?? "Not set"}`}
          >
            <TaskStatusIcon status={task.status} />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={state?.id}
          onValueChange={(id) => {
            if (!disabled && taskStateWrite(task, id)) onChange(task.entityId, id);
          }}
        >
          {states
            .filter((candidate) => !candidate.retired || candidate.id === state?.id)
            .map((candidate) => (
              <DropdownMenuRadioItem
                key={candidate.id}
                value={candidate.id}
                disabled={candidate.id !== state?.id && !taskStateWrite(task, candidate.id)}
              >
                {candidate.name}
              </DropdownMenuRadioItem>
            ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
