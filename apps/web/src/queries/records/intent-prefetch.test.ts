import type { RecordLabel } from "@substrate/contracts/context/input";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient } from "@tanstack/react-query";

import { afterEach, beforeEach, expect, mock, test, vi } from "bun:test";

const reads: string[] = [];
const aborted: string[] = [];
const pending = new Map<string, () => void>();
const clients: QueryClient[] = [];
let hold = "";
let allowed = true;
let active = 0;
let peak = 0;

async function read<T>(name: string, signal: AbortSignal, result: T): Promise<T> {
  reads.push(name);
  active++;
  peak = Math.max(peak, active);
  try {
    if (hold === name || hold === "*") {
      await new Promise<void>((resolve, reject) => {
        pending.set(name, resolve);
        signal.addEventListener("abort", () => {
          aborted.push(name);
          reject(new Error("aborted"));
        });
      });
    }
    return result;
  } finally {
    active--;
  }
}

const contextApi = { ...(await import("@/api/context/links")) };
await mock.module("@/api/context/links", () => ({
  ...contextApi,
  getRecordLabels: ({ data, signal }: { data: { ids: string[] }; signal: AbortSignal }) =>
    read(
      "resolve",
      signal,
      allowed
        ? data.ids.map((id): RecordLabel => ({
            id,
            type: "task",
            title: id,
            location: "project",
            conversationId: null,
          }))
        : [],
    ),
}));
const tasksApi = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...tasksApi,
  getTaskInspector: ({ signal }: { signal: AbortSignal }) =>
    read("inspector", signal, { tasks: [{ entityId: "task" }], project: { entityId: "project" } }),
  getTask: ({ signal }: { signal: AbortSignal }) =>
    read("description", signal, { description: "Ready task" }),
}));

const { recordSheetPrefetch } = await import("./intent-prefetch");
const { prefetchNavigationIntent } = await import("../navigation/intent-prefetch");
const { recordLabelsOptions } = await import("../context/links");
const { taskQueryOptions } = await import("../tasks/options");
const { taskInspectorQueryOptions } = await import("../tasks/use-task-inspector");
const { navigationPrefetch } = await import("@/lib/navigation/intent-prefetch");
const { queryKeys } = await import("../keys");

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const client of clients) client.clear();
  clients.length = 0;
  reads.length = 0;
  aborted.length = 0;
  pending.clear();
  hold = "";
  allowed = true;
  active = 0;
  peak = 0;
  vi.useRealTimers();
});

function fixture(organizationId = "org") {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: false } },
  });
  clients.push(client);
  return {
    client,
    intent: prefetchNavigationIntent(client, organizationId, "record", "task"),
    async open() {
      const labels = await client.query(recordLabelsOptions(organizationId, ["task"]));
      const record = labels.find((label) => label.id === "task");
      if (!record?.location) return null;
      const [inspector, task] = await Promise.all([
        client.query(taskInspectorQueryOptions(client, organizationId, record.location, "task")),
        client.query(taskQueryOptions(organizationId, "task")),
      ]);
      return {
        taskId: inspector.tasks.find((task) => task.entityId === "task")?.entityId,
        description: task.description,
      };
    },
  };
}

test("sheet intent moves three required task reads before opening without increasing total reads", async () => {
  const cold = fixture();
  expect(await cold.open()).toEqual({ taskId: "task", description: "Ready task" });
  expect(reads).toEqual(["resolve", "inspector", "description"]);
  reads.length = 0;
  const warm = fixture();
  warm.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["resolve", "inspector", "description"]);
  warm.intent.commit();
  expect(await warm.open()).toEqual({ taskId: "task", description: "Ready task" });
  expect(reads).toEqual(["resolve", "inspector", "description"]);
  expect(peak).toBeLessThanOrEqual(2);
});

test("sweeping 100 record-sheet links below dwell starts zero resolver or detail reads", async () => {
  const f = fixture();
  for (let index = 0; index < 100; index++) {
    const intent = recordSheetPrefetch(f.client, "org", String(index));
    intent.enter();
    await advanceTimersAsync(20, 20);
    intent.leave();
  }
  await advanceTimersAsync(150);
  expect(reads).toEqual([]);
});

test("sheet intent reuses a loaded project's inspector data instead of requesting it again", async () => {
  const f = fixture();
  f.client.setQueryData(queryKeys.project("org", "project"), {
    project: { entityId: "project" },
    tasks: [{ entityId: "task" }],
  });
  f.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["resolve", "description"]);
  f.intent.commit();
  expect(await f.open()).toEqual({ taskId: "task", description: "Ready task" });
  expect(reads).toEqual(["resolve", "description"]);
});

test("sheet intent never follows an inaccessible resolver result into private detail", async () => {
  const f = fixture();
  allowed = false;
  f.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["resolve"]);
  expect(await f.open()).toBeNull();
  expect(reads).toEqual(["resolve"]);
});

test("leaving during resolution cancels the owned read and cannot start late detail reads", async () => {
  const f = fixture();
  hold = "resolve";
  f.intent.enter();
  await advanceTimersAsync(150);
  f.intent.dispose();
  pending.get("resolve")!();
  await advanceTimersAsync();
  expect(reads).toEqual(["resolve"]);
  expect(aborted).toEqual(["resolve"]);
});

test("leaving a task sheet intent cancels both detail reads within the shared two-read budget", async () => {
  const f = fixture();
  f.client.setQueryData(recordLabelsOptions("org", ["task"]).queryKey, [
    { id: "task", type: "task", location: "project", title: "Task", conversationId: null },
  ]);
  hold = "*";
  f.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["inspector", "description"]);
  expect(peak).toBe(2);
  f.intent.leave();
  await advanceTimersAsync();
  expect(aborted).toEqual(["inspector", "description"]);
});

test("sheet and ordinary navigation intents cannot start more than two speculative reads together", async () => {
  const f = fixture();
  hold = "*";
  const other = navigationPrefetch(f.client)({
    queryKey: ["other"],
    queryFn: ({ signal }) => read("other", signal, "Other record"),
  });
  other.enter();
  f.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["other", "resolve"]);
  hold = "inspector";
  pending.get("resolve")!();
  await advanceTimersAsync(10);
  expect(peak).toBe(2);
  expect(reads).toEqual(["other", "resolve", "inspector"]);
  f.intent.dispose();
  other.dispose();
});

test("click adoption protects both task reads when duplicate sheet links unmount", async () => {
  const f = fixture();
  const duplicate = recordSheetPrefetch(f.client, "org", "task");
  f.client.setQueryData(recordLabelsOptions("org", ["task"]).queryKey, [
    { id: "task", type: "task", location: "project", title: "Task", conversationId: null },
  ]);
  hold = "*";
  f.intent.enter();
  duplicate.enter();
  await advanceTimersAsync(150);
  f.intent.commit();
  duplicate.dispose();
  await advanceTimersAsync(5_000);
  expect(aborted).toEqual([]);
  pending.get("inspector")!();
  pending.get("description")!();
  expect(await f.open()).toEqual({ taskId: "task", description: "Ready task" });
  expect(reads).toEqual(["inspector", "description"]);
});

test("an invalidated resolver rechecks access instead of following its cached task location", async () => {
  const f = fixture();
  f.intent.enter();
  await advanceTimersAsync(150);
  f.intent.leave();
  allowed = false;
  await f.client.invalidateQueries({ queryKey: recordLabelsOptions("org", ["task"]).queryKey });
  f.intent.enter();
  await advanceTimersAsync(150);
  expect(reads).toEqual(["resolve", "inspector", "description", "resolve"]);
  expect(await f.open()).toBeNull();
});
