import { useEffect, useRef } from "react";

import { useDraggable } from "@dnd-kit/core";

/** A sidebar row that drags onto a section. */
export function useConversationDrag(conversationId: string) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: conversationId });
  const wasDragging = useRef(false);
  const droppedAt = useRef(0);
  useEffect(() => {
    if (wasDragging.current && !isDragging) droppedAt.current = performance.now();
    wasDragging.current = isDragging;
  }, [isDragging]);
  return {
    ref: setNodeRef,
    listeners,
    isDragging,
    /** Whether a click comes from the pointer release that ended a drag. */
    endsDrag: () => performance.now() - droppedAt.current < 250,
  };
}
