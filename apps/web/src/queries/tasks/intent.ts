import type { QueryClient } from "@tanstack/react-query";

import { taskQueryOptions } from "./options";
import { getTask } from "@/api/tasks/requests";

/** One pending target per list. Passing over rows never loads all their descriptions. */
export function createTaskIntent(client: QueryClient, organizationId: string, load = getTask) {
  let target: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clear() {
    clearTimeout(timer);
    timer = undefined;
    target = undefined;
  }
  return {
    enter(taskId: string) {
      if (target === taskId) return;
      clear();
      target = taskId;
      timer = setTimeout(() => {
        timer = undefined;
        // Use the detail's own key and freshness policy, including realtime invalidation.
        void client.query(taskQueryOptions(organizationId, taskId, load)).catch(() => {});
      }, 150);
    },
    leave(taskId: string) {
      if (target === taskId) clear();
    },
    dispose: clear,
  };
}
