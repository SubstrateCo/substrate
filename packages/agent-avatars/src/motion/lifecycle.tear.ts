import { AvatarController } from "./controller.ts";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "poke" | "advance" | "hide"; now: number };
const env = { lastActivity: 0, look: null };

const avatar = host<AvatarController, Action, boolean, string>({
  open: () =>
    new AvatarController(
      7,
      {
        body: "blob",
        eyes: "round",
        mood: "waiting",
        ambient: "subtle",
        world: "floor",
        sleepAfter: 0,
        drowsyFor: 0,
        speaking: false,
        level: null,
      },
      0,
    ),
  act(controller, { op, now }) {
    if (op === "poke") controller.poke(0, 0, now);
    const displayed = controller.frame(now, env);
    if (op !== "hide") return true;
    controller.pause(now);
    controller.poke(0, 0, now + 100);
    return Bun.deepEquals(controller.frame(now + 1000, env), displayed);
  },
  observe: (controller) => controller.currentMood,
});

export default test<Action, undefined, { avatar: typeof avatar }>({
  id: "avatar-resume",
  maxSteps: 10,
  hosts: { avatar },
  choices({ step }) {
    const now = step * 1100;
    return [
      choice<Action>({ op: "advance", now }),
      choice<Action>({ op: "poke", now }),
      choice<Action>({ op: "hide", now }),
    ];
  },
  act(w, action) {
    w.hosts.avatar.send(action);
  },
  reply(_w, _sent, same) {
    assert(same, "resume-preserves-displayed-frame");
  },
});
