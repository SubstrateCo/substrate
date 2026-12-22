import { Navigate } from "@tanstack/react-router";

/**
 * Restores a ready selection without adding a Back step.
 */
export function RestoreSelection({ to, id }: { to: "/messages" | "/tasks"; id: string }) {
  return to === "/messages" ? (
    <Navigate
      from="/messages"
      to="/messages"
      search={(previous) => ({ ...previous, conversationId: id })}
      replace
      resetScroll={false}
    />
  ) : (
    <Navigate
      from="/tasks/"
      to="/tasks"
      search={(previous) => ({ ...previous, projectId: id })}
      replace
      resetScroll={false}
    />
  );
}
