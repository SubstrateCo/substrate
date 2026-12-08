import { createContext, useContext, useState, type PointerEvent, type ReactNode } from "react";

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type CollisionDetection,
  type Over,
} from "@dnd-kit/core";
import { cn } from "cn";

const instructions =
  "Drag a conversation onto a section to move it there, or between two conversations to put it there. With the keyboard, use the conversation’s menu.";

/** A drop target: one of the person's sections, or a built-in section (`null`). */
export type SectionTarget = { sectionId: string | null; label: string };

/** Which side of a row a dragged conversation lands on. */
export type RowEdge = { conversationId: string; edge: "before" | "after" };

/** Where a drop lands: a section, or beside one of its rows. */
export type DropTarget = SectionTarget & { row?: RowEdge };

/** What a row's drop target stores: its section, and the row. */
export type RowData = SectionTarget & { rowId: string };

// Rows drag from anywhere except their own menu button. Only pointer listeners are spread, so a
// row stays a link for the keyboard; keyboard users move it through the row's menu.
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
  // SAFETY: SectionDropZone and useConversationDrag are the only droppables here, and both store a
  // SectionTarget; a row adds its ID.
  return over?.data.current as (SectionTarget & Partial<RowData>) | undefined;
}

// A row under the pointer wins over the section that holds it.
const rowsFirst: CollisionDetection = (args) => {
  const rows = pointerWithin({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (container) => !!targetOf(container)?.rowId,
    ),
  });
  return rows.length ? rows : pointerWithin(args);
};

function edgeOf(active: Active, over: Over | null): RowEdge | null {
  const rowId = targetOf(over)?.rowId;
  const dragged = active.rect.current.translated;
  const overOtherRow = !!rowId && rowId !== active.data.current?.conversationId;
  if (!over || !dragged || !overOtherRow) return null;
  const middle = (rect: { top: number; height: number }) => rect.top + rect.height / 2;
  return { conversationId: rowId, edge: middle(dragged) < middle(over.rect) ? "before" : "after" };
}

const DropEdgeContext = createContext<RowEdge | null>(null);

export function SidebarDrag({
  renderOverlay,
  onDrop,
  children,
}: {
  renderOverlay: (conversationId: string) => ReactNode;
  onDrop: (conversationId: string, target: DropTarget) => void;
  children: ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [edge, setEdge] = useState<RowEdge | null>(null);
  const sensors = useSensors(
    useSensor(RowPointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const end = () => {
    setActiveId(null);
    setEdge(null);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={rowsFirst}
      onDragStart={({ active }) => setActiveId(String(active.data.current?.conversationId))}
      onDragMove={({ active, over }) => {
        const next = edgeOf(active, over);
        setEdge((current) =>
          current?.conversationId === next?.conversationId && current?.edge === next?.edge
            ? current
            : next,
        );
      }}
      onDragCancel={end}
      onDragEnd={({ active, over }) => {
        end();
        const target = targetOf(over);
        if (!target) return;
        const conversationId = String(active.data.current?.conversationId);
        const { sectionId, label, rowId } = target;
        if (!rowId) return onDrop(conversationId, { sectionId, label });
        const row = edgeOf(active, over);
        if (row) onDrop(conversationId, { sectionId, label, row });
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
      <DropEdgeContext.Provider value={edge}>{children}</DropEdgeContext.Provider>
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
        // Inset, so the scrolling sidebar does not clip the ring of its first section.
        isOver && active && "bg-accent/60 ring-1 ring-inset ring-ring/40",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The line where a dragged conversation lands, on the side of the row it would take. */
export function RowDropEdge({ conversationId }: { conversationId: string }) {
  const edge = useContext(DropEdgeContext);
  if (edge?.conversationId !== conversationId) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary",
        edge.edge === "before" ? "-top-px" : "-bottom-px",
      )}
    />
  );
}
