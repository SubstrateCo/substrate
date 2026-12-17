import type { ComponentProps } from "react";

import { IntentLink } from "@/components/layout/navigation/intent-link";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";

/** Only task-opening controls preload; status, assignee and drag controls do not. */
export function TaskOpenLink({
  task,
  dragging = false,
  onClick,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "asChild" | "onClick"> & {
  task: { entityId: string; projectEntityId: string };
  dragging?: boolean;
  onClick?: () => void;
  className?: ComponentProps<typeof IntentLink>["className"];
}) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Pressable {...props} asChild>
      <IntentLink
        className={className}
        intent={{
          organizationId,
          kind: "task",
          id: task.entityId,
          enabled: !dragging,
        }}
        to="/tasks"
        search={(previous) => ({
          ...previous,
          workspaceId: organizationId,
          projectId: task.projectEntityId,
          taskId: task.entityId,
          tab: previous.tab === "archived" ? previous.tab : undefined,
        })}
        resetScroll={false}
        draggable={false}
        onClick={(event) => {
          const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
          if (!event.defaultPrevented && event.button === 0 && !modified) onClick?.();
        }}
      >
        {children}
      </IntentLink>
    </Pressable>
  );
}
