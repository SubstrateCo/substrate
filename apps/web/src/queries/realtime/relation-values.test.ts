import type { RelationValues } from "@substrate/contracts/objects/relations";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { relationValuesOptions } from "../objects/relation-values";
import { relatedRecordsOptions } from "../records/related";
import { testChange, testRealtimeCache } from "./test-support";
import { expect, test, vi } from "bun:test";

test("a mounted reader refreshes outgoing values, backlinks and lookups once per remote change", async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const cache = testRealtimeCache(client, { batchMs: 5 });
  const stops: (() => void)[] = [];
  const reads: string[] = [];
  let ids = ["old"];
  let score = 1;
  const options = (entityId: string) =>
    relationValuesOptions({
      organizationId: "org",
      userId: "user",
      objectKey: "company",
      entityId,
    });
  const source = options("source");
  for (const id of ["source", "unrelated"]) {
    const observer = new QueryObserver(client, {
      ...options(id),
      queryFn: async (): Promise<RelationValues> => {
        reads.push(id);
        const targets = id === "source" ? ids : ["other"];
        return {
          version: 1,
          schemaVersion: 1,
          fields: [],
          values: {
            work: targets.map((entityId) => ({ entityId, entityType: "project", title: entityId })),
            lookup: {
              type: "lookup",
              values: targets.map((target) => (target === "new" ? score : 0)),
            },
          },
        };
      },
    });
    stops.push(observer.subscribe(() => {}));
  }
  for (const id of ["old", "new", "other"]) {
    const observer = new QueryObserver(client, {
      queryKey: relatedRecordsOptions("org", id, "links").queryKey,
      queryFn: async () => {
        reads.push(id);
        return ids.includes(id) ? ["source"] : [];
      },
    });
    stops.push(observer.subscribe(() => {}));
  }
  const change = async (entityId: string, aspect: "detail" | "related") =>
    cache.receive(
      testChange({
        domain: "records",
        entityType: entityId === "source" ? "company" : "project",
        entityId,
        aspects: [aspect],
      }),
    );
  try {
    await advanceTimersAsync(1);
    for (const next of [["new", "old"], ["old", "new"], ["new"], []]) {
      reads.length = 0;
      const affected = new Set([...ids, ...next]);
      ids = next;
      await change("source", "detail");
      await change("source", "related");
      for (const id of affected) await change(id, "related");
      await advanceTimersAsync(25);
      expect(reads.sort()).toEqual(["source", ...affected].sort());
      expect(client.getQueryData(source.queryKey)?.values.lookup).toEqual({
        type: "lookup",
        values: ids.map((id) => (id === "new" ? score : 0)),
      });
      reads.length = 0;
      score++;
      await change("new", "detail");
      await advanceTimersAsync(25);
      expect(reads).toEqual(ids.includes("new") ? ["source"] : []);
      expect(client.getQueryData(source.queryKey)?.values.lookup).toEqual({
        type: "lookup",
        values: ids.map((id) => (id === "new" ? score : 0)),
      });
    }
    reads.length = 0;
    ids = Array.from({ length: 100 }, (_, i) => `record-${i}`);
    await change("source", "detail");
    await advanceTimersAsync(25);
    expect(reads).toEqual(["source"]);
    expect(client.getQueryData(source.queryKey)?.values.work).toHaveLength(100);
  } finally {
    for (const stop of stops) stop();
    cache.dispose();
    client.clear();
    vi.useRealTimers();
  }
});
