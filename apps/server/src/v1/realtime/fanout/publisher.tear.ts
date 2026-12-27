import { testEnvironment } from "../../../../scripts/test-environment";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Effect, Exit, Scope } from "effect";

Object.assign(process.env, testEnvironment);
const { createOutboxFinisher } = await import("./publisher");

type Action = "finish" | "flush";

function open() {
  const scope = Effect.runSync(Scope.make());
  const queued: string[] = [];
  const deleted: string[] = [];
  const finisher = Effect.runSync(
    createOutboxFinisher(async (ids) => {
      deleted.push(...ids);
    }, 60_000).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  return { scope, queued, deleted, finisher };
}

const outbox = host({
  open,
  close: ({ scope }: ReturnType<typeof open>) => Effect.runPromise(Scope.close(scope, Exit.void)),
  observe: ({ queued }: ReturnType<typeof open>) => queued.length,
  async act({ queued, deleted, finisher }: ReturnType<typeof open>, action: Action) {
    if (action === "finish") {
      const id = String(queued.length);
      queued.push(id);
      finisher.finish(id);
      return true;
    }
    await Effect.runPromise(finisher.flush);
    return Bun.deepEquals(deleted, queued);
  },
});

export default test<Action, undefined, { outbox: typeof outbox }>({
  id: "outbox-flush",
  hosts: { outbox },
  maxSteps: 16,
  choices: () => [choice<Action>("finish"), choice<Action>("flush")],
  act(w, action) {
    w.hosts.outbox.send(action);
  },
  reply(_w, _sent, result) {
    assert(result === true, "Each flush must cover all prior IDs exactly once");
  },
});
