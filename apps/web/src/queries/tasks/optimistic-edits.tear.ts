import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createOptimisticHolds } from "../realtime/refresh/optimistic-holds";
import { createRefresh, everything } from "../realtime/refresh/refresh";
import { taskUpdateOptions } from "./mutations";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Field = "title" | "description";
type Action = { op: "edit" | "reject"; field: Field } | { op: "reconcile" };
const projectId = "project-1";
const taskId = "task-1";
const project = queryKeys.project("org", projectId);
const inspector = queryKeys.taskInspector("org", projectId, taskId);
const task = queryKeys.task("org", taskId);

function open() {
  const client = new QueryClient();
  const summary = { tasks: [{ entityId: taskId, title: "old" }], links: [] };
  const detail = { description: "old" };
  function mount<T>(queryKey: readonly unknown[], initialData: T) {
    return new QueryObserver(client, {
      queryKey,
      initialData,
      staleTime: Infinity,
      queryFn: async () => initialData,
    }).subscribe(() => {});
  }
  const stops = [mount(project, summary), mount(inspector, summary), mount(task, detail)];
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
  const pending = new Map<Field, () => Promise<{ id: string } | void>>();
  const rejected = new Error("Rejected");
  async function act(action: Action) {
    if (action.op === "reconcile") {
      await refresh([everything], {
        cancelled: () => false,
        detach: (work) => detached.push(Effect.runPromise(work)),
      });
    } else if (action.op === "reject") {
      await pending.get(action.field)!();
      pending.delete(action.field);
    } else {
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<never>();
      const update = new MutationObserver(client, {
        ...taskUpdateOptions(client, "org", projectId),
        mutationFn: () => {
          started.resolve();
          return response.promise;
        },
      });
      const done = update.mutate({ taskEntityId: taskId, [action.field]: "new" }).catch((error) => {
        if (error !== rejected) throw error;
      });
      await Promise.race([started.promise, done]);
      pending.set(action.field, () => {
        response.reject(rejected);
        return done;
      });
    }
    if (!pending.size) await Promise.all(detached.splice(0));
    return null;
  }
  return {
    act,
    observe: () => ({
      title: pending.has("title"),
      description: pending.has("description"),
      projectTitle: client.getQueryData<typeof summary>(project)?.tasks[0]?.title,
      inspectorTitle: client.getQueryData<typeof summary>(inspector)?.tasks[0]?.title,
      taskDescription: client.getQueryData<typeof detail>(task)?.description,
    }),
    async close() {
      for (const reject of pending.values()) await reject();
      holds.releaseAll();
      await Promise.all(detached);
      for (const stop of stops) stop();
      client.clear();
    },
  };
}

// Keep requests open across steps so Tear can choose either settlement order.
const renderer = host({
  open,
  act: (app: ReturnType<typeof open>, action: Action) => app.act(action),
  observe: (app: ReturnType<typeof open>) => app.observe(),
  close: (app: ReturnType<typeof open>) => app.close(),
});

export default test<Action, Record<string, never>, { renderer: typeof renderer }>({
  id: "task-optimistic-edits",
  maxSteps: 10,
  hosts: { renderer },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const { title, description } = w.snapshots.renderer;
    return [
      choice<Action>({ op: title ? "reject" : "edit", field: "title" }),
      choice<Action>({ op: description ? "reject" : "edit", field: "description" }),
      choice<Action>({ op: "reconcile" }),
    ];
  },
  act(w, action) {
    w.hosts.renderer.send(action);
  },
  check(w) {
    const view = w.snapshots.renderer;
    const title = view.title ? "new" : "old";
    expect(view.projectTitle, "project-reflects-pending-title").toEqual(title);
    expect(view.inspectorTitle, "inspector-reflects-pending-title").toEqual(title);
    expect(view.taskDescription, "detail-reflects-pending-description").toEqual(
      view.description ? "new" : "old",
    );
  },
});
