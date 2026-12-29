import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";
import { createOptimisticHolds } from "../realtime/refresh/optimistic-holds";
import { createRefresh } from "../realtime/refresh/refresh";
import { domainTargets } from "../targets";
import { taskUpdateOptions } from "./mutations";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Action = { op: "edit"; rejected?: boolean } | { op: "ack"; description: string };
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
  const pending = new Map<string, () => Promise<{ id: string } | void>>();
  let sequence = 0;
  async function act(action: Action) {
    if (action.op === "edit") {
      const description = `edit-${++sequence}`;
      const received = Promise.withResolvers<void>();
      const rejection = new Error("Edit rejected");
      const response = Promise.withResolvers<void>();
      const update = new MutationObserver(client, {
        ...taskUpdateOptions(client, "org", "project"),
        mutationFn: async (input) => {
          if (!action.rejected) server = input.description!;
          received.resolve();
          await response.promise;
          if (action.rejected) throw rejection;
          return { id: "task" };
        },
      });
      const done = update.mutate({ taskEntityId: "task", description }).catch((error) => {
        if (error !== rejection) throw error;
      });
      await Promise.race([received.promise, done]);
      pending.set(description, () => {
        response.resolve();
        return done;
      });
      if (action.rejected) return null;
      // Each commit's hint reaches the writer before its HTTP response.
      await refresh(
        domainTargets("tasks", "org", undefined, undefined, {
          projectId: "project",
          taskIds: ["task"],
        }),
        { cancelled: () => false, detach: (work) => detached.push(Effect.runPromise(work)) },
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

// Delay replies independently, including rejections between successful edits of the same field.
export default test<Action, Record<string, never>, { renderer: typeof renderer }>({
  id: "task-successful-edits",
  maxSteps: 10,
  hosts: { renderer },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const { pending } = w.snapshots.renderer;
    const actions = pending.map((description) => choice<Action>({ op: "ack", description }));
    if (pending.length < 3)
      actions.push(choice<Action>({ op: "edit" }), choice<Action>({ op: "edit", rejected: true }));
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
