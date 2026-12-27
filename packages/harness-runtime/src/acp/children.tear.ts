import { SessionChildren } from "./children.ts";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Action = "parent" | "nested" | "next";
const sessions = host<Action[][], Action, null, boolean>({
  open: () => [[]],
  act(turns, action) {
    if (action === "next") turns.push([]);
    else turns.at(-1)!.push(action);
    return null;
  },
  observe(turns) {
    const children = new SessionChildren();
    children.open("root");
    let owned = false;
    for (const turn of turns) {
      owned = Effect.runSync(
        children.run(
          "root",
          Effect.sync(() => {
            for (const event of turn) {
              if (event === "parent") children.associate("root", "parent");
              else children.associate("parent", "child");
            }
            return children.root("child") === "root";
          }),
        ),
      );
    }
    return owned;
  },
});

export default test<Action, { parent: boolean; child: boolean }, { sessions: typeof sessions }>({
  id: "acp-child-ownership",
  hosts: { sessions },
  maxSteps: 10,
  state: () => ({ parent: false, child: false }),
  choices: () => [choice<Action>("parent"), choice<Action>("nested"), choice<Action>("next")],
  act(w, action) {
    w.hosts.sessions.send(action);
    if (action === "next") w.state.parent = w.state.child = false;
    if (action === "parent") w.state.parent = true;
    if (action === "nested" && w.state.parent) w.state.child = true;
  },
  check(w) {
    assert(w.snapshots.sessions === w.state.child, "parent-must-rejoin-before-nested-child");
  },
});
