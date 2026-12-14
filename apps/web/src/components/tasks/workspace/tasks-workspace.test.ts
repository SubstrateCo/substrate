import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { taskNeedsLocation } from "@/queries/tasks/options";
import { expect, test } from "bun:test";

test("task links reuse loaded project membership but still locate missing or moved tasks", async () => {
  const client = new QueryClient();
  let requests = 0;
  const cases = [
    { taskId: "task", projectId: "project", tasks: [{ entityId: "task" }], reads: 0 },
    { taskId: "task", projectId: "project", tasks: [{ entityId: "other" }], reads: 1 },
    { taskId: "task", projectId: undefined, tasks: undefined, reads: 1 },
    { taskId: "task", projectId: "project", tasks: undefined, reads: 1 },
    { taskId: undefined, projectId: "project", tasks: undefined, reads: 0 },
  ];
  try {
    for (const [index, entry] of cases.entries()) {
      const before = requests;
      const read = async () => {
        requests++;
        return { projectEntityId: "project" };
      };
      const observer = new QueryObserver(client, {
        queryKey: ["task-location", index],
        enabled: taskNeedsLocation(entry.taskId, entry.projectId, entry.tasks),
        queryFn: () => read(),
      });
      const stop = observer.subscribe(() => {});
      await client.getQueryCache().find({ queryKey: ["task-location", index] })?.promise;
      expect(requests - before).toBe(entry.reads);
      stop();
    }
  } finally {
    client.clear();
  }
});
