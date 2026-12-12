import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import { refreshWorkspaceCache } from "./workspace-cache";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "change" | "repair" | "disconnect" | "start" | "deliver" };
const key = queryKeys.project("org", "project");
const other = queryKeys.messages("org", "chat");

function open() {
  const client = new QueryClient();
  const state = { revision: 1, offline: false, reads: 0 };
  let delayed: Promise<number> | undefined;
  client.setQueryData(other, "message");
  async function readProject() {
    state.reads++;
    if (delayed) {
      const response = delayed;
      delayed = undefined;
      return response;
    }
    if (state.offline) throw new Error("Disconnected");
    return state.revision;
  }
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: readProject,
  });
  const stop = observer.subscribe(() => {});
  function start(response: Promise<number>) {
    delayed = response;
    return observer.refetch();
  }
  return { client, state, stop, start };
}

type App = ReturnType<typeof open> & {
  pending?: { deliver: () => void; finished: Promise<unknown>; retired: boolean };
};

const renderer = host({
  open,
  async act(app: App, action: Action) {
    const { client, state } = app;
    const previous = client.getQueryData(key);
    if (action.op === "change") state.revision++;
    else if (action.op === "start") {
      const response = Promise.withResolvers<number>();
      const at = state.revision;
      app.pending = {
        deliver: () => response.resolve(at),
        retired: false,
        finished: app.start(response.promise),
      };
    } else if (action.op === "deliver") {
      const pending = app.pending!;
      pending.deliver();
      await pending.finished;
      if (pending.retired)
        assert(client.getQueryData(key) === previous, "late-page-cannot-replace-repair");
      app.pending = undefined;
    } else {
      const reads = state.reads;
      state.offline = action.op === "disconnect";
      const success = await refreshWorkspaceCache(client, "org", "projects").then(
        () => true,
        () => false,
      );
      if (app.pending) app.pending.retired = true;
      assert(success !== state.offline, "repair-reports-failure");
      assert(state.reads === reads + 1, "one-mounted-repair-read");
      assert(
        client.getQueryData(key) === (success ? state.revision : previous),
        "latest-or-last-usable",
      );
      state.offline = false;
    }
    assert(client.getQueryData(other) === "message", "unrelated-history-stays-warm");
    return null;
  },
  observe: (app: App) => ({ pending: !!app.pending }),
  async close(app: App) {
    app.pending?.deliver();
    await app.pending?.finished;
    app.stop();
    app.client.clear();
  },
});

export default test<Action, Record<string, never>, { renderer: typeof renderer }>({
  id: "workspace-repair",
  maxSteps: 10,
  hosts: { renderer },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    return [
      choice<Action>({ op: "change" }),
      choice<Action>({ op: "repair" }),
      choice<Action>({ op: "disconnect" }),
      choice<Action>({ op: w.snapshots.renderer.pending ? "deliver" : "start" }),
    ];
  },
  act(w, action) {
    w.hosts.renderer.send(action);
  },
});
