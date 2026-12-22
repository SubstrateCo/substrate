import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { recordTargets } from "../records/targets";
import { domainTargets, invalidateTargets } from "../targets";
import { expect, test } from "bun:test";

test("status-only task hints spend zero reads on descriptions, locations, attachments and archive pages", async () => {
  for (const statusOnly of [false, true]) {
    const client = new QueryClient();
    const summaries = [
      queryKeys.project("org", "project"),
      queryKeys.projectTask("org", "project", "task"),
      queryKeys.taskInspector("org", "project", "task"),
      queryKeys.activity("org", "task"),
      [...queryKeys.contactRecords("org"), "follow-ups", "company"],
      queryKeys.notificationGroupLists("org"),
    ];
    const content = [
      queryKeys.task("org", "task"),
      queryKeys.taskLocation("org", "task"),
      queryKeys.recordAttachments("org", "task"),
      queryKeys.projectArchivedTasks("org", "project"),
    ];
    const unrelated = [
      queryKeys.project("org", "other-project"),
      queryKeys.task("org", "other-task"),
      queryKeys.project("other-org", "project"),
    ];
    const keys: QueryKey[] = [...summaries, ...content, ...unrelated];
    const reads = keys.map(() => 0);
    const stops = keys.map((queryKey, index) =>
      new QueryObserver(client, {
        queryKey,
        initialData: "before",
        staleTime: Infinity,
        queryFn: async () => {
          reads[index]++;
          return "after";
        },
      }).subscribe(() => {}),
    );
    try {
      await invalidateTargets(client, [
        ...domainTargets("tasks", "org", undefined, undefined, {
          projectId: "project",
          taskIds: ["task"],
          taskAspects: statusOnly ? ["status"] : undefined,
        }),
        ...recordTargets("org", {
          entityType: "task",
          entityId: "task",
          location: "project",
          aspects: statusOnly ? ["activity"] : ["detail", "activity"],
        }),
      ]);
      expect(reads.slice(0, summaries.length)).toEqual(summaries.map(() => 1));
      expect(reads.slice(summaries.length, summaries.length + content.length)).toEqual(
        content.map(() => (statusOnly ? 0 : 1)),
      );
      expect(reads.slice(summaries.length + content.length)).toEqual(unrelated.map(() => 0));
      for (const key of summaries) expect(client.getQueryData(key)).toBe("after");
      for (const key of content)
        expect(client.getQueryData(key)).toBe(statusOnly ? "before" : "after");
    } finally {
      stops.forEach((stop) => stop());
      client.clear();
    }
  }
});

test("title and discussion-link edits still refresh linked labels, conversations and archive pages", async () => {
  const client = new QueryClient();
  const linked = queryKeys.messagePage("org", "conversation", ["linked"]);
  const labels = queryKeys.recordLabels("org", ["task"]);
  const discussion = queryKeys.conversationList("org", "discussion");
  const archive = queryKeys.projectArchivedTasks("org", "project");
  const other = queryKeys.conversationList("org", "other");
  client.setQueryData(linked, [{ links: [{ entityId: "task", projectEntityId: "project" }] }]);
  client.setQueryData(labels, [{ id: "task", location: "project" }]);
  client.setQueryData(discussion, [{ subject: { entityId: "task", location: "project" } }]);
  client.setQueryData(archive, { pages: [] });
  client.setQueryData(other, [{ subject: { entityId: "other", location: "project" } }]);
  try {
    await invalidateTargets(
      client,
      domainTargets("tasks", "org", undefined, undefined, {
        projectId: "project",
        taskIds: ["task"],
      }),
    );
    for (const key of [linked, labels, discussion, archive])
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});
