import { createEventBus } from "./bus.ts";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Topic = "task" | "thread";
type Action = { op: "listen" | "emit"; topic: Topic } | { op: "dispose"; index: number };

function open() {
  const bus = createEventBus<Record<Topic, number>>();
  const registrations: { topic: Topic; active: boolean; dispose: () => void }[] = [];
  const received: [number, number][] = [];
  return { bus, registrations, received };
}

const dispatcher = host({
  open,
  async act({ bus, registrations, received }: ReturnType<typeof open>, action: Action) {
    if (action.op === "dispose") {
      const registration = registrations[action.index];
      if (!registration) return false;
      registration.active = false;
      registration.dispose();
    } else if (action.op === "listen") {
      const index = registrations.length;
      const dispose = bus.on(action.topic, async (value) => {
        received.push([index, value]);
      });
      registrations.push({ topic: action.topic, active: true, dispose });
    } else {
      received.length = 0;
      const expected = registrations.flatMap(({ topic, active }, index) =>
        active && topic === action.topic ? [[index, registrations.length]] : [],
      );
      await bus.emit(action.topic, registrations.length);
      return Bun.deepEquals(received, expected);
    }
    return true;
  },
  observe: ({ registrations }: ReturnType<typeof open>) => registrations.length,
});

export default test<Action, undefined, { dispatcher: typeof dispatcher }>({
  id: "event-listener-lifetime",
  maxSteps: 16,
  hosts: { dispatcher },
  choices({ snapshots }) {
    return [
      choice<Action>({ op: "listen", topic: "task" }),
      choice<Action>({ op: "listen", topic: "thread" }),
      choice<Action>({ op: "emit", topic: "task" }),
      choice<Action>({ op: "emit", topic: "thread" }),
      ...Array.from({ length: snapshots.dispatcher }, (_, index) =>
        choice<Action>({ op: "dispose", index }),
      ),
    ];
  },
  act(w, action) {
    w.hosts.dispatcher.send(action);
  },
  reply(_w, _sent, matches) {
    assert(matches, "only-active-matching-listeners-once-in-registration-order");
  },
});
