import { QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets } from "../targets";
import { testQueryClient } from "../test-support";
import { expect, test } from "bun:test";

test("parent and child changes refresh the open inspector once without loading other projects or descriptions", async () => {
  const client = testQueryClient();
  const key = queryKeys.taskInspector("org", "project", "opened");
  const other = queryKeys.taskInspector("org", "other-project", "opened");
  const inactive = queryKeys.taskInspector("org", "project", "inactive");
  const description = queryKeys.task("org", "opened");
  let reads = 0;
  let snapshot = { parentTitle: "Before", childStatus: "not_started" };
  const load = async () => {
    reads++;
    return snapshot;
  };
  const stop = new QueryObserver(client, {
    queryKey: key,
    initialData: snapshot,
    staleTime: Infinity,
    queryFn: load,
  }).subscribe(() => {});
  client.setQueryData(other, "other");
  client.setQueryData(inactive, "inactive");
  client.setQueryData(description, { description: "Keep this description" });
  try {
    for (const changed of ["parent", "child"]) {
      snapshot =
        changed === "parent"
          ? { ...snapshot, parentTitle: "Renamed parent" }
          : { ...snapshot, childStatus: "completed" };
      await invalidateTargets(
        client,
        domainTargets("tasks", "org", undefined, undefined, {
          projectId: "project",
          taskIds: [changed],
          taskAspects: changed === "child" ? ["status"] : undefined,
        }),
      );
      expect(client.getQueryData(key)).toEqual(snapshot);
      expect(reads).toBe(changed === "parent" ? 1 : 2);
      expect(client.getQueryState(other)?.isInvalidated).toBe(false);
      expect(client.getQueryState(description)?.isInvalidated).toBe(false);
      expect(client.getQueryState(inactive)?.isInvalidated).toBe(true);
    }
  } finally {
    stop();
  }
});
