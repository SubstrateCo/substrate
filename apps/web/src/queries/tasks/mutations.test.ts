import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { taskUpdateOptions } from "./mutations";
import { expect, test } from "bun:test";

const projectKey = queryKeys.project("org", "project");
const taskKey = queryKeys.task("org", "task");

test("an optimistic description edit shows in the task read, leaves the project's task item alone, and is undone when the write fails", async () => {
  const client = new QueryClient();
  const item = { entityId: "task", title: "Title" };
  client.setQueryData(projectKey, { tasks: [item], links: [] });
  client.setQueryData(taskKey, { description: "Old" });
  let during: unknown[] = [];
  try {
    const update = new MutationObserver(client, {
      ...taskUpdateOptions(client, "org", "project"),
      mutationFn: async () => {
        during = [client.getQueryData(taskKey), client.getQueryData(projectKey)];
        throw new Error("Rejected");
      },
    });
    await update.mutate({ taskEntityId: "task", description: "New" }).catch(() => {});
    expect(during).toEqual([{ description: "New" }, { tasks: [item], links: [] }]);
    expect(client.getQueryData(taskKey)).toEqual({ description: "Old" });
  } finally {
    client.clear();
  }
});
