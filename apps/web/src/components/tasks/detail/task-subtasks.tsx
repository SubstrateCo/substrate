import { taskStatusLabels } from "@substrate/contracts/tasks";

import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { Task } from "../types";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { RecordSection, RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";
import { Plus } from "lucide-react";

export function TaskSubtasks({
  subtasks,
  onSelect,
  onCreate,
}: {
  subtasks: Task[];
  onSelect: (id: string) => void;
  onCreate?: () => void;
}) {
  const done = subtasks.filter((task) => task.status === "completed").length;
  return (
    <RecordSection
      aria-label="Subtasks"
      title="Subtasks"
      count={subtasks.length ? `${done}/${subtasks.length}` : undefined}
      actions={
        onCreate && (
          <RecordSectionAction label="Add subtask" onClick={onCreate}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
    >
      {!subtasks.length && <ContentNotice variant="inline" title="No subtasks" />}
      {!!subtasks.length && (
        <ul className={recordRows}>
          {subtasks.map((task) => (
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
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`truncate ${isClosedTask(task) || isArchivedTask(task) ? "text-muted-foreground" : ""}`}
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
      )}
    </RecordSection>
  );
}
