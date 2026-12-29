import { createWakeWorker } from "./worker";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Action = { failure: "finish" | "publish" | "none"; index: number };

const worker = host({
  open: () => ({}),
  observe: () => null,
  async act(_, { failure, index }: Action) {
    const ids = ["first", "middle", "last"];
    const pending = new Set(ids);
    const sent: string[] = [];
    const failures: string[] = [];
    let claimed = false;
    await Effect.runPromise(
      createWakeWorker({
        async claim() {
          if (claimed) return { claimed: [], delay: null };
          claimed = true;
          return {
            claimed: ids.map((id) => ({
              id,
              itemId: id,
              channelId: id,
              attempt: 1,
              leaseUntil: "2026-01-01T00:05:00Z",
            })),
            delay: null,
          };
        },
        load: async ({ id }) => ({
          kind: "webhook",
          url: id,
          assistantId: id,
          secretCiphertext: "sealed",
          item: { id, reason: "mention", sourceRef: {}, createdAt: new Date(0) },
        }),
        build: async ({ id }) => ({ url: id, headers: {}, body: "" }),
        async send({ url }) {
          sent.push(url);
          return 200;
        },
        async finish({ id }) {
          if (id === ids[index] && failure === "finish") throw new Error("private");
          pending.delete(id);
          if (id === ids[index] && failure === "publish") throw new Error("private");
        },
        reportFailure: (message) => failures.push(message),
      }).pipe(
        Effect.flatMap((loop) => loop.idle),
        Effect.scoped,
      ),
    );
    return (
      Bun.deepEquals(sent.toSorted(), ids.toSorted()) &&
      Bun.deepEquals([...pending], failure === "finish" ? [ids[index]] : []) &&
      failures.length === (failure === "none" ? 0 : 1) &&
      !failures.join("").includes("private")
    );
  },
});

export default test<Action, undefined, { worker: typeof worker }>({
  id: "external-wake-completion",
  hosts: { worker },
  maxSteps: 3,
  choices: () =>
    (["finish", "publish", "none"] as const).flatMap((failure) =>
      [0, 1, 2].map((index) => choice<Action>({ failure, index })),
    ),
  act(w, action) {
    w.hosts.worker.send(action);
  },
  reply(_w, _sent, result) {
    assert(
      result === true,
      "One completion failure must not strand other leases or resend a success",
    );
  },
});
