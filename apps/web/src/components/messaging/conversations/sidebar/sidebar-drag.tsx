import { useState, type PointerEvent, type ReactNode } from "react";

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { cn } from "cn";

const instructions =
  "Drag a conversation onto a section to move it there. With the keyboard, use the conversation’s Move to menu.";

/** A drop target: one of the person's sections, or a built-in section (`null`). */
export type SectionTarget = { sectionId: string | null; label: string };

// Rows drag from anywhere except their own menu button. Only pointer listeners are spread, so a
// row stays a link for the keyboard; keyboard users move it through the Move to menu.
class RowPointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: PointerEvent) =>
        nativeEvent.isPrimary &&
        nativeEvent.button === 0 &&
        nativeEvent.pointerType === "mouse" &&
        !(nativeEvent.target instanceof Element && nativeEvent.target.closest("[aria-haspopup]")),
    },
  ];
}

function targetOf(over: { data: { current?: unknown } } | null) {
  // SAFETY: SectionDropZone is the only droppable here, and it stores a SectionTarget.
  return over?.data.current as SectionTarget | undefined;
}

export function SidebarDrag({
  renderOverlay,
  onDrop,
  children,
}: {
  renderOverlay: (conversationId: string) => ReactNode;
  onDrop: (conversationId: string, target: SectionTarget) => void;
  children: ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(RowPointerSensor, { activationConstraint: { distance: 6 } }),
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ active, over }) => {
        setActiveId(null);
        const target = targetOf(over);
        if (target) onDrop(String(active.id), target);
      }}
      accessibility={{
        screenReaderInstructions: { draggable: instructions },
        announcements: {
          onDragStart: () => "Picked up conversation.",
          onDragOver: ({ over }) => {
            const target = targetOf(over);
            return target ? `Over ${target.label}.` : "Outside a section.";
          },
          onDragEnd: ({ over }) => (over ? "Conversation moved." : "Move canceled."),
          onDragCancel: () => "Move canceled.",
        },
      }}
    >
      {children}
      <DragOverlay dropAnimation={null}>{activeId && renderOverlay(activeId)}</DragOverlay>
    </DndContext>
  );
}

/** A section that accepts a dragged conversation and highlights while one is over it. */
export function SectionDropZone({
  id,
  target,
  className,
  children,
}: {
  id: string;
  target: SectionTarget;
  className?: string;
  children: ReactNode;
}) {
  const { setNodeRef, isOver, active } = useDroppable({ id, data: target });
  return (
    <div
      ref={setNodeRef}
      data-drop-target={isOver && active ? "" : undefined}
      className={cn(
        "rounded-md transition-colors duration-100",
        isOver && active && "bg-accent/60 ring-1 ring-ring/40",
        className,
      )}
    >
      {children}
    </div>
  );
}
