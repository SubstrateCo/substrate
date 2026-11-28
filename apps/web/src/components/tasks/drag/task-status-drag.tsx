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

const instructions =
  "Drag a task to another status. To change status with the keyboard, use the task’s status menu.";

// Cards and rows drag from anywhere, except from controls that open their own menu.
// Draggables spread only these pointer listeners, not dnd-kit's attributes: a card or row
// holds its own buttons, so it must not become a focusable button itself. Keyboard users
// change status through the status menu.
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

// Keeps the preview's leading edge at the pointer, even when the dragged row moves because
// the list shows empty status groups once a drag starts.
const followPointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  if (!(activatorEvent instanceof MouseEvent) || !draggingNodeRect) return transform;
  return {
    ...transform,
    x: transform.x + activatorEvent.clientX - draggingNodeRect.left - 12,
    y: transform.y + activatorEvent.clientY - draggingNodeRect.top - draggingNodeRect.height / 2,
  };
};

export function TaskStatusDrag({
  tasks,
  statusPending,
  onStatusChange,
  renderOverlay,
  pinOverlay = false,
  children,
}: {
  tasks: Task[];
  statusPending: boolean;
  onStatusChange?: (id: string, status: TaskStatus) => void;
  renderOverlay: (task: Task) => ReactNode;
  pinOverlay?: boolean;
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
      // The status under the pointer is the target, as the preview may not line up with it.
      collisionDetection={pointerWithin}
      // The list adds empty status groups once a drag starts, which moves the other groups.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={({ active: dragged }) => setActiveId(String(dragged.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ active: dragged, over }) => {
        setActiveId(null);
        const task = tasks.find((candidate) => candidate.entityId === dragged.id);
        const status = taskStatusValues.find((candidate) => candidate === over?.id);
        if (statusPending) return;
        if (task && status && task.status !== status) onStatusChange?.(task.entityId, status);
      }}
      accessibility={{
        screenReaderInstructions: { draggable: instructions },
        announcements: {
          onDragStart: () => `Picked up ${active?.title ?? "task"}.`,
          onDragOver: ({ over }) => {
            const status = taskStatusValues.find((candidate) => candidate === over?.id);
            return status ? `Over ${taskStatusLabels[status]}.` : "Outside a status.";
          },
          onDragEnd: ({ over }) => (over ? "Task dropped." : "Move canceled."),
          onDragCancel: () => "Move canceled.",
        },
      }}
    >
      {children}
      <DragOverlay dropAnimation={null} modifiers={pinOverlay ? [followPointer] : undefined}>
        {active && renderOverlay(active)}
      </DragOverlay>
    </DndContext>
  );
}
