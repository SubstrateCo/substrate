import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { invalidateWorkLabels } from "./context/mutations";
import { queryKeys } from "./keys";
import { domainTargets, invalidateTargets, invalidateTableViews } from "./targets";
import { expect, test } from "bun:test";

test("table edits refresh their rows and labels, leaving other tables and context quiet", async () => {
  const client = new QueryClient();
  const affected = [
    { key: [...queryKeys.tables("org"), "list"], data: [] },
    { key: [...queryKeys.tables("org"), "table", "table"], data: {} },
    {
      key: [...queryKeys.tables("org"), "rows", { tableId: "table", limit: 20 }],
      data: { rows: [{ entityId: "row" }] },
    },
    { key: [...queryKeys.tables("org"), "row", "row"], data: { tableEntityId: "table" } },
    { key: queryKeys.related("org", "row"), data: [] },
    { key: queryKeys.activity("org", "table"), data: [] },
    { key: queryKeys.recordLabels("org", ["row"]), data: [{ id: "row", location: "table" }] },
    {
      key: queryKeys.messagePage("org", "conversation", ["message"]),
      data: [{ links: [{ entityId: "row", location: "table" }] }],
    },
  ];
  const quiet = [
    { key: [...queryKeys.tables("org"), "table", "other"], data: {} },
    { key: [...queryKeys.tables("org"), "rows", { tableId: "other" }], data: { rows: [] } },
    { key: [...queryKeys.tables("org"), "row", "other"], data: { tableEntityId: "other" } },
    { key: queryKeys.notifications("org"), data: [] },
    { key: queryKeys.contactInteractions("org"), data: [] },
    { key: queryKeys.related("org", "other"), data: [] },
    { key: queryKeys.recordLabels("org", ["other"]), data: [{ id: "other", location: "other" }] },
    { key: queryKeys.tables("other-org"), data: [] },
  ];
  const reads = [...affected, ...quiet].map(() => 0);
  const stops = [...affected, ...quiet].map(({ key: queryKey, data }, i) => {
    const read = async () => {
      reads[i]++;
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  try {
    await Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.tables("org") }),
      client.invalidateQueries({ queryKey: queryKeys.context("org") }),
    ]);
    expect(reads.reduce((sum, count) => sum + count, 0)).toBe(15);
    reads.fill(0);
    await invalidateTableViews(client, "org", "table", ["row"]);
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0)]);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("task edits refresh CRM follow-ups and timeline without reloading the pipeline", async () => {
  const client = new QueryClient();
  const affected = [
    [...queryKeys.crm("org"), "follow-ups", "deal"],
    [...queryKeys.crm("org"), "timeline", "deal"],
    queryKeys.project("org", "project"),
  ];
  const quiet = [
    queryKeys.crmPipeline("org"),
    queryKeys.crmList("org", "deals", "", false),
    [...queryKeys.crmList("org", "deals", "", false), "pipeline"],
    [...queryKeys.crm("org"), "settings"],
    queryKeys.crm("other"),
  ];
  const reads = [...affected, ...quiet].map(() => 0);
  const stops = [...affected, ...quiet].map((queryKey, i) => {
    const read = async () => {
      reads[i]++;
      return [];
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: [],
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  try {
    await invalidateTargets(
      client,
      domainTargets("tasks", "org", undefined, undefined, {
        projectId: "project",
        taskIds: ["task"],
      }),
    );
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0)]);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("multiple task IDs refresh their linked messages and discussions, not other work", async () => {
  const client = new QueryClient();
  const linked = queryKeys.messagePage("org", "conversation", ["linked"]);
  const other = queryKeys.messagePage("org", "conversation", ["other"]);
  const discussion = queryKeys.conversationList("org", "discussion");
  const privateConversation = queryKeys.conversationList("org", "channel");
  client.setQueryData(linked, [{ links: [{ entityId: "second", projectEntityId: "project" }] }]);
  client.setQueryData(other, [{ links: [{ entityId: "other", projectEntityId: "project" }] }]);
  client.setQueryData(discussion, [{ subject: { entityId: "first", location: "project" } }]);
  client.setQueryData(privateConversation, [
    { subject: { entityId: "other", location: "project" } },
  ]);

  await invalidateTargets(
    client,
    domainTargets("tasks", "org", undefined, undefined, {
      projectId: "project",
      taskIds: ["first", "second"],
    }),
  );

  expect(client.getQueryState(linked)?.isInvalidated).toBe(true);
  expect(client.getQueryState(discussion)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  expect(client.getQueryState(privateConversation)?.isInvalidated).toBe(false);
  client.clear();
});

test("a calendar's context hint refreshes that organization's calendars, events, and meetings", async () => {
  const client = new QueryClient();
  const refreshed = [
    queryKeys.calendarSettings("org"),
    [...queryKeys.calendarEvents("org"), { from: "2026-11-21", until: "2026-11-30" }],
    queryKeys.calendarEvent("org", "meeting"),
    [...queryKeys.calendarEvents("org"), "contact", "contact"],
  ];
  const other = queryKeys.calendarSettings("other");
  for (const key of [...refreshed, other]) client.setQueryData(key, []);

  await invalidateTargets(client, domainTargets("context", "org"));

  for (const key of refreshed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  client.clear();
});

test("work label refreshes match a named entity, not its project unless the page links to it", async () => {
  const client = new QueryClient();
  const task = queryKeys.messagePage("org", "conversation", ["task"]);
  const other = queryKeys.messagePage("org", "conversation", ["other"]);
  const foreign = queryKeys.messagePage("foreign", "conversation", ["task"]);
  client.setQueryData(task, [{ links: [{ entityId: "task", projectEntityId: "project" }] }]);
  client.setQueryData(other, [{ links: [{ entityId: "other", projectEntityId: "project" }] }]);
  client.setQueryData(foreign, [{ links: [{ entityId: "task", projectEntityId: "project" }] }]);

  await invalidateWorkLabels(client, "org", ["project", "task"]);

  expect(client.getQueryState(task)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
  client.clear();
});

test("a task change refreshes notification groups only in its workspace", async () => {
  const client = new QueryClient();
  const groups = queryKeys.notificationGroups("org", "all");
  const readAssignments = queryKeys.notificationGroups("org", "read", "assignment");
  const other = queryKeys.notificationGroups("other", "all");
  client.setQueryData(groups, {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(other, { pages: [{ items: [], nextCursor: null }], pageParams: [undefined] });
  client.setQueryData(readAssignments, {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  await invalidateTargets(
    client,
    domainTargets("tasks", "org", undefined, undefined, { projectId: "project", taskIds: ["t"] }),
  );
  expect(client.getQueryState(groups)?.isInvalidated).toBe(true);
  expect(client.getQueryState(readAssignments)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  client.clear();
});
