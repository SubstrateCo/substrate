import { realtimeTaskLimit } from "@substrate/contracts/realtime";

import type { Query, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { patchProjectTasks, type ProjectData } from "./project-patch";
import { getProjectTasks } from "@/api/tasks/requests";

interface Waiter {
  at: number;
  resolve: (applied: boolean) => void;
}

interface Pending {
  ids: Set<string>;
  waiters: Waiter[];
  timer: ReturnType<typeof setTimeout>;
}

/** Whether nothing read or wrote the query since `updates` writes, and nothing will. */
function unchangedSince(query: Query, updates: number | undefined) {
  const settled = query.state.fetchStatus === "idle" && !query.state.isInvalidated;
  return settled && query.state.dataUpdateCount === updates;
}

/** Whether an active project detail is loaded and settled, so a patch read is useful. */
export function canPatchProject(client: QueryClient, organizationId: string, projectId: string) {
  const query = client
    .getQueryCache()
    .find({ queryKey: queryKeys.project(organizationId, projectId), exact: true });
  return (
    !!query &&
    query.isActive() &&
    query.state.data !== undefined &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated
  );
}

/**
 * Patches cached project details from task hints instead of reading them whole. Hints for one
 * project that arrive within `delayMs` share one read of the tasks they name. A patch resolves
 * false when the caller must read the detail instead: the read failed, the detail changed in
 * another way while it ran, or the result needs the full read (see `patchProjectTasks`). It
 * resolves true when it applied, or when a read of the detail started after every hint it covers.
 */
export function createProjectPatcher({
  client,
  organizationId,
  delayMs,
  readStartedAfter,
  load = getProjectTasks,
}: {
  client: QueryClient;
  organizationId: string;
  delayMs: number;
  /** Whether a read of the query started after the hint at this clock tick. */
  readStartedAfter: (query: Query, at: number) => boolean;
  load?: typeof getProjectTasks;
}) {
  const pending = new Map<string, Pending>();

  async function run(projectId: string, ids: string[], waiters: Waiter[]) {
    const key = queryKeys.project(organizationId, projectId);
    const query = client.getQueryCache().find({ queryKey: key, exact: true });
    const updates = query?.state.dataUpdateCount;
    let applied = false;
    if (ids.length > realtimeTaskLimit || !canPatchProject(client, organizationId, projectId)) {
      for (const waiter of waiters) waiter.resolve(false);
      return;
    }
    const latest = Math.max(...waiters.map((waiter) => waiter.at));
    // A successful detail read during the batch delay already covers every queued hint.
    if (query?.state.status === "success" && readStartedAfter(query, latest)) {
      for (const waiter of waiters) waiter.resolve(true);
      return;
    }
    try {
      const read = await load({
        data: { organizationId, projectEntityId: projectId, taskEntityIds: ids },
      });
      const current = client.getQueryCache().find({ queryKey: key, exact: true });
      if (!current || current.state.data === undefined) applied = true;
      else if (readStartedAfter(current, latest)) applied = true;
      else if (current === query && unchangedSince(current, updates)) {
        const data = client.getQueryData<ProjectData>(key);
        const next = data && patchProjectTasks(data, ids, read);
        if (next) {
          client.setQueryData<ProjectData>(key, next);
          applied = true;
        }
      }
    } catch {
      applied = false;
    }
    for (const waiter of waiters) waiter.resolve(applied);
  }

  return {
    patch(projectId: string, taskIds: readonly string[], at: number) {
      return new Promise<boolean>((resolve) => {
        const open = pending.get(projectId);
        if (open) {
          for (const id of taskIds) open.ids.add(id);
          open.waiters.push({ at, resolve });
          return;
        }
        const next: Pending = {
          ids: new Set(taskIds),
          waiters: [{ at, resolve }],
          timer: setTimeout(() => {
            pending.delete(projectId);
            void run(projectId, [...next.ids], next.waiters);
          }, delayMs),
        };
        pending.set(projectId, next);
      });
    },
    dispose() {
      for (const { timer, waiters } of pending.values()) {
        clearTimeout(timer);
        for (const waiter of waiters) waiter.resolve(false);
      }
      pending.clear();
    },
  };
}
