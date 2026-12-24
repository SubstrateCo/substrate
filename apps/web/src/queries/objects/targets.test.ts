import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { testChange, testRealtimeCache } from "../realtime/test-support";
import { queryAt } from "../test-support";
import { fieldAvailabilityOptions } from "./availability";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const scope = { organizationId: "org", userId: "user", objectKey: "task" } as const;
const key = (input: Parameters<typeof fieldAvailabilityOptions>[0]) =>
  fieldAvailabilityOptions(input).queryKey;

test("field availability refreshes mounted project fields and layout, then workspace changes reach every task scope", async () => {
  const client = new QueryClient();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const project = { ...scope, projectEntityId: "A" };
  const old = {
    objectKey: "task" as const,
    schemaVersion: 1,
    fields: [{ id: "priority", operations: ["read" as const] }],
  };
  const fresh = { ...old, schemaVersion: 2, fields: [] };
  client.setQueryData(key(project), old);
  const observer = new QueryObserver(client, {
    ...fieldAvailabilityOptions(project),
    staleTime: Infinity,
    queryFn: async () => fresh,
  });
  const unsubscribe = observer.subscribe(() => {});
  const affected = [
    queryKeys.attentionFocus("user", "org"),
    queryKeys.taskConfiguration("org", "a"),
    queryKeys.project("org", "a"),
    queryKeys.taskInspector("org", "a"),
  ];
  const workspace = [
    key(scope),
    queryKeys.attention("user"),
    [...queryKeys.responsible("org"), "tasks"],
    queryKeys.search("org"),
    key({ ...scope, projectEntityId: "b" }),
    queryKeys.taskConfiguration("org", "b"),
    queryKeys.project("org", "b"),
  ];
  const untouched = [
    key({ ...project, organizationId: "other" }),
    key({ ...project, userId: "other" }),
    key({ ...scope, objectKey: "project" }),
    queryKeys.attention("other"),
    [...queryKeys.responsible("other"), "tasks"],
    queryKeys.search("other"),
    queryKeys.attentionFocus("user", "other"),
  ];
  for (const queryKey of [...affected, ...workspace, ...untouched])
    client.setQueryData(queryKey, {});
  try {
    expect(observer.getCurrentResult().data).toEqual(old);
    await cache.receive(
      testChange({ domain: "records", availabilityObject: "task", projectId: "a" }),
    );
    await advanceTimersAsync(25);
    expect(observer.getCurrentResult().data).toEqual(fresh);
    for (const queryKey of affected)
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    for (const queryKey of [...workspace, ...untouched])
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
    await cache.receive(testChange({ domain: "records", availabilityObject: "task" }));
    await advanceTimersAsync(25);
    for (const queryKey of workspace)
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
    for (const queryKey of untouched)
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
  } finally {
    unsubscribe();
    cache.dispose();
    client.clear();
  }
});

test.each(["contact", "company", "contact_interaction", "project"] as const)(
  "field availability refreshes only the affected %s catalog",
  async (objectKey) => {
    const client = new QueryClient();
    const cache = testRealtimeCache(client, { batchMs: 5 });
    const objects = ["contact", "company", "contact_interaction", "task", "project"] as const;
    const other = key({ ...scope, objectKey, userId: "other" });
    const history = [...queryKeys.contactInteractions("org"), "contact-id"];
    client.setQueryData(history, []);
    queryAt(client, other, { objectKey, schemaVersion: 1, fields: [] });
    for (const object of objects)
      queryAt(client, key({ ...scope, objectKey: object }), {
        objectKey: object,
        schemaVersion: 1,
        fields: [],
      });
    try {
      await cache.receive(testChange({ domain: "records", availabilityObject: objectKey }));
      await advanceTimersAsync(25);
      expect(client.getQueryState(other)?.isInvalidated).toBe(false);
      expect(client.getQueryState(history)?.isInvalidated).toBe(
        objectKey === "contact_interaction",
      );
      for (const object of objects)
        expect(client.getQueryState(key({ ...scope, objectKey: object }))?.isInvalidated).toBe(
          object === objectKey,
        );
    } finally {
      cache.dispose();
      client.clear();
    }
  },
);
