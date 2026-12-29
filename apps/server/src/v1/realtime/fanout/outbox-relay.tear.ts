import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectClock } from "../../../shared/test-support";
import { createOutboxRelay } from "./outbox-relay";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Action = "enqueue" | "fail" | "recover" | "advance";

async function open() {
  let idle = Effect.void;
  const clock = await effectClock(0, () => idle);
  const pending = new Map<string, number>();
  const published: string[] = [];
  const finished: string[] = [];
  const state = { offline: false, count: 0 };
  const relay = await clock.run(
    createOutboxRelay({
      claim: async () => {
        const due = [...pending].filter(([, at]) => at <= clock.now());
        return due.map(([id]) => {
          pending.set(id, clock.now() + 5_000);
          const audience = realtimeKeys.organization("org");
          return { id, retryMs: 5_000, changes: [{ id, audience, domain: "tasks" as const }] };
        });
      },
      send: async (message) => {
        if (state.offline) throw new Error("offline");
        published.push(JSON.parse(message)[0].id);
      },
      finish: (id) => {
        pending.delete(id);
        finished.push(id);
      },
      reportFailure: () => {},
    }),
  );
  idle = relay.idle;
  await clock.run(idle);
  return { state, clock, pending, published, finished, relay };
}

type Fixture = Awaited<ReturnType<typeof open>>;
const relay = host({
  open,
  close: ({ clock }: Fixture) => clock.stop(),
  observe: ({ pending }: Fixture) => pending.size,
  async act({ state, clock, pending, published, finished, relay }: Fixture, action: Action) {
    if (action === "enqueue") pending.set(String(++state.count), clock.now());
    if (action === "fail") state.offline = true;
    if (action === "recover") state.offline = false;
    if (action === "advance") await clock.advance(5_000);
    else await clock.run(relay.trigger);
    return (
      Bun.deepEquals(published, finished) &&
      new Set(finished).size + pending.size === state.count &&
      (state.offline || [...pending.values()].every((at) => at > clock.now()))
    );
  },
});

export default test<Action, undefined, { relay: typeof relay }>({
  id: "outbox-relay-recovery",
  hosts: { relay },
  maxSteps: 12,
  choices: () => [
    choice<Action>("enqueue", 3),
    choice<Action>("fail"),
    choice<Action>("recover"),
    choice<Action>("advance", 2),
  ],
  act(w, action) {
    w.hosts.relay.send(action);
  },
  reply(_w, _sent, result) {
    assert(result === true, "Only published rows finish and recovered relays drain due leases");
  },
});
