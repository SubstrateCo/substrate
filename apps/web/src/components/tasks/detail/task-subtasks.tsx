import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useState } from "react";

import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { Task } from "../types";
import { Tag } from "@/components/feedback/badges/tag";
import { recordRows } from "@/components/layout/record-section";
import { PanelSection } from "@/components/records/panel/panel-section";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";
import { ChevronDown, ListTodo } from "lucide-react";

export function TaskSubtasks({
  showStatus,
  tasks,
  onSelect,
  onAdd,
}: {
  showStatus: boolean;
  tasks: readonly Task[];
  onSelect: (id: string) => void;
  onAdd?: () => void;
}) {
  const [closedOpen, setClosedOpen] = useState(false);
  const open = showStatus ? tasks.filter((task) => !isClosedTask(task)) : tasks;
  const closed = showStatus ? tasks.filter(isClosedTask) : [];
  const completed = tasks.filter((task) => task.status === "completed").length;
  return (
    <PanelSection
      id="subtasks"
      empty={!tasks.length}
      title="Subtasks"
      aria-label="Subtasks"
      count={showStatus && tasks.length ? `${completed}/${tasks.length}` : undefined}
      create={onAdd && { label: "Add subtask", icon: ListTodo, onClick: onAdd }}
    >
      {!!open.length && <SubtaskRows showStatus={showStatus} tasks={open} onSelect={onSelect} />}
      {!!closed.length && (
        <Collapsible open={closedOpen} onOpenChange={setClosedOpen} asChild>
          <div className="grid gap-2">
            <div className="-ml-2 grid w-fit justify-self-start">
              <CollapsibleTrigger asChild>
                <Button variant="disclosure" size="xs">
                  {closed.length}{" "}
                  {closed.length === completed ? "completed" : "completed or canceled"}
                  <ChevronDown
                    aria-hidden="true"
                    className={closedOpen ? "rotate-180" : undefined}
                  />
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <SubtaskRows showStatus tasks={closed} onSelect={onSelect} />
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}
    </PanelSection>
  );
}

function SubtaskRows({
  showStatus,
  tasks,
  onSelect,
}: {
  showStatus: boolean;
  tasks: readonly Task[];
  onSelect: (id: string) => void;
}) {
  return (
    <ul className={recordRows}>
      {tasks.map((task) => (
        <li key={task.entityId}>
          <Button type="button" variant="row" size="row" onClick={() => onSelect(task.entityId)}>
            {showStatus && <span className="sr-only">{taskStatusLabels[task.status]}: </span>}
            {showStatus && <TaskStatusIcon status={task.status} />}
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-start gap-2">
                <span
                  className={
                    (showStatus && isClosedTask(task)) || isArchivedTask(task)
                      ? "wrap-anywhere text-muted-foreground"
                      : "wrap-anywhere"
                  }
                >
                  {task.title}
                </span>
                {isArchivedTask(task) && <Tag className="shrink-0">Archived</Tag>}
              </span>
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
