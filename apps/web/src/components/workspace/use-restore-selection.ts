import { useNavigate } from "@tanstack/react-router";

import { useEffect } from "react";

/**
 * Put a remembered selection into the URL without a new history entry, so reload and back
 * navigation keep it. Pass no `id` when the URL already names a selection.
 */
export function useRestoreSelection(to: "/messages" | "/tasks", id: string | undefined) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!id) return;
    if (to === "/messages") {
      void navigate({
        from: "/messages",
        to: "/messages",
        search: (previous) => ({ ...previous, conversationId: id }),
        replace: true,
        resetScroll: false,
      });
    } else {
      void navigate({
        from: "/tasks/",
        to: "/tasks",
        search: (previous) => ({ ...previous, projectId: id }),
        replace: true,
        resetScroll: false,
      });
    }
  }, [id, navigate, to]);
}
