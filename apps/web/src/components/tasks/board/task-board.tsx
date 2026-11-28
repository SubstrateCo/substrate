import { taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import type { ComponentProps } from "react";

import { TaskStatusDrag } from "../drag/task-status-drag";
import type { Task } from "../types";
import { TaskBoardCard } from "./task-board-card";
import { TaskBoardColumn } from "./task-board-column";
import { Board, BoardCard } from "@/components/layout/board";

export function TaskBoard({
  tasks,
  cues,
  selectedId,
  onSelect,
  onCreate,
  onStatusChange,
  statusPending,
}: {
  tasks: Task[];
  cues: (
    task: Task,
  ) => Pick<ComponentProps<typeof TaskBoardCard>, "assignee" | "parentTitle" | "blocked">;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: TaskStatus) => void;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  statusPending: boolean;
}) {
  return (
    <TaskStatusDrag
      tasks={tasks}
      statusPending={statusPending}
      onStatusChange={onStatusChange}
      renderOverlay={(task) => (
        <BoardCard overlay>
          <span className="truncate font-medium">{task.title}</span>
        </BoardCard>
      )}
    >
      <Board aria-label="Task board" aria-busy={statusPending} className="p-6">
        {taskStatusValues.map((status) => {
          const rows = tasks.filter((task) => task.status === status);
          return (
            <TaskBoardColumn
              key={status}
              status={status}
              count={rows.length}
              onCreate={onCreate}
              disabled={!onStatusChange || statusPending}
            >
              {rows.map((task) => (
                <TaskBoardCard
                  key={task.entityId}
                  task={task}
                  {...cues(task)}
                  selected={selectedId === task.entityId}
                  statusPending={statusPending}
                  onSelect={() => onSelect(task.entityId)}
                  onStatusChange={
                    onStatusChange ? (next) => onStatusChange(task.entityId, next) : undefined
                  }
                />
              ))}
            </TaskBoardColumn>
          );
        })}
      </Board>
    </TaskStatusDrag>
  );
}
