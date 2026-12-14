import { useNavigate } from "@tanstack/react-router";

import { useEffect } from "react";

/**
 * Restores a ready selection without adding a Back step. Omit `id` for explicit links or
 * pending selection data.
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
