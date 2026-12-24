import { realtimeTaskLimit, type RealtimeEvent } from "@substrate/contracts/realtime";
import { compactProjectLink } from "@substrate/contracts/tasks/links";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { hashKey, MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { testRealtimeCache } from "../realtime/test-support";
import { invalidateTasksWrite, taskUpdateOptions } from "./mutations";
import type { ProjectData, ProjectTask, TaskRead } from "./project-patch";
import type { mutateTasks } from "@/api/tasks/requests";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const projectId = "01000000-0000-7000-8000-000000000000";
const alice = "0a000000-0000-4000-8000-000000000000";
const id = (index: number) => `02000000-0000-7000-8000-${String(index).padStart(12, "0")}`;

function task(index: number, fields: Partial<ProjectTask> = {}): ProjectTask {
  return {
    entityId: id(index),
    projectEntityId: projectId,
    parentTaskEntityId: null,
    title: `Prepare the quarterly review item ${index}`,
    status: "not_started",
    priority: "none",
    assigneeActorEntityId: alice,
    dueDate: "2026-12-01",
    ...fields,
  };
}

function detail(tasks: ProjectTask[]): ProjectData {
  return {
    project: {
      entityId: projectId,
      organizationId: "org",
      entityType: "project",
      audience: "private",
      taskLabels: [],
      name: "Launch",
      description: "",
      image: null,
      archivedAt: null,
      archivedByActorEntityId: null,
    },
    level: "owner",
    currentActorEntityId: alice,
    members: [],
    actors: [
      {
        entityId: alice,
        name: "Alice",
        image: null,
        avatar: null,
        provider: null,
        type: "human",
        assignable: true,
        email: null,
      },
    ],
    tasks,
    archivedParents: [],
    archivedCount: 0,
    links: [],
  };
}

const tasksHint = (taskIds?: string[]): RealtimeEvent => ({
  version: 1,
  type: "change",
  id: crypto.randomUUID(),
  organizationId: "org",
  domain: "tasks",
  projectId,
  ...(taskIds && { taskIds }),
});

const recordHint = (taskId: string): RealtimeEvent => ({
  version: 1,
  type: "change",
  id: crypto.randomUUID(),
  organizationId: "org",
  domain: "records",
  entityType: "task",
  entityId: taskId,
  location: projectId,
  aspects: ["detail", "activity"],
});

/** Full reads of the detail, the task IDs of each narrow read, and the bytes those returned. */
interface PatchReads {
  full: number;
  named: string[][];
  bytes: number;
}

/** A cached project of 100 tasks, the reads of its whole detail, and the reads of named tasks. */
function mounted(read: (ids: string[]) => TaskRead | Promise<TaskRead>, tasks = 100) {
  const client = new QueryClient();
  const cached = detail(Array.from({ length: tasks }, (_, index) => task(index)));
  const reads: PatchReads = {
    full: 0,
    named: [],
    bytes: 0,
  };
  const projectKey = queryKeys.project("org", projectId);
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    const started = event.type === "updated" && event.action.type === "fetch";
    if (started && event.query.queryHash === hashKey(projectKey)) reads.full++;
  });
  const observer = new QueryObserver(client, {
    queryKey: projectKey,
    initialData: cached,
    staleTime: Infinity,
    queryFn: ({ client: owner, queryKey }) => owner.getQueryData<ProjectData>(queryKey) ?? null,
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    loadProjectTasks: async ({ data }) => {
      reads.named.push(data.taskEntityIds);
      const result = await read(data.taskEntityIds);
      reads.bytes += JSON.stringify(result).length;
      return result;
    },
  });
  return {
    client,
    reads,
    cache,
    deactivate: stop,
    current: () => client.getQueryData<ProjectData>(queryKeys.project("org", projectId))!,
    close() {
      cache.dispose();
      stop();
      unsubscribe();
      client.clear();
    },
  };
}

for (const state of [
  "inactive",
  "disabled",
  "unmounted during batch",
  "disabled during batch",
] as const) {
  test(`inactive patch budget: a project ${state} sends no task read and refreshes on revisit`, async () => {
    const changed = task(7, { status: "in_progress" });
    const fixture = mounted(() => ({ tasks: [changed], links: [] }));
    const key = queryKeys.project("org", projectId);
    let disabledStop: (() => void) | undefined;
    let revisitStop: (() => void) | undefined;
    try {
      if (state === "inactive" || state === "disabled") fixture.deactivate();
      if (state === "disabled")
        disabledStop = new QueryObserver(fixture.client, {
          queryKey: key,
          enabled: false,
        }).subscribe(() => {});
      await fixture.cache.receive(tasksHint([changed.entityId]));
      if (state === "unmounted during batch") fixture.deactivate();
      if (state === "disabled during batch") {
        fixture.deactivate();
        disabledStop = new QueryObserver(fixture.client, {
          queryKey: key,
          enabled: false,
        }).subscribe(() => {});
      }
      await advanceTimersAsync(100);
      expect(fixture.reads.named).toHaveLength(0);
      expect(fixture.reads.full).toBe(0);
      expect(fixture.client.getQueryState(key)?.isInvalidated).toBe(true);
      const fresh = detail([changed]);
      revisitStop = new QueryObserver(fixture.client, {
        queryKey: key,
        staleTime: Infinity,
        queryFn: async () => fresh,
      }).subscribe(() => {});
      await advanceTimersAsync(1);
      expect(fixture.reads.full).toBe(1);
      expect(fixture.current()).toEqual(fresh);
    } finally {
      revisitStop?.();
      disabledStop?.();
      fixture.close();
    }
  });
}

test("inactive patch budget: revocation clears a project before its delayed patch can read", async () => {
  const fixture = mounted(() => ({ tasks: [task(7)], links: [] }));
  const key = queryKeys.project("org", projectId);
  try {
    await fixture.cache.receive(tasksHint([id(7)]));
    fixture.deactivate();
    await fixture.cache.forbidden();
    await advanceTimersAsync(100);
    expect(fixture.reads.named).toHaveLength(0);
    expect(fixture.reads.full).toBe(0);
    expect(fixture.client.getQueryState(key)).toBeUndefined();
  } finally {
    fixture.close();
  }
});

test("inactive patch budget: a project opened before the invalidation flush reads fresh data once", async () => {
  const changed = task(7, { status: "in_progress" });
  const fixture = mounted(() => ({ tasks: [changed], links: [] }));
  const key = queryKeys.project("org", projectId);
  let revisitStop: (() => void) | undefined;
  try {
    fixture.deactivate();
    await fixture.cache.receive(tasksHint([changed.entityId]));
    const fresh = detail([changed]);
    revisitStop = new QueryObserver(fixture.client, {
      queryKey: key,
      staleTime: Infinity,
      queryFn: async () => fresh,
    }).subscribe(() => {});
    await advanceTimersAsync(100);
    expect(fixture.reads.named).toHaveLength(0);
    expect(fixture.reads.full).toBe(1);
    expect(fixture.current()).toEqual(fresh);
  } finally {
    revisitStop?.();
    fixture.close();
  }
});

test("a task change patches the cached project from one read of that task, not the whole detail", async () => {
  const changed = task(7, { status: "in_progress" });
  const fixture = mounted(() => ({ tasks: [changed], links: [] }));
  try {
    await fixture.cache.receive(recordHint(changed.entityId));
    await fixture.cache.receive(tasksHint([changed.entityId]));
    await advanceTimersAsync(100);
    expect(fixture.reads.full).toBe(0);
    expect(fixture.reads.named).toEqual([[changed.entityId]]);
    expect(JSON.stringify(fixture.current()).length).toBeGreaterThan(20_000);
    expect(fixture.reads.bytes).toBeLessThan(1000);
    const tasks = fixture.current().tasks;
    expect(tasks).toHaveLength(100);
    expect(tasks.find((row) => row.entityId === changed.entityId)?.status).toBe("in_progress");
  } finally {
    fixture.close();
  }
});

test("a project refresh completed after a queued hint needs no additional task read", async () => {
  const changed = task(7, { title: "Refreshed title" });
  const fixture = mounted(() => ({ tasks: [changed], links: [] }));
  const key = queryKeys.project("org", projectId);
  try {
    await fixture.cache.receive(tasksHint([changed.entityId]));
    const fresh = detail(
      Array.from({ length: 100 }, (_, index) => (index === 7 ? changed : task(index))),
    );
    await fixture.client.query({
      queryKey: key,
      queryFn: async () => fresh,
      staleTime: 0,
    });
    await advanceTimersAsync(100);
    expect(fixture.current()).toEqual(fresh);
    expect(fixture.reads.full).toBe(1);
    expect(fixture.reads.named).toEqual([]);
    expect(fixture.reads.bytes).toBe(0);
  } finally {
    fixture.close();
  }
});

test("a cancelled project refresh cannot suppress a queued task update", async () => {
  const changed = task(7, { title: "Latest title" });
  const fixture = mounted(() => ({ tasks: [changed], links: [] }));
  const key = queryKeys.project("org", projectId);
  try {
    await fixture.cache.receive(tasksHint([changed.entityId]));
    const pending = fixture.client
      .query({
        queryKey: key,
        queryFn: async () => fixture.current(),
        staleTime: 0,
      })
      .catch(() => undefined);
    await fixture.client.cancelQueries({ queryKey: key });
    await pending;
    await advanceTimersAsync(100);
    expect(fixture.current().tasks.find((row) => row.entityId === changed.entityId)).toEqual(
      changed,
    );
    expect(fixture.reads.named).toEqual([[changed.entityId]]);
  } finally {
    fixture.close();
  }
});

for (const refresh of ["before the hint", "before the last hint"] as const) {
  test(`a project refresh ${refresh} cannot suppress the queued task read`, async () => {
    const changed = task(7, { title: "Latest title" });
    const fixture = mounted(() => ({ tasks: [changed], links: [] }));
    const key = queryKeys.project("org", projectId);
    try {
      if (refresh === "before the last hint")
        await fixture.cache.receive(tasksHint([changed.entityId]));
      await fixture.client.query({
        queryKey: key,
        queryFn: async () => detail(Array.from({ length: 100 }, (_, index) => task(index))),
        staleTime: 0,
      });
      await fixture.cache.receive(tasksHint([changed.entityId]));
      await advanceTimersAsync(100);
      expect(fixture.current().tasks.find((row) => row.entityId === changed.entityId)).toEqual(
        changed,
      );
      expect(fixture.reads.full).toBe(1);
      expect(fixture.reads.named).toEqual([[changed.entityId]]);
    } finally {
      fixture.close();
    }
  });
}

test("hints for several tasks of one project share one read, and links that touch them are replaced", async () => {
  const link = {
    id: "03000000-0000-7000-8000-000000000001",
    kind: "blocks" as const,
    source: {
      entityId: id(1),
      title: "1",
      status: "completed" as const,
      projectEntityId: projectId,
      projectName: "Launch",
    },
    target: {
      entityId: id(2),
      title: "2",
      status: "not_started" as const,
      projectEntityId: projectId,
      projectName: "Launch",
    },
    blocking: false,
  };
  const fixture = mounted((ids) => ({
    tasks: ids.map((taskId) => ({
      ...task(Number(taskId.slice(-3))),
      status: "completed" as const,
    })),
    links: [
      compactProjectLink(link, projectId),
      compactProjectLink({ ...link, id: "added" }, projectId),
    ],
  }));
  const untouched = {
    ...link,
    id: "untouched",
    source: { ...link.source, entityId: id(8) },
    target: { ...link.target, entityId: id(9) },
  };
  try {
    fixture.client.setQueryData<ProjectData>(queryKeys.project("org", projectId), (data) => ({
      ...data!,
      links: [untouched, { ...link, id: "removed" }, { ...link, blocking: true }],
    }));
    await fixture.cache.receive(tasksHint([id(1)]));
    await fixture.cache.receive(tasksHint([id(2)]));
    await advanceTimersAsync(100);
    expect(fixture.reads.full).toBe(0);
    expect(fixture.reads.named).toEqual([[id(1), id(2)]]);
    expect(fixture.current().links).toEqual([untouched, link, { ...link, id: "added" }]);
  } finally {
    fixture.close();
  }
});

test("coalesced task hints beyond the narrow-read limit read the project once without a task request", async () => {
  const fixture = mounted(() => ({ tasks: [], links: [] }));
  try {
    for (let index = 0; index <= realtimeTaskLimit; index++)
      await fixture.cache.receive(tasksHint([id(index)]));
    await advanceTimersAsync(200);
    expect(fixture.reads.full).toBe(1);
    expect(fixture.reads.named).toEqual([]);
  } finally {
    fixture.close();
  }
});

test("an archived task leaves the open list and stays as the label of its open subtask", async () => {
  const parent = task(1, { archivedAt: "2026-12-01T00:00:00.000Z" });
  const fixture = mounted(() => ({ tasks: [parent], links: [] }), 3);
  try {
    fixture.client.setQueryData<ProjectData>(queryKeys.project("org", projectId), (data) => ({
      ...data!,
      tasks: [task(0), task(1), task(2, { parentTaskEntityId: id(1) })],
    }));
    await fixture.cache.receive(tasksHint([id(1)]));
    await advanceTimersAsync(100);
    expect(fixture.reads.full).toBe(0);
    expect(fixture.current().tasks.map((row) => row.entityId)).toEqual([id(0), id(2)]);
    expect(fixture.current().archivedParents).toEqual([
      { entityId: id(1), title: parent.title, archivedAt: parent.archivedAt! },
    ]);
  } finally {
    fixture.close();
  }
});

for (const [name, setup] of [
  ["the task is gone from the project", { read: () => ({ tasks: [], links: [] }) }],
  [
    "an open subtask names an unknown parent",
    {
      read: () => ({
        tasks: [task(3, { parentTaskEntityId: id(101) })],
        links: [],
      }),
    },
  ],
  [
    "the new assignee is not among the project's actors",
    {
      read: () => ({
        tasks: [task(3, { assigneeActorEntityId: "0b000000-0000-4000-8000-000000000000" })],
        links: [],
      }),
    },
  ],
  ["the read fails", { read: () => Promise.reject(new Error("offline")) }],
  ["the hint names no tasks", { read: () => ({ tasks: [task(3)], links: [] }), noTasks: true }],
  [
    "the cached detail is already stale",
    { read: () => ({ tasks: [task(3)], links: [] }), stale: true },
  ],
  [
    "no open task would remain",
    {
      read: () => ({ tasks: [task(3, { archivedAt: "2026-12-01T00:00:00.000Z" })], links: [] }),
      tasks: 4,
    },
  ],
] as const satisfies [
  string,
  { read: () => TaskRead | Promise<TaskRead>; noTasks?: boolean; stale?: boolean; tasks?: number },
][]) {
  test(`a task hint reads the whole project when ${name}`, async () => {
    const fixture = mounted(setup.read, "tasks" in setup ? setup.tasks : 100);
    try {
      if ("tasks" in setup)
        fixture.client.setQueryData<ProjectData>(queryKeys.project("org", projectId), (data) => ({
          ...data!,
          tasks: [task(3)],
        }));
      if ("stale" in setup)
        await fixture.client.invalidateQueries({
          queryKey: queryKeys.project("org", projectId),
          refetchType: "none",
        });
      await fixture.cache.receive(tasksHint("noTasks" in setup ? undefined : [id(3)]));
      await advanceTimersAsync(200);
      expect(fixture.reads.full).toBe(1);
    } finally {
      fixture.close();
    }
  });
}

test("a task hint refreshes the project's archived list, which the patch does not cover", async () => {
  const fixture = mounted(() => ({ tasks: [task(3)], links: [] }));
  const archiveKey = queryKeys.projectArchivedTasks("org", projectId);
  let archiveReads = 0;
  const unsubscribe = fixture.client.getQueryCache().subscribe((event) => {
    const started = event.type === "updated" && event.action.type === "fetch";
    if (started && event.query.queryHash === hashKey(archiveKey)) archiveReads++;
  });
  const archive = new QueryObserver(fixture.client, {
    queryKey: archiveKey,
    initialData: { pages: [], pageParams: [] },
    staleTime: Infinity,
    queryFn: async () => ({ pages: [], pageParams: [] }),
  });
  const stop = archive.subscribe(() => {});
  try {
    await fixture.cache.receive(tasksHint([id(3)]));
    await advanceTimersAsync(100);
    expect({ archiveReads, full: fixture.reads.full }).toEqual({ archiveReads: 1, full: 0 });
  } finally {
    stop();
    unsubscribe();
    fixture.close();
  }
});

/** A live connection for the workspace, so writes rely on their hints. */
function liveRealtime() {
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected", health: "fresh" });
  return connection;
}

for (const order of ["hint after the response", "hint before the response"] as const) {
  test(`while realtime is live, the writer's own task update reads only the task, through its echo (${order})`, async () => {
    const changed = task(7, { title: "Renamed" });
    const fixture = mounted(() => ({ tasks: [changed], links: [] }));
    const connection = liveRealtime();
    const response = Promise.withResolvers<void>();
    try {
      const update = new MutationObserver(fixture.client, {
        ...taskUpdateOptions(fixture.client, "org", projectId),
        mutationFn: async () => {
          await response.promise;
          // SAFETY: the update's settle step reads no result fields.
          return {} as Awaited<ReturnType<typeof mutateTasks>>;
        },
      }).mutate({ taskEntityId: changed.entityId, title: "Renamed" });
      const echo = async () => {
        await fixture.cache.receive(recordHint(changed.entityId));
        await fixture.cache.receive(tasksHint([changed.entityId]));
        await advanceTimersAsync(100);
      };
      if (order === "hint before the response") await echo();
      response.resolve();
      await update;
      await advanceTimersAsync(0);
      if (order === "hint after the response") await echo();
      expect(fixture.reads.full).toBe(0);
      expect(fixture.reads.named).toEqual([[changed.entityId]]);
      const shown = fixture.current().tasks.find((row) => row.entityId === changed.entityId);
      expect(shown?.title).toBe("Renamed");
    } finally {
      response.resolve();
      connection.close();
      fixture.close();
    }
  });
}

test("a task update from a form shows its input at once while realtime is live, and reads the project otherwise", async () => {
  const fixture = mounted(() => ({ tasks: [], links: [] }));
  const input = {
    action: "updateTask" as const,
    organizationId: "org",
    projectEntityId: projectId,
    taskEntityId: id(4),
    title: "From the form",
  };
  try {
    await invalidateTasksWrite(fixture.client, input, id(4), true);
    expect(fixture.reads.full).toBe(0);
    expect(fixture.current().tasks.find((row) => row.entityId === id(4))?.title).toBe(
      "From the form",
    );
    await invalidateTasksWrite(fixture.client, input, id(4), false);
    expect(fixture.reads.full).toBe(1);
  } finally {
    fixture.close();
  }
});

test("a failed task update reads the project back while realtime is live", async () => {
  const fixture = mounted(() => ({ tasks: [], links: [] }));
  const connection = liveRealtime();
  try {
    await new MutationObserver(fixture.client, {
      ...taskUpdateOptions(fixture.client, "org", projectId),
      mutationFn: () => Promise.reject(new Error("Rejected")),
    })
      .mutate({ taskEntityId: id(4), title: "Rejected" })
      .catch(() => {});
    await advanceTimersAsync(0);
    expect(fixture.reads.full).toBe(1);
    expect(fixture.current().tasks.find((row) => row.entityId === id(4))?.title).not.toBe(
      "Rejected",
    );
  } finally {
    connection.close();
    fixture.close();
  }
});
