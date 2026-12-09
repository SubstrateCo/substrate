import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useState } from "react";

import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { Task } from "../types";
import { Tag } from "@/components/feedback/badges/tag";
import { RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";
import { ChevronDown, ListTodo, Plus } from "lucide-react";

export function TaskSubtasks({
  tasks,
  onSelect,
  onAdd,
}: {
  tasks: readonly Task[];
  onSelect: (id: string) => void;
  onAdd?: () => void;
}) {
  const [closedOpen, setClosedOpen] = useState(false);
  const open = tasks.filter((task) => !isClosedTask(task));
  const closed = tasks.filter(isClosedTask);
  const completed = tasks.filter((task) => task.status === "completed").length;
  return (
    <PanelSection
      id="subtasks"
      empty={!tasks.length}
      title="Subtasks"
      aria-label="Subtasks"
      count={tasks.length ? `${completed}/${tasks.length}` : undefined}
      add={
        onAdd && (
          <PanelAddAction
            label="Add subtask"
            icon={<ListTodo aria-hidden="true" />}
            onClick={onAdd}
          />
        )
      }
      actions={
        onAdd && (
          <RecordSectionAction label="Add subtask" onClick={onAdd}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
    >
      {!!open.length && <SubtaskRows tasks={open} onSelect={onSelect} />}
      {!!closed.length && (
        <Collapsible open={closedOpen} onOpenChange={setClosedOpen} asChild>
          <div className="grid gap-2">
            <CollapsibleTrigger asChild>
              <Button variant="disclosure" size="xs" className="-ml-2 justify-self-start">
                {closed.length}{" "}
                {closed.length === completed ? "completed" : "completed or canceled"}
                <ChevronDown aria-hidden="true" className={closedOpen ? "rotate-180" : undefined} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <SubtaskRows tasks={closed} onSelect={onSelect} />
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}
    </PanelSection>
  );
}

function SubtaskRows({
  tasks,
  onSelect,
}: {
  tasks: readonly Task[];
  onSelect: (id: string) => void;
}) {
  return (
    <ul className={recordRows}>
      {tasks.map((task) => (
        <li key={task.entityId}>
          <Item asChild size="xs">
            <button
              type="button"
              className="text-left hover:bg-row-hover"
              onClick={() => onSelect(task.entityId)}
            >
              <span className="sr-only">{taskStatusLabels[task.status]}: </span>
              <ItemMedia>
                <TaskStatusIcon status={task.status} />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <span className="flex min-w-0 items-start gap-2">
                  <span
                    className={
                      isClosedTask(task) || isArchivedTask(task)
                        ? "wrap-anywhere text-muted-foreground"
                        : "wrap-anywhere"
                    }
                  >
                    {task.title}
                  </span>
                  {isArchivedTask(task) && <Tag className="shrink-0">Archived</Tag>}
                </span>
              </ItemContent>
            </button>
          </Item>
        </li>
      ))}
    </ul>
  );
}
