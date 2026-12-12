import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { createOptimisticHolds } from "../realtime/refresh/optimistic-holds";
import { createRefresh } from "../realtime/refresh/refresh";
import { domainTargets } from "../targets";
import { taskUpdateOptions } from "./mutations";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "edit" } | { op: "ack"; description: string };
const key = queryKeys.task("org", "task");

function open() {
  const client = new QueryClient();
  const connection = realtimeHealth.open("org");
  connection.update({ socket: "connected", health: "fresh" });
  let server = "original";
  const readTask = async () => ({ description: server });
  const stop = new QueryObserver(client, {
    queryKey: key,
    initialData: { description: server },
    staleTime: Infinity,
    queryFn: readTask,
  }).subscribe(() => {});
  const holds = createOptimisticHolds(client);
  let tick = 0;
  const refresh = createRefresh({
    queryClient: client,
    userId: "user",
    fetchStarts: new WeakMap(),
    holds,
    tick: () => ++tick,
  });
  const detached: Promise<unknown>[] = [];
  const pending = new Map<string, () => Promise<void>>();
  let sequence = 0;
  async function act(action: Action) {
    if (action.op === "edit") {
      const description = `edit-${++sequence}`;
      const committed = Promise.withResolvers<void>();
      const response = Promise.withResolvers<void>();
      const update = new MutationObserver(client, {
        ...taskUpdateOptions(client, "org", "project"),
        mutationFn: async (input) => {
          server = input.description!;
          committed.resolve();
          await response.promise;
          return { id: "task" };
        },
      });
      const done = update.mutate({ taskEntityId: "task", description });
      await Promise.race([committed.promise, done]);
      pending.set(description, async () => {
        response.resolve();
        await done;
      });
      // Each commit's hint reaches the writer before its HTTP response.
      await refresh(
        domainTargets("tasks", "org", undefined, undefined, {
          projectId: "project",
          taskIds: ["task"],
        }),
        { cancelled: () => false, detach: (work) => detached.push(work) },
      );
    } else {
      await pending.get(action.description)!();
      pending.delete(action.description);
      if (!pending.size) await Promise.all(detached.splice(0));
    }
    return null;
  }
  return {
    act,
    observe: () => ({
      pending: [...pending.keys()],
      server,
      cached: client.getQueryData<{ description: string }>(key)?.description,
    }),
    async close() {
      for (const ack of pending.values()) await ack();
      holds.releaseAll();
      await Promise.all(detached);
      connection.close();
      stop();
      client.clear();
    },
  };
}

const renderer = host({
  open,
  act: (app: ReturnType<typeof open>, action: Action) => app.act(action),
  observe: (app: ReturnType<typeof open>) => app.observe(),
  close: (app: ReturnType<typeof open>) => app.close(),
});

// Keep up to two successful requests open across steps, with independent response order.
export default test<Action, Record<string, never>, { renderer: typeof renderer }>({
  id: "task-successful-edits",
  maxSteps: 10,
  hosts: { renderer },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const { pending } = w.snapshots.renderer;
    const actions = pending.map((description) => choice<Action>({ op: "ack", description }));
    if (pending.length < 2) actions.push(choice<Action>({ op: "edit" }));
    return actions;
  },
  act(w, action) {
    w.hosts.renderer.send(action);
  },
  check(w) {
    const { pending, cached, server } = w.snapshots.renderer;
    if (!pending.length) expect(cached, "settled-description-matches-server").toEqual(server);
  },
});
