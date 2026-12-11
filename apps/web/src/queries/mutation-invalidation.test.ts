import type { TasksWrite } from "@substrate/contracts/tasks/input";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import {
  forgetRemovedConversation,
  invalidateAddedMembers,
  invalidateRemovedConversation,
  invalidateSentMessage,
  updateSentMessageHistory,
} from "./messaging/mutations";
import { messagesQueryOptions } from "./messaging/options";
import { firstLoadsInFlight, invalidateTargets, searchTargets } from "./targets";
import { invalidateTasksWrite } from "./tasks/mutations";
import type { listMessages, Message } from "@/api/messaging/requests";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const taskId = "00000000-0000-4000-8000-000000000001";
const context = queryKeys.context("org");

test("archive and restore refresh project lists, details, discussions, backlinks, and searches", async () => {
  for (const action of ["archiveProject", "restoreProject"] as const) {
    const client = new QueryClient();
    const keys = [
      queryKeys.projects("org"),
      queryKeys.archivedProjects("org"),
      queryKeys.project("org", "source"),
      queryKeys.conversations("org"),
      queryKeys.related("org", taskId),
      ...queryKeys.searches("org").map((key) => [...key, "task"]),
    ];
    for (const key of keys) client.setQueryData(key, [{ title: "Cached" }]);
    const foreign = queryKeys.projects("foreign");
    client.setQueryData(foreign, { title: "Other organization" });
    try {
      await invalidateTasksWrite(
        client,
        { action, organizationId: "org", projectEntityId: "source" },
        "source",
      );
      for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  }
});

test("task archive and restore move the cached task at once, then refresh the project, archive, history and backlinks", async () => {
  const projectKey = queryKeys.project("org", "source");
  const archiveKey = queryKeys.projectArchivedTasks("org", "source");
  type Detail = { tasks: { entityId: string }[]; archivedCount: number };
  const detail = (client: QueryClient) => client.getQueryData<Detail>(projectKey)!;
  const client = new QueryClient();
  const keys = [
    queryKeys.activity("org", taskId),
    queryKeys.related("org", taskId),
    ...queryKeys.searches("org").map((key) => [...key, "task"]),
  ];
  for (const key of keys) client.setQueryData(key, { title: "Cached" });
  const task = { entityId: taskId, title: "Ship", parentTaskEntityId: null };
  client.setQueryData(projectKey, {
    currentActorEntityId: "alice",
    tasks: [task],
    archivedParents: [],
    archivedCount: 0,
    links: [],
  });
  const input = { organizationId: "org", projectEntityId: "source", taskEntityId: taskId };
  try {
    await invalidateTasksWrite(client, { ...input, action: "archiveTask" }, taskId);
    // The task leaves the open list for the Archived tab, which reads it again.
    expect(detail(client)).toMatchObject({ tasks: [], archivedCount: 1 });
    for (const key of [projectKey, ...keys])
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);

    const archived = { ...task, archivedAt: "2026-12-01T00:00:00.000Z" };
    client.setQueryData(archiveKey, {
      pages: [{ items: [archived], nextCursor: null }],
      pageParams: [undefined],
    });
    await invalidateTasksWrite(client, { ...input, action: "restoreTask" }, taskId);
    expect(detail(client)).toMatchObject({ tasks: [{ entityId: taskId }], archivedCount: 0 });
    expect(detail(client).tasks[0]).not.toHaveProperty("archivedAt", archived.archivedAt);
    expect(
      client.getQueryData<{ pages: { items: unknown[] }[] }>(archiveKey)?.pages[0]?.items,
    ).toEqual([]);
  } finally {
    client.clear();
  }
});

test("archiving the open task keeps it readable as archived, and restoring it from its details lists it again", async () => {
  const projectKey = queryKeys.project("org", "source");
  const taskKey = queryKeys.projectTask("org", "source", taskId);
  const client = new QueryClient();
  const task = { entityId: taskId, title: "Ship", parentTaskEntityId: null };
  client.setQueryData(projectKey, {
    currentActorEntityId: "alice",
    tasks: [task, { entityId: "other", title: "Other", parentTaskEntityId: null }],
    archivedParents: [],
    archivedCount: 0,
    links: [],
  });
  const input = { organizationId: "org", projectEntityId: "source", taskEntityId: taskId };
  try {
    await invalidateTasksWrite(client, { ...input, action: "archiveTask" }, taskId, false);
    // The details that showed it read it from here instead of the open list.
    expect(client.getQueryData(taskKey)).toMatchObject({
      entityId: taskId,
      archivedByActorEntityId: "alice",
    });
    // No Archived tab is loaded: the restore takes the task from its own read.
    await invalidateTasksWrite(client, { ...input, action: "restoreTask" }, taskId, false);
    expect(
      client
        .getQueryData<{ tasks: { entityId: string }[] }>(projectKey)
        ?.tasks.map((row) => row.entityId),
    ).toContain(taskId);
  } finally {
    client.clear();
  }
});

test("a task edit refreshes the labels that name the task, not other records' labels", async () => {
  const client = new QueryClient();
  const named = queryKeys.recordLabels("org", [taskId]);
  const other = queryKeys.recordLabels("org", ["other"]);
  client.setQueryData(named, [{ id: taskId, location: "source" }]);
  client.setQueryData(other, [{ id: "other", location: "elsewhere" }]);
  try {
    await invalidateTasksWrite(
      client,
      {
        action: "updateTask",
        organizationId: "org",
        projectEntityId: "source",
        taskEntityId: taskId,
        title: "Renamed",
      },
      taskId,
    );
    expect(client.getQueryState(named)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("project deletion and task moves clear cached work and references without touching another organization", async () => {
  for (const action of ["deleteProject", "moveTask"] as const) {
    const client = new QueryClient();
    const keys = [
      queryKeys.project("org", "source"),
      queryKeys.project("org", "destination"),
      queryKeys.recordAttachments("org", taskId),
      queryKeys.taskSourceAttachments("org", "source", taskId),
      queryKeys.recordDiscussion("org", taskId),
      queryKeys.taskLocation("org", taskId),
      queryKeys.task("org", taskId),
      queryKeys.conversations("org"),
      queryKeys.conversationList("org", "discussion"),
      queryKeys.messages("org", "discussion"),
      queryKeys.related("org", taskId),
      queryKeys.activity("org", taskId),
      queryKeys.notifications("org"),
      [...queryKeys.messagePages("org"), "conversation", ["message"]],
      queryKeys.recordLabels("org", [taskId]),
      ...queryKeys.searches("org").map((key) => [...key, "private task"]),
    ];
    for (const key of keys) client.setQueryData(key, []);
    const foreign = [
      queryKeys.project("foreign", "project"),
      queryKeys.recordAttachments("foreign", taskId),
      queryKeys.taskSourceAttachments("foreign", "source", taskId),
      queryKeys.recordDiscussion("foreign", taskId),
    ];
    for (const key of foreign) client.setQueryData(key, { title: "Other organization" });
    try {
      await invalidateTasksWrite(
        client,
        {
          action,
          organizationId: "org",
          projectEntityId: "source",
          taskEntityId: taskId,
          destinationProjectEntityId: "destination",
          parentTaskEntityId: null,
        },
        taskId,
      );
      for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
      for (const key of foreign)
        expect(client.getQueryData(key)).toEqual({ title: "Other organization" });
    } finally {
      client.clear();
    }
  }
});

test("deleted and moved work keeps loaded histories of conversations known not to be discussions", async () => {
  for (const action of ["deleteProject", "deleteTask", "moveTask"] as const) {
    const client = new QueryClient();
    const list = queryKeys.conversationList("org");
    client.setQueryData(list, [
      { id: "channel", subjectEntityId: null, subject: null },
      {
        id: "discussion",
        subjectEntityId: taskId,
        subject: { entityId: taskId, location: "source" },
      },
    ]);
    const kept = [
      queryKeys.messages("org", "channel"),
      queryKeys.messages("org", "channel", "root"),
      queryKeys.messageReactions("org", "channel", "message"),
    ];
    const cleared = [
      list,
      queryKeys.messages("org", "discussion"),
      queryKeys.messages("org", "unlisted"),
      queryKeys.conversationLinks("org", "channel"),
      queryKeys.messageUnread("org"),
    ];
    for (const key of [...kept, ...cleared.slice(1)]) client.setQueryData(key, ["cached"]);
    try {
      await invalidateTasksWrite(
        client,
        {
          action,
          organizationId: "org",
          projectEntityId: "source",
          taskEntityId: taskId,
          destinationProjectEntityId: "destination",
          parentTaskEntityId: null,
        },
        taskId,
      );
      expect(kept.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(
        kept.map(() => false),
      );
      expect(kept.map((key) => client.getQueryData(key))).toEqual(kept.map(() => ["cached"]));
      expect(cleared.map((key) => client.getQueryData(key))).toEqual(cleared.map(() => undefined));
    } finally {
      client.clear();
    }
  }
});

test("task deletion preserves projects while removing its subtree and clearing private references", async () => {
  const client = new QueryClient();
  const projectKey = queryKeys.project("org", "source");
  const projectsKey = queryKeys.projects("org");
  const otherKey = queryKeys.project("org", "other");
  const foreignKey = queryKeys.project("foreign", "source");
  const task = (entityId: string, parentTaskEntityId: string | null) => ({
    entityId,
    parentTaskEntityId,
  });
  const detail = {
    project: { entityId: "source", name: "Keep visible" },
    tasks: [
      task("grandchild", "child"),
      task("child", taskId),
      task(taskId, null),
      task("keep", null),
    ],
    links: [
      { id: "deleted", source: { entityId: "child" }, target: { entityId: "keep" } },
      { id: "kept", source: { entityId: "keep" }, target: null },
    ],
  };
  const projects = [{ entityId: "source", name: "Keep visible" }];
  client.setQueryData(projectKey, detail);
  client.setQueryData(projectsKey, projects);
  client.setQueryData(otherKey, { title: "Other project" });
  client.setQueryData(foreignKey, { title: "Other organization" });
  const references = [
    queryKeys.recordAttachments("org", taskId),
    queryKeys.recordDiscussion("org", taskId),
    queryKeys.taskLocation("org", taskId),
    queryKeys.task("org", taskId),
    queryKeys.messages("org", "discussion"),
    queryKeys.related("org", taskId),
    queryKeys.activity("org", taskId),
    queryKeys.notifications("org"),
    ...queryKeys.searches("org").map((key) => [...key, "deleted task"]),
  ];
  for (const key of references) client.setQueryData(key, { title: "Deleted task" });
  const refetch = Promise.withResolvers<typeof detail>();
  const read = () => refetch.promise;
  const states: string[] = [];
  const unsubscribe = new QueryObserver(client, {
    queryKey: projectKey,
    queryFn: () => read(),
    staleTime: Infinity,
  }).subscribe((result) => states.push(result.status));
  try {
    const refresh = invalidateTasksWrite(
      client,
      {
        action: "deleteTask",
        organizationId: "org",
        projectEntityId: "source",
        taskEntityId: taskId,
      },
      taskId,
    );
    expect(client.getQueryData(projectKey)).toEqual({
      ...detail,
      tasks: [task("keep", null)],
      links: detail.links.slice(1),
    });
    expect(client.getQueryData(projectsKey)).toEqual(projects);
    expect(client.getQueryData(otherKey)).toEqual({ title: "Other project" });
    expect(client.getQueryState(projectKey)?.fetchStatus).toBe("fetching");
    expect(client.getQueryState(projectKey)?.isInvalidated).toBe(true);
    refetch.resolve({ ...detail, tasks: [task("keep", null)], links: detail.links.slice(1) });
    await refresh;
    for (const key of references) expect(client.getQueryData(key)).toBeUndefined();
    expect(states.length).toBeGreaterThan(0);
    expect(states.every((status) => status === "success")).toBe(true);
    expect(client.getQueryData(foreignKey)).toEqual({ title: "Other organization" });
    expect(client.getQueryState(foreignKey)?.isInvalidated).toBe(false);
  } finally {
    unsubscribe();
    client.clear();
  }
});

function mount(entries: Record<string, { key: QueryKey; data?: unknown }>) {
  const client = new QueryClient();
  const reads: Record<string, number> = {};
  const unsubscribes = Object.entries(entries).map(([name, { key, data = [] }]) => {
    reads[name] = 0;
    const read = async () => {
      reads[name]++;
      return data;
    };
    return new QueryObserver(client, {
      queryKey: key,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  return {
    client,
    reads,
    close: () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      client.clear();
    },
  };
}

test("sending a work reference refreshes its project discussions, not other conversations or work", async () => {
  const fixture = mount({
    conversations: { key: queryKeys.conversations("org") },
    channel: { key: queryKeys.messages("org", "conversation") },
    thread: { key: queryKeys.messages("org", "conversation", "root") },
    history: { key: [...queryKeys.messages("org", "conversation"), { before: "older" }] },
    otherConversation: { key: queryKeys.messages("org", "other") },
    page: { key: [...context, "message-pages", "conversation", ["message"]] },
    otherPage: { key: [...context, "message-pages", "other", ["other"]] },
    relatedTask: { key: [...context, "related", taskId] },
    relatedProject: { key: [...context, "related", "project"] },
    otherWork: { key: [...context, "related", "other"] },
    activity: { key: [...context, "activity", taskId] },
    otherActivity: { key: [...context, "activity", "other"] },
    project: { key: queryKeys.project("org", "project"), data: { tasks: [{ entityId: taskId }] } },
    catalog: { key: queryKeys.projects("org") },
    search: { key: [...context, "search", "term"] },
    searchPages: { key: [...context, "search-pages", "term"] },
    notifications: { key: [...context, "notifications"] },
    member: { key: queryKeys.organizationSummary("org") },
    otherWorkspace: { key: queryKeys.messages("other", "conversation") },
  });
  try {
    await invalidateSentMessage(
      fixture.client,
      "org",
      "conversation",
      `New discussion @[task:${taskId}]`,
    );
    expect(fixture.reads).toEqual({
      conversations: 0,
      channel: 0,
      thread: 0,
      history: 0,
      otherConversation: 0,
      page: 0,
      otherPage: 0,
      relatedTask: 1,
      relatedProject: 1,
      otherWork: 0,
      activity: 0,
      otherActivity: 0,
      project: 0,
      catalog: 0,
      search: 0,
      searchPages: 0,
      notifications: 0,
      member: 0,
      otherWorkspace: 0,
    });
  } finally {
    fixture.close();
  }
});

test("a sent message joins its loaded page through one read of newer messages", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  // SAFETY: history updates only read and append rows by ID, and read bodies for reference tokens.
  const rows = (...ids: string[]) => ids.map((id) => ({ id, body: "" }) as Message);
  let fullReads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    initialData: rows("first"),
    staleTime: Infinity,
    queryFn: async () => {
      fullReads++;
      return rows("first", "sent");
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const after: (string | undefined)[] = [];
  // SAFETY: history updates read only `data.afterMessageId` and the returned rows' IDs.
  const load = (async ({ data }: Parameters<typeof listMessages>[0]) => {
    after.push(data.afterMessageId);
    return rows("sent");
  }) as typeof listMessages;
  try {
    const location = { organizationId: "org", conversationId: "conversation" };
    await updateSentMessageHistory(client, location, { id: "sent" }, load);
    expect(observer.getCurrentResult().data?.map((row) => row.id)).toEqual(["first", "sent"]);
    expect(after).toEqual(["first"]);
    await updateSentMessageHistory(
      client,
      { ...location, threadId: "root" },
      { id: "reply" },
      load,
    );
    expect(after).toEqual(["first"]);
    expect(fullReads).toBe(0);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a sent row appends without a read only after the message that preceded it", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  // SAFETY: history updates only read and append rows by ID, and read bodies for reference tokens.
  const rows = (...ids: string[]) => ids.map((id) => ({ id, body: "" }) as Message);
  const observer = new QueryObserver(client, {
    ...options,
    initialData: rows("first"),
    staleTime: Infinity,
    queryFn: async () => rows("first"),
  });
  const unsubscribe = observer.subscribe(() => {});
  const after: (string | undefined)[] = [];
  // SAFETY: history updates read only `data.afterMessageId` and the returned rows' IDs.
  const load = (async ({ data }: Parameters<typeof listMessages>[0]) => {
    after.push(data.afterMessageId);
    return rows("missed", "third");
  }) as typeof listMessages;
  const sent = (id: string, previousMessageId: string) => ({
    ...rows(id)[0]!,
    previousMessageId,
  });
  try {
    const location = { organizationId: "org", conversationId: "conversation" };
    await updateSentMessageHistory(client, location, sent("second", "first"), load);
    expect(after).toEqual([]);
    expect(observer.getCurrentResult().data?.map((row) => row.id)).toEqual(["first", "second"]);
    // Another message sits between the page's newest row and this one, so the page reads it.
    await updateSentMessageHistory(client, location, sent("third", "missed"), load);
    expect(after).toEqual(["second"]);
    expect(observer.getCurrentResult().data?.map((row) => row.id)).toEqual([
      "first",
      "second",
      "missed",
      "third",
    ]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a message committed before the page's newest row is read with the latest page again", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  // SAFETY: history updates only read and append rows by ID, and read bodies for reference tokens.
  const rows = (...ids: string[]) => ids.map((id) => ({ id, body: "" }) as Message);
  const observer = new QueryObserver(client, {
    ...options,
    initialData: rows("first", "later"),
    staleTime: Infinity,
    queryFn: async () => rows("first", "early", "later"),
  });
  const unsubscribe = observer.subscribe(() => {});
  // "early" sorts before "later", so the read of messages after "later" does not return it.
  // SAFETY: history updates read only the returned rows' IDs.
  const load = (async () => []) as typeof listMessages;
  try {
    const location = { organizationId: "org", conversationId: "conversation" };
    await updateSentMessageHistory(client, location, { id: "early" }, load);
    expect(observer.getCurrentResult().data?.map((row) => row.id)).toEqual([
      "first",
      "early",
      "later",
    ]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a sent message that cannot join its page reads only that latest page again", async () => {
  const fixture = mount({
    latest: { key: messagesQueryOptions("org", "conversation").queryKey, data: [] },
    older: { key: [...queryKeys.messages("org", "conversation"), { before: "older" }] },
    thread: { key: queryKeys.messages("org", "conversation", "root") },
  });
  try {
    await updateSentMessageHistory(
      fixture.client,
      {
        organizationId: "org",
        conversationId: "conversation",
      },
      { id: "sent" },
    );
    expect(fixture.reads).toEqual({ latest: 1, older: 0, thread: 0 });
  } finally {
    fixture.close();
  }
});

test("local replies refresh cached root and reply target counts without realtime, within their conversation and workspace", async () => {
  const client = new QueryClient();
  const scopes = [
    ["org", "conversation", "root"],
    ["org", "conversation", "reply"],
    ["org", "other", "root"],
    ["foreign", "conversation", "root"],
  ] as const;
  let replyCount = 1;
  const reads = [0, 0, 0, 0];
  const snapshot = (messageId: string) => ({
    root: { id: "root", replyCount },
    message: { id: messageId, replyCount: messageId === "root" ? replyCount : 0 },
  });
  const observers = scopes.map(([organizationId, conversationId, messageId], index) => {
    const read = async () => {
      reads[index]++;
      return snapshot(messageId);
    };
    return new QueryObserver(client, {
      queryKey: [...queryKeys.messageTargets(organizationId, conversationId), messageId],
      initialData: snapshot(messageId),
      staleTime: Infinity,
      queryFn: () => read(),
    });
  });
  const unsubscribes = observers.map((observer) => observer.subscribe(() => {}));
  try {
    replyCount++;
    await invalidateSentMessage(client, "org", "conversation", "Another reply", "root");
    expect(observers.map((observer) => observer.getCurrentResult().data?.root.replyCount)).toEqual([
      2, 2, 1, 1,
    ]);
    expect(
      observers.map((observer) => observer.getCurrentResult().data?.message.replyCount),
    ).toEqual([2, 0, 1, 1]);
    expect(reads).toEqual([1, 1, 0, 0]);
  } finally {
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    client.clear();
  }
});

test("plain replies refresh only discussion feeds containing that thread, not record pages or other workspaces", async () => {
  const fixture = mount({
    linked: {
      key: [...context, "related", "task"],
      data: [{ conversationId: "conversation", messageId: "root", threadId: null }],
    },
    replyLink: {
      key: [...context, "related", "project"],
      data: [{ conversationId: "conversation", messageId: "reply", threadId: "root" }],
    },
    unrelated: {
      key: [...context, "related", "other"],
      data: [{ conversationId: "conversation", messageId: "different", threadId: null }],
    },
    unrelatedReply: {
      key: queryKeys.related("org", "unrelated"),
      data: [
        { conversationId: "conversation", messageId: "another-reply", threadId: "another-root" },
      ],
    },
    recordPages: {
      key: [...queryKeys.related("org", "other"), "links"],
      data: { pages: [{ items: [], nextCursor: null }], pageParams: [undefined] },
    },
    otherWorkspace: {
      key: queryKeys.related("other", "task"),
      data: [{ conversationId: "conversation", messageId: "reply", threadId: "root" }],
    },
  });
  try {
    await invalidateSentMessage(fixture.client, "org", "conversation", "Plain reply", "root");
    expect(fixture.reads).toEqual({
      linked: 1,
      replyLink: 1,
      unrelated: 0,
      unrelatedReply: 0,
      recordPages: 0,
      otherWorkspace: 0,
    });
    for (const key of [
      queryKeys.related("org", "unrelated"),
      [...queryKeys.related("org", "other"), "links"],
      queryKeys.related("other", "task"),
    ])
      expect(fixture.client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    fixture.close();
  }
});

test("task edits refresh the affected project, labels, activity and notifications", async () => {
  const fixture = mount({
    project: { key: queryKeys.project("org", "project"), data: { tasks: [{ entityId: taskId }] } },
    otherProject: { key: queryKeys.project("org", "other"), data: { tasks: [] } },
    catalog: { key: queryKeys.projects("org") },
    activity: { key: [...context, "activity", taskId] },
    otherActivity: { key: [...context, "activity", "other"] },
    labels: {
      key: [...context, "message-pages", "conversation", ["message"]],
      data: [{ links: [{ entityId: taskId }] }],
    },
    otherLabels: {
      key: [...context, "message-pages", "conversation", ["other"]],
      data: [{ links: [{ entityId: "other" }] }],
    },
    notifications: { key: [...context, "notifications"] },
    search: { key: [...context, "search", "term"] },
    messaging: {
      key: queryKeys.conversationList("org", "discussion"),
      data: [{ subject: { entityId: taskId, location: "project" } }],
    },
    ordinaryMessaging: { key: queryKeys.conversations("org"), data: [{ task: null }] },
  });
  try {
    await invalidateTasksWrite(
      fixture.client,
      {
        action: "updateTask",
        organizationId: "org",
        projectEntityId: "project",
        taskEntityId: taskId,
        title: "New title",
        description: "",
        status: "not_started",
        priority: "none",
        assigneeActorEntityId: null,
        dueDate: null,
      },
      taskId,
    );
    expect(fixture.reads).toEqual({
      project: 1,
      otherProject: 0,
      catalog: 0,
      activity: 1,
      otherActivity: 0,
      labels: 1,
      otherLabels: 0,
      notifications: 1,
      search: 0,
      messaging: 1,
      ordinaryMessaging: 0,
    });
  } finally {
    fixture.close();
  }
});

test("a link refreshes every cached project and task history", async () => {
  const fixture = mount({
    project: { key: queryKeys.project("org", "project"), data: { tasks: [{ entityId: taskId }] } },
    otherProject: { key: queryKeys.project("org", "other"), data: { tasks: [] } },
    catalog: { key: queryKeys.projects("org") },
    activity: { key: [...context, "activity", taskId] },
    otherActivity: { key: [...context, "activity", "other"] },
    notifications: { key: [...context, "notifications"] },
    foreign: { key: queryKeys.project("foreign", "project"), data: { tasks: [] } },
  });
  const target = { organizationId: "org", projectEntityId: "project", taskEntityId: taskId };
  const quiet = { catalog: 0, notifications: 0, foreign: 0 };
  try {
    await invalidateTasksWrite(
      fixture.client,
      { ...target, action: "addTaskLink", relation: "blocked_by", otherTaskEntityId: "other" },
      taskId,
    );
    expect(fixture.reads).toEqual({
      ...quiet,
      project: 1,
      otherProject: 1,
      activity: 1,
      otherActivity: 1,
    });
  } finally {
    fixture.close();
  }
});

test("task creation and project edits refresh their work and notifications, not CRM follow-ups or other work", async () => {
  const cases: { input: TasksWrite; id: string; read: Record<string, number> }[] = [
    {
      input: {
        action: "createTask",
        organizationId: "org",
        projectEntityId: "source",
        title: "New task",
      },
      id: taskId,
      read: { project: 1, catalog: 0, taskActivity: 1, projectActivity: 0 },
    },
    {
      input: {
        action: "updateProject",
        organizationId: "org",
        projectEntityId: "source",
        name: "Renamed",
        description: "",
      },
      id: "source",
      read: { project: 1, catalog: 1, taskActivity: 0, projectActivity: 0 },
    },
    {
      input: {
        action: "setProjectPicture",
        organizationId: "org",
        projectEntityId: "source",
        image: null,
      },
      id: "source",
      read: { project: 1, catalog: 1, taskActivity: 0, projectActivity: 0 },
    },
  ];
  for (const { input, id, read } of cases) {
    const fixture = mount({
      project: { key: queryKeys.project("org", "source"), data: { tasks: [] } },
      otherProject: { key: queryKeys.project("org", "other"), data: { tasks: [] } },
      catalog: { key: queryKeys.projects("org") },
      taskActivity: { key: queryKeys.activity("org", taskId) },
      projectActivity: { key: queryKeys.activity("org", "source") },
      followUps: { key: [...queryKeys.crm("org"), "follow-ups", "deal"] },
      notifications: { key: queryKeys.notifications("org") },
      pipeline: { key: queryKeys.crmPipeline("org") },
      search: { key: [...queryKeys.search("org"), "term"] },
      otherWorkspace: { key: queryKeys.project("other", "project"), data: { tasks: [] } },
    });
    try {
      await invalidateTasksWrite(fixture.client, input, id);
      expect(fixture.reads).toEqual({
        ...read,
        otherProject: 0,
        followUps: 0,
        notifications: 1,
        pipeline: 0,
        search: 0,
        otherWorkspace: 0,
      });
      expect(
        fixture.client.getQueryState([...queryKeys.search("org"), "term"])?.isInvalidated,
      ).toBe(true);
    } finally {
      fixture.close();
    }
  }
});

test("sharing a project resets discussions and refreshes its tasks' references like revoking", async () => {
  const fixture = mount({
    project: { key: queryKeys.project("org", "project"), data: { tasks: [{ entityId: taskId }] } },
    catalog: { key: queryKeys.projects("org") },
    related: { key: queryKeys.related("org", taskId) },
    otherRelated: { key: queryKeys.related("org", "other") },
    activity: { key: queryKeys.activity("org", taskId) },
  });
  const discussion = queryKeys.messages("org", "discussion");
  fixture.client.setQueryData(discussion, ["private"]);
  try {
    await invalidateTasksWrite(
      fixture.client,
      {
        action: "share",
        organizationId: "org",
        projectEntityId: "project",
        actorEntityId: "actor",
        level: "view",
      },
      "project",
    );
    expect(fixture.reads).toEqual({
      project: 1,
      catalog: 1,
      related: 1,
      otherRelated: 0,
      activity: 1,
    });
    expect(fixture.client.getQueryData(discussion)).toBeUndefined();
  } finally {
    fixture.close();
  }
});

test("removing a task link refreshes every project, history and backlink, not CRM follow-ups", async () => {
  const fixture = mount({
    otherProject: { key: queryKeys.project("org", "other"), data: { tasks: [] } },
    otherActivity: { key: queryKeys.activity("org", "other") },
    otherRelated: { key: queryKeys.related("org", "other") },
    followUps: { key: [...queryKeys.crm("org"), "follow-ups", "deal"] },
    catalog: { key: queryKeys.projects("org") },
    notifications: { key: queryKeys.notifications("org") },
  });
  try {
    await invalidateTasksWrite(
      fixture.client,
      {
        action: "removeTaskLink",
        organizationId: "org",
        projectEntityId: "project",
        taskEntityId: taskId,
        linkId: "00000000-0000-4000-8000-000000000002",
      },
      taskId,
    );
    expect(fixture.reads).toEqual({
      otherProject: 1,
      otherActivity: 1,
      otherRelated: 1,
      followUps: 0,
      catalog: 0,
      notifications: 0,
    });
  } finally {
    fixture.close();
  }
});

test("deleted and moved work also refreshes CRM follow-ups, not CRM timelines or the pipeline", async () => {
  for (const action of ["deleteProject", "deleteTask", "moveTask"] as const) {
    const fixture = mount({
      followUps: {
        key: [...queryKeys.crm("org"), "follow-ups", "deal"],
        data: { tasks: [{ entityId: taskId, projectEntityId: "source" }] },
      },
      timeline: { key: [...queryKeys.crm("org"), "timeline", "deal"] },
      pipeline: { key: queryKeys.crmPipeline("org") },
    });
    try {
      await invalidateTasksWrite(
        fixture.client,
        {
          action,
          organizationId: "org",
          projectEntityId: "source",
          taskEntityId: taskId,
          destinationProjectEntityId: "destination",
          parentTaskEntityId: null,
        },
        taskId,
      );
      expect(fixture.reads).toEqual({ followUps: 1, timeline: 0, pipeline: 0 });
    } finally {
      fixture.close();
    }
  }
});

test("task writes read only the views their write can change", async () => {
  const project = { organizationId: "org", projectEntityId: "source" };
  const task = { ...project, taskEntityId: taskId };
  const notices = ["notificationGroups", "notificationEvents", "notificationUnread"];
  const labels = ["taskLabels", "projectLabels"];
  const discussions = ["taskDiscussions", "projectDiscussions"];
  const references = ["projectRelated", "taskRelated", "projectActivity", "taskActivity"];
  const cleared = [
    "project",
    "catalog",
    "taskLocation",
    "taskRead",
    "taskAttachments",
    ...references,
    ...labels,
    ...discussions,
    ...notices,
  ];
  const cases: [TasksWrite, string, string[]][] = [
    [{ action: "createProject", organizationId: "org", name: "New" }, "new", ["catalog"]],
    [
      { ...project, action: "updateProject", name: "Renamed", description: "" },
      "source",
      // Task labels show the project's name; task discussions show only its ID.
      ["project", "catalog", ...labels, "projectDiscussions", ...notices],
    ],
    [
      { ...project, action: "setProjectPicture", image: null },
      "source",
      ["project", "catalog", ...notices],
    ],
    [{ ...project, action: "createTask", title: "New" }, "new", ["project", ...notices]],
    [
      { ...task, action: "updateTask", title: "New title" },
      taskId,
      ["project", "taskActivity", "taskLabels", "taskDiscussions", "followUps", ...notices],
    ],
    [
      { ...task, action: "updateTask", description: "New description" },
      taskId,
      [
        "project",
        "taskRead",
        "taskActivity",
        "taskLabels",
        "taskDiscussions",
        "followUps",
        ...notices,
      ],
    ],
    [
      { ...task, action: "addTaskLink", relation: "blocks", otherTaskEntityId: "other" },
      taskId,
      ["project", ...references],
    ],
    [
      { ...task, action: "removeTaskLink", linkId: "00000000-0000-4000-8000-000000000002" },
      taskId,
      ["project", ...references],
    ],
    [
      { ...project, action: "archiveProject" },
      "source",
      // Archiving changes whether labels can be removed and discussions accept posts.
      [
        "project",
        "catalog",
        "taskLocation",
        "taskRead",
        "projectRelated",
        "taskRelated",
        ...labels,
        ...discussions,
      ],
    ],
    [
      { ...task, action: "archiveTask" },
      taskId,
      [
        "project",
        "projectRelated",
        "taskRelated",
        "taskActivity",
        "taskLabels",
        "taskDiscussions",
        ...notices,
      ],
    ],
    [
      { ...project, action: "revoke", actorEntityId: "actor" },
      "source",
      ["project", "catalog", ...references, ...labels, ...discussions, ...notices],
    ],
    [{ ...task, action: "deleteTask" }, taskId, [...cleared, "followUps"]],
    [
      {
        ...task,
        action: "moveTask",
        destinationProjectEntityId: "other",
        parentTaskEntityId: null,
      },
      taskId,
      [...cleared, "followUps"],
    ],
    [{ ...project, action: "deleteProject" }, "source", [...cleared, "followUps"]],
  ];
  for (const [input, id, read] of cases) {
    const fixture = mount({
      project: {
        key: queryKeys.project("org", "source"),
        data: { tasks: [{ entityId: taskId }], archivedParents: [], archivedCount: 0, links: [] },
      },
      catalog: { key: queryKeys.projects("org") },
      taskLocation: { key: queryKeys.taskLocation("org", taskId) },
      taskRead: { key: queryKeys.task("org", taskId) },
      taskAttachments: { key: queryKeys.recordAttachments("org", taskId) },
      projectRelated: { key: queryKeys.related("org", "source") },
      taskRelated: { key: queryKeys.related("org", taskId) },
      projectActivity: { key: queryKeys.activity("org", "source") },
      taskActivity: { key: queryKeys.activity("org", taskId) },
      taskLabels: {
        key: [...queryKeys.messagePages("org"), "conversation", ["task"]],
        data: [{ links: [{ entityId: taskId, location: "source" }] }],
      },
      projectLabels: {
        key: [...queryKeys.messagePages("org"), "conversation", ["project"]],
        data: [{ links: [{ entityId: "source", location: null }] }],
      },
      taskDiscussions: {
        key: queryKeys.conversationList("org"),
        data: [{ subject: { entityId: taskId, location: "source" } }],
      },
      projectDiscussions: {
        key: queryKeys.conversationList("org", "selected"),
        data: [{ subject: { entityId: "source", location: null } }],
      },
      followUps: {
        key: [...queryKeys.crm("org"), "follow-ups", "deal"],
        data: { tasks: [{ entityId: taskId, projectEntityId: "source" }] },
      },
      otherFollowUps: {
        key: [...queryKeys.crm("org"), "follow-ups", "company"],
        data: { tasks: [{ entityId: "elsewhere", projectEntityId: "elsewhere" }] },
      },
      crmTimeline: { key: [...queryKeys.crm("org"), "timeline", "deal", "all", null] },
      crmPipeline: { key: queryKeys.crmPipeline("org") },
      notificationGroups: { key: [...queryKeys.notificationGroupLists("org"), "all"] },
      notificationEvents: { key: queryKeys.notificationEvents("org", "group") },
      notificationUnread: { key: queryKeys.notificationUnread("org") },
    });
    try {
      await invalidateTasksWrite(fixture.client, input, id);
      const refetched = Object.keys(fixture.reads).filter((name) => fixture.reads[name]);
      expect({ action: input.action, refetched }).toEqual({
        action: input.action,
        refetched: Object.keys(fixture.reads).filter((name) => read.includes(name)),
      });
      expect(Object.values(fixture.reads).every((count) => count <= 1)).toBe(true);
    } finally {
      fixture.close();
    }
  }
});

test("a sent message does not reread the sender's unread counts", async () => {
  const fixture = mount({
    unread: { key: queryKeys.messageUnread("org") },
    links: { key: queryKeys.conversationLinks("org", "conversation") },
  });
  try {
    for (const threadId of [undefined, "root"])
      await invalidateSentMessage(fixture.client, "org", "conversation", "Hello", threadId);
    expect(fixture.reads).toEqual({ unread: 0, links: 2 });
  } finally {
    fixture.close();
  }
});

test("a blocked search does not block a local mutation or erase stale-only invalidation when it finishes", async () => {
  const client = new QueryClient();
  const initial = Promise.withResolvers<string[]>();
  const key = [...context, "search", "term"];
  let reads = 0;
  const read = () => {
    reads++;
    return initial.promise;
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: () => read(),
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await invalidateTargets(client, searchTargets("org"));
    expect(client.getQueryState(key)?.fetchStatus).toBe("fetching");
    initial.resolve(["old result"]);
    await advanceTimersAsync(0);
    expect(reads).toBe(1);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryData(key)).toEqual(["old result"]);
  } finally {
    initial.resolve([]);
    unsubscribe();
    client.clear();
  }
});

test("project permission writes refresh child capabilities and references", async () => {
  const fixture = mount({
    project: { key: queryKeys.project("org", "project"), data: { tasks: [{ entityId: taskId }] } },
    catalog: { key: queryKeys.projects("org") },
    labels: {
      key: [...context, "message-pages", "conversation", ["message"]],
      data: [{ links: [{ entityId: taskId }] }],
    },
    otherLabels: {
      key: [...context, "message-pages", "conversation", ["other"]],
      data: [{ links: [{ entityId: "other" }] }],
    },
    related: { key: [...context, "related", taskId] },
    projectRelated: { key: [...context, "related", "project"] },
    otherRelated: { key: [...context, "related", "other"] },
    activity: { key: [...context, "activity", taskId] },
    notifications: { key: [...context, "notifications"] },
  });
  try {
    await invalidateTasksWrite(
      fixture.client,
      {
        action: "revoke",
        organizationId: "org",
        projectEntityId: "project",
        actorEntityId: "actor",
      },
      "project",
    );
    expect(fixture.reads).toEqual({
      project: 1,
      catalog: 1,
      labels: 1,
      otherLabels: 0,
      related: 1,
      projectRelated: 1,
      otherRelated: 0,
      activity: 1,
      notifications: 1,
    });
  } finally {
    fixture.close();
  }
});

test("removing a conversation drops its history and refreshes lists, discussions, task history and alerts", async () => {
  const fixture = mount({
    conversations: { key: queryKeys.conversations("org") },
    managed: { key: queryKeys.managedConversations("org") },
    otherConversation: { key: queryKeys.messages("org", "other") },
    otherPage: { key: [...context, "message-pages", "other", ["other"]] },
    related: { key: [...context, "related", taskId] },
    activity: { key: [...context, "activity", taskId] },
    notifications: { key: [...context, "notifications"] },
    otherWorkspace: { key: queryKeys.conversations("other") },
  });
  const removed = [
    queryKeys.messages("org", "conversation"),
    queryKeys.messages("org", "conversation", "root"),
    [...context, "message-pages", "conversation", ["message"]],
    [...queryKeys.messageTargets("org", "conversation"), "message"],
  ];
  for (const key of removed) fixture.client.setQueryData(key, ["private"]);
  try {
    await invalidateRemovedConversation(fixture.client, "org", "conversation");
    expect(removed.map((key) => fixture.client.getQueryData(key))).toEqual(
      removed.map(() => undefined),
    );
    expect(fixture.reads).toEqual({
      conversations: 1,
      managed: 1,
      otherConversation: 0,
      otherPage: 0,
      related: 1,
      activity: 1,
      notifications: 1,
      otherWorkspace: 0,
    });
  } finally {
    fixture.close();
  }
});

test("removing a conversation restarts only feed loads that started before the removal settled", async () => {
  const client = new QueryClient();
  const pending = (): PromiseWithResolvers<string[]>[] => [];
  const reads = { before: pending(), after: pending() };
  const load = (name: keyof typeof reads) =>
    new QueryObserver(client, {
      queryKey: queryKeys.related("org", name),
      staleTime: Infinity,
      retry: false,
      queryFn: () => {
        const read = Promise.withResolvers<string[]>();
        reads[name].push(read);
        return read.promise;
      },
    }).subscribe(() => {});
  const stops = [load("before")];
  const settled = firstLoadsInFlight(client);
  // Navigation after the removal mounts another feed.
  stops.push(load("after"));
  try {
    const refresh = invalidateRemovedConversation(client, "org", "conversation", settled);
    expect({ before: reads.before.length, after: reads.after.length }).toEqual({
      before: 2,
      after: 1,
    });
    reads.before[1]!.resolve(["after removal"]);
    reads.before[0]!.resolve(["before removal"]);
    reads.after[0]!.resolve(["after removal"]);
    await refresh;
    expect(client.getQueryData(queryKeys.related("org", "before"))).toEqual(["after removal"]);
    expect(client.getQueryData(queryKeys.related("org", "after"))).toEqual(["after removal"]);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("a removed conversation leaves the sidebar list before navigation, and other lists stay", () => {
  const client = new QueryClient();
  const list = queryKeys.conversationList("org");
  const other = queryKeys.conversationList("other");
  client.setQueryData(list, [{ id: "conversation" }, { id: "next" }]);
  client.setQueryData(other, [{ id: "conversation" }]);
  forgetRemovedConversation(client, "org", "conversation");
  expect(client.getQueryData(list)).toEqual([{ id: "next" }]);
  expect(client.getQueryData(other)).toEqual([{ id: "conversation" }]);
});

test("adding members refreshes conversations and that conversation's messages, not other messaging data", async () => {
  const fixture = mount({
    conversations: { key: queryKeys.conversations("org") },
    channel: { key: queryKeys.messages("org", "conversation") },
    thread: { key: queryKeys.messages("org", "conversation", "root") },
    otherConversation: { key: queryKeys.messages("org", "other") },
    agents: { key: [...queryKeys.messaging("org"), "available-agents"] },
    otherWorkspace: { key: queryKeys.conversations("other") },
  });
  try {
    await invalidateAddedMembers(fixture.client, "org", "conversation");
    expect(fixture.reads).toEqual({
      conversations: 1,
      channel: 1,
      thread: 1,
      otherConversation: 0,
      agents: 0,
      otherWorkspace: 0,
    });
  } finally {
    fixture.close();
  }
});
