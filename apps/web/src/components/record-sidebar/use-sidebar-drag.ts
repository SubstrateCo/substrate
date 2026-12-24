import { useCallback, useEffect, useRef } from "react";

import type { RowData } from "./sidebar-drag";
import { useDraggable, useDroppable } from "@dnd-kit/core";

export function useSidebarDrag(
  itemId: string,
  sectionId: string | null,
  label: string,
  disabled = false,
) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: itemId,
    data: { itemId },
    disabled,
  });
  const data: RowData = { sectionId, label, rowId: itemId };
  const { setNodeRef: setDropRef } = useDroppable({
    id: `row:${sectionId}:${itemId}`,
    data,
    disabled,
  });
  const ref = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node);
      setDropRef(node);
    },
    [setNodeRef, setDropRef],
  );
  const wasDragging = useRef(false);
  const droppedAt = useRef<number | null>(null);
  useEffect(() => {
    if (wasDragging.current && !isDragging) droppedAt.current = performance.now();
    wasDragging.current = isDragging;
  }, [isDragging]);
  return {
    ref,
    listeners,
    isDragging,
    endsDrag: () => droppedAt.current !== null && performance.now() - droppedAt.current < 250,
  };
}
