import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { useState, type PointerEvent, type ReactNode } from "react";

import type { Task } from "../types";
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Modifier,
} from "@dnd-kit/core";

class TaskPointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: PointerEvent) =>
        nativeEvent.isPrimary &&
        nativeEvent.button === 0 &&
        !(nativeEvent.target instanceof Element && nativeEvent.target.closest("[aria-haspopup]")),
    },
  ];
}

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const resolveStatus = (over: { data: { current?: { status?: unknown } }; id: unknown } | null) =>
  taskStatusValues.find((candidate) => candidate === (over?.data.current?.status ?? over?.id));

export function TaskStatusDrag({
  tasks,
  statusPending,
  onStatusChange,
  renderOverlay,
  vertical = false,
  children,
}: {
  tasks: Task[];
  statusPending: boolean;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  renderOverlay: (task: Task) => ReactNode;
  vertical?: boolean;
  children: ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(TaskPointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const active = tasks.find((task) => task.entityId === activeId);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={({ active: dragged }) =>
        setActiveId(String(dragged.data.current?.taskId ?? dragged.id))
      }
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ active: dragged, over }) => {
        setActiveId(null);
        const taskId = dragged.data.current?.taskId ?? dragged.id;
        const task = tasks.find((candidate) => candidate.entityId === taskId);
        const status = resolveStatus(over);
        if (statusPending) return;
        if (task && status && task.status !== status) onStatusChange?.(task.entityId, status);
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            "Drag a task to another status. To change status with the keyboard, use the task’s status menu.",
        },
        announcements: {
          onDragStart: () => `Picked up ${active?.title ?? "task"}.`,
          onDragOver: ({ over }) => {
            const status = resolveStatus(over);
            return status ? `Over ${taskStatusLabels[status]}.` : "Outside a status.";
          },
          onDragEnd: ({ over }) => (over ? "Task dropped." : "Move canceled."),
          onDragCancel: () => "Move canceled.",
        },
      }}
    >
      {children}
      <DragOverlay dropAnimation={null} modifiers={vertical ? [verticalOnly] : undefined}>
        {active && renderOverlay(active)}
      </DragOverlay>
    </DndContext>
  );
}
