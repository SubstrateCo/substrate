import { matchQuery, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import {
  domainTargets,
  invalidateTargets,
  invalidateTableViews,
  queryTargetFilter,
  type QueryTarget,
} from "./targets";
import { queryAt } from "./test-support";
import { expect, test, vi } from "bun:test";

function controlledReads(client: QueryClient, queryKey: QueryKey, enabled = true) {
  const reads: PromiseWithResolvers<string>[] = [];
  const observer = new QueryObserver(client, {
    queryKey,
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: () => {
      const read = Promise.withResolvers<string>();
      reads.push(read);
      return read.promise;
    },
  });
  return { reads, stop: observer.subscribe(() => {}) };
}

const key = ["organizations", "org", "item"];
const target = { queryKey: key };
const drain = () => new Promise<void>((resolve) => setImmediate(resolve));
const settled = async (promise: Promise<unknown>) => {
  let done = false;
  void promise.then(() => (done = true));
  await Promise.resolve();
  await Promise.resolve();
  return done;
};

test("one edit marks inactive targets stale in one cache pass", async () => {
  const client = new QueryClient();
  const targets = Array.from({ length: 20 }, (_, i) => ({ queryKey: [...key, i] }));
  for (const target of targets) client.setQueryData(target.queryKey, "old");
  client.setQueryData([...key, 20], "other");
  const scans = vi.spyOn(client.getQueryCache(), "getAll");
  try {
    await invalidateTargets(client, targets);
    expect(targets.every(({ queryKey }) => client.getQueryState(queryKey)?.isInvalidated)).toBe(
      true,
    );
    expect(client.getQueryState([...key, 20])?.isInvalidated).toBe(false);
    expect(scans.mock.calls.length).toBeLessThanOrEqual(1);
  } finally {
    scans.mockRestore();
    client.clear();
  }
});

test("an exact label refresh reads the target ID once regardless of cache size", async () => {
  const client = new QueryClient();
  const labels = queryKeys.recordLabels("org", ["changed"]);
  client.setQueryData(labels, "old");
  for (let i = 0; i < 99; i++) client.setQueryData([...key, i], "other");
  let reads = 0;
  const ids = ["changed"];
  Object.defineProperty(ids, 0, {
    get() {
      reads++;
      return "changed";
    },
  });
  try {
    await invalidateTargets(client, [
      { queryKey: queryKeys.recordLabels("org", ids), exact: true },
    ]);
    expect(client.getQueryState(labels)?.isInvalidated).toBe(true);
    expect(client.getQueryState([...key, 0])?.isInvalidated).toBe(false);
    expect(reads).toBeLessThanOrEqual(1);
  } finally {
    client.clear();
  }
});

test("an idle active query reads again before the invalidation settles", async () => {
  const client = new QueryClient();
  client.setQueryData(key, "old");
  const { reads, stop } = controlledReads(client, key);
  try {
    const refresh = invalidateTargets(client, [target]);
    expect(reads).toHaveLength(1);
    expect(await settled(refresh)).toBe(false);
    reads[0]!.resolve("new");
    await refresh;
    expect(client.getQueryData(key)).toBe("new");
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    stop();
    client.clear();
  }
});

for (const cached of [true, false]) {
  test(`an active query replaces a read already in flight (cached data: ${cached})`, async () => {
    const client = new QueryClient();
    if (cached) client.setQueryData(key, "cached");
    const { reads, stop } = controlledReads(client, key);
    try {
      if (cached) void client.refetchQueries({ queryKey: key });
      expect(reads).toHaveLength(1);
      const refresh = invalidateTargets(client, [target]);
      expect(reads).toHaveLength(2);
      reads[1]!.resolve("after change");
      reads[0]!.resolve("before change");
      await refresh;
      expect(client.getQueryData(key)).toBe("after change");
      expect(client.getQueryState(key)?.status).toBe("success");
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      stop();
      client.clear();
    }
  });
}

test("a stale-only target settles without its read in flight and stays stale after that read", async () => {
  const client = new QueryClient();
  client.setQueryData(key, "cached");
  const { reads, stop } = controlledReads(client, key);
  try {
    void client.refetchQueries({ queryKey: key });
    await invalidateTargets(client, [{ ...target, refetchType: "none" }]);
    expect(reads).toHaveLength(1);
    reads[0]!.resolve("before change");
    await drain();
    expect(reads).toHaveLength(1);
    expect(client.getQueryData(key)).toBe("before change");
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  } finally {
    stop();
    client.clear();
  }
});

test("disabled and unobserved queries are marked stale without a read, even after a read in flight", async () => {
  const client = new QueryClient();
  const disabledKey = [...key, "disabled"];
  const unobservedKey = [...key, "unobserved"];
  client.setQueryData(disabledKey, "cached");
  client.setQueryData(unobservedKey, "cached");
  const disabled = controlledReads(client, disabledKey, false);
  const prefetch = Promise.withResolvers<string>();
  let prefetches = 0;
  const read = () => {
    prefetches++;
    return prefetch.promise;
  };
  void client.query({ queryKey: unobservedKey, queryFn: () => read() });
  const scans = vi.spyOn(client.getQueryCache(), "getAll");
  try {
    await invalidateTargets(client, [target]);
    scans.mockClear();
    prefetch.resolve("before change");
    await drain();
    expect(disabled.reads).toHaveLength(0);
    expect(prefetches).toBe(1);
    expect(client.getQueryData(unobservedKey)).toBe("before change");
    for (const queryKey of [disabledKey, unobservedKey])
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    expect(scans).not.toHaveBeenCalled();
  } finally {
    scans.mockRestore();
    disabled.stop();
    client.clear();
  }
});

test("reset and remove targets drop data and win over refreshing targets for the same query", async () => {
  const client = new QueryClient();
  const resetKey = [...key, "reset"];
  const removedKey = [...key, "removed"];
  const unobservedKey = [...key, "unobserved"];
  for (const queryKey of [resetKey, removedKey, unobservedKey])
    client.setQueryData(queryKey, "private");
  const mounted = controlledReads(client, resetKey);
  try {
    const refresh = invalidateTargets(client, [
      target,
      { queryKey: resetKey, mode: "reset" },
      { queryKey: unobservedKey, mode: "reset" },
      { queryKey: removedKey, mode: "remove" },
    ]);
    expect(client.getQueryState(resetKey)?.status).toBe("pending");
    expect(client.getQueryData(resetKey)).toBeUndefined();
    expect(client.getQueryData(unobservedKey)).toBeUndefined();
    expect(client.getQueryCache().find({ queryKey: removedKey, exact: true })).toBeUndefined();
    expect(mounted.reads).toHaveLength(1);
    mounted.reads[0]!.resolve("allowed");
    await refresh;
    expect(client.getQueryData(resetKey)).toBe("allowed");
    expect(client.getQueryState(unobservedKey)?.fetchStatus).toBe("idle");
  } finally {
    mounted.stop();
    client.clear();
  }
});

test("table edits refresh their rows and labels, leaving other tables and context quiet", async () => {
  const client = new QueryClient();
  const affected = [
    { key: [...queryKeys.tables("org"), "list"], data: [] },
    { key: [...queryKeys.tables("org"), "table", "table"], data: {} },
    {
      key: [...queryKeys.tables("org"), "rows", { tableId: "table", limit: 100 }],
      data: { rows: Array.from({ length: 100 }, (_, i) => ({ entityId: `page-${i}` })) },
    },
    { key: [...queryKeys.tables("org"), "row", "row"], data: { tableEntityId: "table" } },
    { key: queryKeys.related("org", "page-99"), data: [] },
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
    const related = vi.spyOn(queryKeys, "related");
    try {
      await invalidateTableViews(client, "org", "table", ["row"]);
      expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0)]);
      expect(related.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      related.mockRestore();
    }
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("task edits refresh CRM follow-ups without reloading the pipeline or the interaction timeline", async () => {
  const client = new QueryClient();
  const affected = [
    [...queryKeys.crm("org"), "follow-ups", "deal"],
    [...queryKeys.contactRecords("org"), "follow-ups", "company"],
    queryKeys.project("org", "project"),
  ];
  const quiet = [
    [...queryKeys.crm("org"), "timeline", "deal"],
    [...queryKeys.contactRecords("org"), "timeline", "company"],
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

test("work label refreshes match pages linking a named entity, not other work or workspaces", async () => {
  const client = new QueryClient();
  const task = queryKeys.messagePage("org", "conversation", ["task"]);
  const other = queryKeys.messagePage("org", "conversation", ["other"]);
  const foreign = queryKeys.messagePage("foreign", "conversation", ["task"]);
  client.setQueryData(task, [{ links: [{ entityId: "task", projectEntityId: "project" }] }]);
  client.setQueryData(other, [{ links: [{ entityId: "other", projectEntityId: "project" }] }]);
  client.setQueryData(foreign, [{ links: [{ entityId: "task", projectEntityId: "project" }] }]);

  await invalidateTargets(client, [
    { queryKey: queryKeys.messagePages("org"), linksTo: ["project", "task"] },
  ]);

  expect(client.getQueryState(task)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
  client.clear();
});

test("a work change refreshes record labels that show the changed work, or records in a changed project", async () => {
  for (const detail of [{ projectId: "project", taskIds: ["task"] }, { projectId: "project" }]) {
    const client = new QueryClient();
    const task = queryKeys.recordLabels("org", ["task"]);
    const project = queryKeys.recordLabels("org", ["project"]);
    const taskLink = queryKeys.recordLabels("org", ["link"]);
    const other = queryKeys.recordLabels("org", ["other"]);
    const foreign = queryKeys.recordLabels("foreign", ["task"]);
    client.setQueryData(task, [{ id: "task", location: "project" }]);
    client.setQueryData(project, [{ id: "project", location: null }]);
    client.setQueryData(taskLink, [{ id: "link", location: "project" }]);
    client.setQueryData(other, [{ id: "other", location: "elsewhere" }]);
    client.setQueryData(foreign, [{ id: "task", location: "project" }]);
    try {
      await invalidateTargets(client, domainTargets("tasks", "org", undefined, undefined, detail));
      expect(client.getQueryState(task)?.isInvalidated).toBe(true);
      for (const key of [project, taskLink])
        expect(client.getQueryState(key)?.isInvalidated).toBe(!detail.taskIds);
      for (const key of [other, foreign])
        expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  }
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

test("reaction changes match a pending history even when its previous snapshot omits the message", () => {
  const client = new QueryClient();
  const query = queryAt(client, queryKeys.messages("org", "conversation"), [{ id: "other" }]);
  const filter = queryTargetFilter({
    queryKey: queryKeys.conversationMessages("org", "conversation"),
    withReactionMessage: "changed",
  });
  try {
    expect(matchQuery(filter, query)).toBe(false);
    for (const fetchStatus of ["fetching", "paused"] as const) {
      query.setState({ fetchStatus });
      expect(matchQuery(filter, query)).toBe(true);
    }
    query.setState({ fetchStatus: "idle" });
    expect(matchQuery(filter, query)).toBe(false);
    client.setQueryData(query.queryKey, [{ id: "changed" }]);
    expect(matchQuery(filter, query)).toBe(true);
  } finally {
    client.clear();
  }
});

test("deleting a root refreshes reply context pages, while editing a reply refreshes only its own", async () => {
  for (const root of [true, false]) {
    const client = new QueryClient();
    const reply = queryKeys.messagePage("org", "conversation", ["reply"]);
    const sibling = queryKeys.messagePage("org", "conversation", ["sibling"]);
    const otherConversation = queryKeys.messagePage("org", "other", ["reply"]);
    const otherWorkspace = queryKeys.messagePage("other", "conversation", ["reply"]);
    for (const queryKey of [reply, sibling, otherConversation, otherWorkspace])
      client.setQueryData(queryKey, []);
    try {
      await invalidateTargets(
        client,
        domainTargets("messaging", "org", "conversation", "edits", {
          messageId: root ? "root" : "reply",
          threadId: root ? null : "root",
        }),
      );
      expect(client.getQueryState(reply)?.isInvalidated).toBe(true);
      expect(client.getQueryState(sibling)?.isInvalidated).toBe(root);
      expect(client.getQueryState(otherConversation)?.isInvalidated).toBe(false);
      expect(client.getQueryState(otherWorkspace)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  }
});

test("every data matcher matches a query that has not loaded, and nothing loaded that no query declares", () => {
  const client = new QueryClient();
  const matches = <TData>(target: QueryTarget, queryKey: QueryKey, data?: TData) =>
    matchQuery(queryTargetFilter(target), queryAt(client, queryKey, data));
  const cases: { target: QueryTarget; key: QueryKey; undeclared?: QueryKey; data?: unknown }[] = [
    {
      target: { queryKey: queryKeys.messagePages("org"), withLinks: true },
      key: queryKeys.messagePage("org", "conversation", ["loading"]),
    },
    {
      target: { queryKey: queryKeys.messagePages("org"), linksTo: ["task"] },
      key: queryKeys.messagePage("org", "conversation", ["pending"]),
    },
    {
      target: { queryKey: queryKeys.related("org"), inConversation: "conversation" },
      key: queryKeys.related("org", "loading"),
      undeclared: [...queryKeys.related("org", "task"), "links"],
      data: [{ conversationId: "conversation", messageId: "message", threadId: null }],
    },
    {
      target: { queryKey: queryKeys.conversations("org"), discussesWork: { projectId: "project" } },
      key: queryKeys.conversationList("org", "loading"),
      undeclared: queryKeys.managedConversations("org"),
      data: [{ subject: { entityId: "task", location: "project" } }],
    },
    {
      target: { queryKey: queryKeys.conversationMessages("org"), withReactionMessage: "message" },
      key: queryKeys.messages("org", "loading"),
    },
  ];
  try {
    for (const { target, key, undeclared, data } of cases) {
      expect(matches(target, key)).toBe(true);
      if (undeclared) expect(matches(target, undeclared, data)).toBe(false);
    }
  } finally {
    client.clear();
  }
});
