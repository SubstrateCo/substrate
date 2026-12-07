import { useCallback, useEffect, useRef } from "react";

import type { RowData } from "./sidebar-drag";
import { useDraggable, useDroppable } from "@dnd-kit/core";

/**
 * A sidebar row that drags onto a section or beside another row, and that a dragged row can land
 * beside. `sectionId` and `label` name the section that shows the row.
 */
export function useConversationDrag(
  conversationId: string,
  sectionId: string | null,
  label: string,
) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: conversationId });
  const data: RowData = { sectionId, label, rowId: conversationId };
  // A conversation can show twice, in Recent conversations and in its section, so each drop target
  // names its section too.
  const { setNodeRef: setDropRef } = useDroppable({
    id: `row:${label}:${conversationId}`,
    data,
  });
  const ref = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node);
      setDropRef(node);
    },
    [setNodeRef, setDropRef],
  );
  const wasDragging = useRef(false);
  const droppedAt = useRef(0);
  useEffect(() => {
    if (wasDragging.current && !isDragging) droppedAt.current = performance.now();
    wasDragging.current = isDragging;
  }, [isDragging]);
  return {
    ref,
    listeners,
    isDragging,
    /** Whether a click comes from the pointer release that ended a drag. */
    endsDrag: () => performance.now() - droppedAt.current < 250,
  };
}
