import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useMemo, useRef, type HTMLAttributes } from "react";

import { createTaskIntent } from "./intent";
import { getTask } from "@/api/tasks/requests";

function targetId(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLElement>("[data-task-intent]")?.dataset.taskIntent
    : undefined;
}

/** Delegate intent from the open-task controls, not status, assignee or drag controls. */
export function useTaskIntent(organizationId: string, load = getTask): HTMLAttributes<HTMLElement> {
  const client = useQueryClient();
  const pointerFocus = useRef(false);
  const intent = useMemo(
    () => createTaskIntent(client, organizationId, load),
    [client, organizationId, load],
  );
  useEffect(() => () => intent.dispose(), [intent]);
  return {
    onPointerOver(event) {
      if (event.pointerType !== "mouse" || event.buttons) return;
      const id = targetId(event.target);
      if (id && id !== targetId(event.relatedTarget)) intent.enter(id);
    },
    onPointerOut(event) {
      const id = targetId(event.target);
      if (id && id !== targetId(event.relatedTarget)) intent.leave(id);
    },
    onPointerDown() {
      pointerFocus.current = true;
      intent.dispose();
    },
    onPointerUp() {
      pointerFocus.current = false;
    },
    onPointerCancel() {
      pointerFocus.current = false;
    },
    onKeyDownCapture() {
      pointerFocus.current = false;
    },
    onFocusCapture(event) {
      const id = targetId(event.target);
      // A click or drag focuses too; only keyboard focus is an extra intent signal.
      if (id && !pointerFocus.current) intent.enter(id);
    },
    onBlurCapture(event) {
      const id = targetId(event.target);
      if (id) intent.leave(id);
    },
  };
}
