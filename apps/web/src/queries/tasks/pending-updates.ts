import type { TasksWrite } from "@substrate/contracts/tasks/input";

import { hashKey, type QueryClient, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";

type Update = Extract<TasksWrite, { action: "updateTask" }>;
type Edit = { input: Update; status: "pending" | "failed" | "saved" };
type Layer = { current: object | undefined; render: () => object };
type Batch = { edits: Edit[]; layers: Map<string, Layer> };

const projects = new WeakMap<QueryClient, Map<string, Batch>>();

/** Replay surviving edits in submission order, never in HTTP response order. */
export function beginTaskUpdate(client: QueryClient, input: Update) {
  const key = hashKey(queryKeys.project(input.organizationId, input.projectEntityId));
  const active = projects.get(client) ?? new Map<string, Batch>();
  projects.set(client, active);
  const batch: Batch = active.get(key) ?? { edits: [], layers: new Map<string, Layer>() };
  active.set(key, batch);
  const edit: Edit = { input, status: "pending" };
  batch.edits.push(edit);
  function patch<T extends object>(queryKey: QueryKey, apply: (data: T, input: Update) => T) {
    const data = client.getQueryData<T>(queryKey);
    if (data === undefined) return;
    const hash = hashKey(queryKey);
    let layer = batch.layers.get(hash);
    // A reset or independent read supersedes our snapshot. Never restore it.
    if (!layer || layer.current !== data) {
      const start = batch.edits.length - 1;
      const base = data;
      layer = {
        current: data,
        render: () => {
          let next: T = base;
          for (const item of batch.edits.slice(start))
            if (item.status !== "failed") next = apply(next, item.input);
          return next;
        },
      };
      batch.layers.set(hash, layer);
    }
    layer.current = client.setQueryData<T>(queryKey, apply(data, input));
  }
  function settle(failed: boolean) {
    edit.status = failed ? "failed" : "saved";
    if (failed) {
      for (const [hash, layer] of batch.layers) {
        const query = client.getQueryCache().get(hash);
        if (query && query.state.data === layer.current)
          layer.current = client.setQueryData<object>(query.queryKey, layer.render());
      }
    }
    if (batch.edits.some((item) => item.status === "pending")) return;
    active.delete(key);
    batch.layers.clear();
    return batch.edits.map((item) => item.input);
  }
  return { patch, settle };
}
