import { MutationObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { relationValuesOptions } from "../objects/relation-values";
import { testQueryClient } from "../test-support";
import { invalidateTasksWrite, taskUpdateOptions } from "./mutations";
import { expect, test } from "bun:test";

const projectKey = queryKeys.project("org", "project");
const taskKey = queryKeys.task("org", "task");

test("configured task writes refresh server-derived selection and scalar versions even with live hints", async () => {
  const client = testQueryClient();
  const inspector = queryKeys.taskInspector("org", "project", "task");
  const ownRead = queryKeys.projectTask("org", "project", "task");
  const relations = relationValuesOptions({
    organizationId: "org",
    userId: "user",
    objectKey: "task",
    entityId: "task",
  }).queryKey;
  const projection = { version: 1, schemaVersion: 3, fields: [], values: {} };
  client.setQueryData(relations, projection);
  for (const key of [projectKey, inspector, ownRead])
    client.setQueryData(key, { tasks: [{ entityId: "task" }], links: [] });
  await invalidateTasksWrite(
    client,
    {
      action: "updateTask",
      organizationId: "org",
      projectEntityId: "project",
      taskEntityId: "task",
      variant: { stateId: "state", expectedRevision: 2, expectedVersion: 4 },
      extensions: { expectedSchemaVersion: 3, expectedVersion: 1, set: { estimate: 0 } },
    },
    "task",
    true,
  );
  for (const key of [projectKey, inspector, ownRead, relations])
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});

test("a rejected edit cannot restore task data cleared while the request was pending", async () => {
  const client = testQueryClient();
  const inspector = queryKeys.taskInspector("org", "project", "task");
  const detail = { tasks: [{ entityId: "task", title: "Old" }], links: [] };
  client.setQueryData(projectKey, detail);
  client.setQueryData(inspector, detail);
  client.setQueryData(taskKey, { description: "Old" });
  const update = new MutationObserver(client, {
    ...taskUpdateOptions(client, "org", "project"),
    mutationFn: async () => {
      client.removeQueries({ queryKey: queryKeys.tasks("org") });
      throw new Error("Rejected");
    },
  });
  const result = await update
    .mutate({ taskEntityId: "task", title: "Edit", description: "Edit" })
    .catch((error: Error) => error.message);
  expect(result).toBe("Rejected");
  for (const key of [projectKey, inspector, taskKey])
    expect(client.getQueryData(key)).toBeUndefined();
});

test("changing project task labels invalidates its activity without refreshing unrelated activity or backlinks", async () => {
  const client = testQueryClient();
  const activity = queryKeys.activity("org", "project");
  const otherActivity = queryKeys.activity("org", "other");
  const related = queryKeys.related("org", "project");
  const detail = { project: { name: "Current", description: "Preserve" }, tasks: [], links: [] };
  client.setQueryData(projectKey, detail);
  for (const key of [activity, otherActivity, related]) client.setQueryData(key, []);
  await invalidateTasksWrite(
    client,
    {
      action: "updateProject",
      organizationId: "org",
      projectEntityId: "project",
      taskLabelChanges: { remove: ["label"] },
    },
    "project",
    false,
  );
  expect(client.getQueryData(projectKey)).toEqual(detail);
  expect(client.getQueryState(projectKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(activity)?.isInvalidated).toBe(true);
  expect(client.getQueryState(otherActivity)?.isInvalidated).toBe(false);
  expect(client.getQueryState(related)?.isInvalidated).toBe(false);
});

test("deleting a parent invalidates follow-ups for its descendants and unloaded lists, not other projects", async () => {
  const client = testQueryClient();
  const followUps = [...queryKeys.contactRecords("org"), "follow-ups"];
  const descendant = [...followUps, "descendant"];
  const otherProject = [...followUps, "other"];
  const unloaded = [...followUps, "unloaded"];
  client.setQueryData(descendant, {
    tasks: [{ entityId: "child", projectEntityId: "project" }],
  });
  client.setQueryData(otherProject, {
    tasks: [{ entityId: "other-task", projectEntityId: "other-project" }],
  });
  client.getQueryCache().build(client, { queryKey: unloaded });
  await invalidateTasksWrite(
    client,
    {
      action: "deleteTask",
      organizationId: "org",
      projectEntityId: "project",
      taskEntityId: "parent",
    },
    "parent",
    false,
  );
  expect(client.getQueryState(descendant)?.isInvalidated).toBe(true);
  expect(client.getQueryState(unloaded)?.isInvalidated).toBe(true);
  expect(client.getQueryState(otherProject)?.isInvalidated).toBe(false);
});

test("an optimistic label edit patches only its task and restores the selection after a failed write", async () => {
  const client = testQueryClient();
  const task = { entityId: "task", labelIds: ["bug"] };
  const other = { entityId: "other", labelIds: ["review"] };
  client.setQueryData(projectKey, { tasks: [task, other], links: [] });
  let during: unknown;
  const update = new MutationObserver(client, {
    ...taskUpdateOptions(client, "org", "project"),
    mutationFn: async () => {
      during = client.getQueryData(projectKey);
      throw new Error("Rejected");
    },
  });
  await update.mutate({ taskEntityId: "task", labelIds: [] }).catch(() => {});
  expect(during).toEqual({ tasks: [{ ...task, labelIds: [] }, other], links: [] });
  expect(client.getQueryData(projectKey)).toEqual({ tasks: [task, other], links: [] });
});

test("an optimistic description edit shows in the task read, leaves the project's task item alone, and is undone when the write fails", async () => {
  const client = testQueryClient();
  const item = { entityId: "task", title: "Title" };
  client.setQueryData(projectKey, { tasks: [item], links: [] });
  client.setQueryData(taskKey, { description: "Old" });
  let during: unknown[] = [];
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
});

test("task-local inspectors show optimistic property edits and restore them on failure without creating a project cache", async () => {
  const client = testQueryClient();
  const inspector = queryKeys.taskInspector("org", "project", "task");
  const parentInspector = queryKeys.taskInspector("org", "project", "parent");
  const unrelated = queryKeys.taskInspector("org", "other-project", "other");
  const task = { entityId: "task", status: "not_started" };
  const before = { tasks: [task], links: [], level: "edit" };
  for (const key of [inspector, parentInspector, unrelated]) client.setQueryData(key, before);
  let during: unknown[] = [];
  const update = new MutationObserver(client, {
    ...taskUpdateOptions(client, "org", "project"),
    mutationFn: async () => {
      during = [inspector, parentInspector, unrelated].map((key) => client.getQueryData(key));
      throw new Error("Rejected");
    },
  });
  await update.mutate({ taskEntityId: "task", status: "completed" }).catch(() => {});
  const edited = { ...before, tasks: [{ ...task, status: "completed" }] };
  expect(during).toEqual([edited, edited, before]);
  for (const key of [inspector, parentInspector, unrelated])
    expect(client.getQueryData(key)).toEqual(before);
  expect(client.getQueryData(projectKey)).toBeUndefined();
});

test("a live commit leaves matching optimistic project and inspector versions intact", async () => {
  const client = testQueryClient();
  const keys = [projectKey, queryKeys.taskInspector("org", "project", "task")];
  for (const key of keys)
    client.setQueryData(key, { tasks: [{ entityId: "task", title: "New" }], links: [] });
  await invalidateTasksWrite(
    client,
    {
      action: "updateTask",
      organizationId: "org",
      projectEntityId: "project",
      taskEntityId: "task",
      title: "New",
    },
    "task",
    true,
  );
  for (const key of keys) expect(client.getQueryState(key)?.dataUpdateCount).toBe(1);
});

test("a committed live task edit updates its inspector without waiting for the hint", async () => {
  const client = testQueryClient();
  const inspector = queryKeys.taskInspector("org", "project", "task");
  const before = { tasks: [{ entityId: "task", title: "Old" }], links: [] };
  client.setQueryData(inspector, before);
  await invalidateTasksWrite(
    client,
    {
      action: "updateTask",
      organizationId: "org",
      projectEntityId: "project",
      taskEntityId: "task",
      title: "New",
    },
    "task",
    true,
  );
  expect(client.getQueryData(inspector)).toEqual({
    ...before,
    tasks: [{ entityId: "task", title: "New" }],
  });
  expect(client.getQueryData(projectKey)).toBeUndefined();
});
