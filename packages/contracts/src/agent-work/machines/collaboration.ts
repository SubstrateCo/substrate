import { defineMachine } from "../../state-machine.ts";

export const collaborationMachine = defineMachine({
  states: ["active", "stopped"],
  terminal: ["stopped"],
  events: {
    continue: { from: ["active"], to: "active" },
    stop: { from: ["active"], to: "stopped" },
  },
});
