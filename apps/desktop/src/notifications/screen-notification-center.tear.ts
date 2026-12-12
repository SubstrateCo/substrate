import { createScreenNotificationCenter } from "./screen-notification-center.ts";
import { manualClock } from "./test-support.ts";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

type Action = { op: "post" | "sleep" | "open" };

function open() {
  // Wall time can advance while the desktop event loop has not delivered timers.
  const wall = manualClock(0);
  const timers = manualClock(0);
  const center = createScreenNotificationCenter({
    clock: {
      now: () => wall.now(),
      setTimeout: (callback, delay) => timers.setTimeout(callback, delay),
    },
    sink: { show() {}, hide() {}, emit() {} },
  });
  center.register("meeting", {
    open(card) {
      expect(Date.parse(card.expiresAt) > wall.now(), "only-open-unexpired-cards").toEqual(true);
    },
  });
  return { center, wall };
}

const notifications = host<ReturnType<typeof open>, Action, null, string[]>({
  open,
  async act({ center, wall }, { op }) {
    if (op === "sleep") wall.advance(60_000);
    if (op === "open") await center.act("meeting", "open");
    if (op === "post") {
      const at = (ms: number) => new Date(wall.now() + ms).toISOString();
      center.post({
        id: "meeting",
        kind: "meeting",
        priority: "normal",
        createdAt: at(0),
        expiresAt: at(60_000),
        actions: ["open"],
        payload: {
          title: "Standup",
          startsAt: at(1000),
          endsAt: at(60_000),
          calendarName: "Work",
          color: null,
          phase: "upcoming",
          joinable: false,
        },
      });
    }
    return null;
  },
  observe: ({ center }) => center.list().map((card) => card.id),
});

export default test<Action, undefined, { notifications: typeof notifications }>({
  id: "notification-expiry",
  hosts: { notifications },
  maxSteps: 10,
  concurrency: 2,
  choices: () => [
    choice<Action>({ op: "post" }),
    choice<Action>({ op: "sleep" }),
    choice<Action>({ op: "open" }),
  ],
  act(w, action) {
    w.hosts.notifications.send(action);
  },
});
