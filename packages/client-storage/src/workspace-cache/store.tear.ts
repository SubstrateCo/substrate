import { openTestCache } from "./test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "put"; key: string } | { op: "remove"; key: string } | { op: "clear" };
type App = Awaited<ReturnType<typeof openTestCache>>;

async function apply(app: App, action: Action) {
  if (action.op === "put")
    await app.store.put(action.key, "org", "messaging", { etag: action.key, body: action.key });
  else if (action.op === "remove") await app.store.remove(action.key);
  else await app.store.clear("org");
}

async function round(app: App, actions: readonly Action[]) {
  await Promise.all(actions.map((action) => apply(app, action)));
  for (const key of ["a", "b"]) {
    // The API queues calls in invocation order, including calls in the same tick.
    const last = actions.findLast((action) => action.op === "clear" || action.key === key);
    if (!last) continue;
    const value = await app.store.get(key);
    assert((value !== undefined) === (last.op === "put"), "last-mutation-visible");
  }
  return actions.map(() => null);
}

const cache = host({
  open: openTestCache,
  async act(app: App, action: Action) {
    await round(app, [action]);
    return null;
  },
  round,
  async observe(app: App) {
    const values = await Promise.all(["a", "b"].map((key) => app.store.get(key)));
    const stats = await app.store.stats("org");
    return { values, stats };
  },
  close: (app: App) => app.cleanup(),
});

export default test<Action, Record<string, never>, { cache: typeof cache }>({
  id: "workspace-cache-transactions",
  maxSteps: 10,
  concurrency: 2,
  hosts: { cache },
  state: () => ({}),
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "put", key: "a" }, 2),
      choice<Action>({ op: "put", key: "b" }, 2),
      choice<Action>({ op: "remove", key: "a" }),
      choice<Action>({ op: "clear" }),
    ];
  },
  act(w, action) {
    w.hosts.cache.send(action);
  },
  check(w) {
    const { values, stats } = w.snapshots.cache;
    let expected = 0;
    values.forEach((value, index) => {
      if (!value) return;
      const key = ["a", "b"][index]!;
      assert(value.etag === key && value.body === key, "response-integrity");
      expected += Buffer.byteLength(key + "org" + "messaging" + key + key) + 128;
    });
    assert(stats.messaging === expected && stats.projects === 0, "stats-match-responses");
  },
});
