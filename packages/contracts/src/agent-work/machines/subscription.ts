import { defineMachine } from "../../state-machine.ts";
import { subscriptionStatuses } from "../subscriptions.ts";

export const subscriptionMachine = defineMachine({
  states: subscriptionStatuses,
  terminal: [],
  events: {
    /** The owner or the agent paused it, or the server did because its turns stayed silent. */
    pause: { from: ["active"], to: "paused" },
    resume: { from: ["paused"], to: "active" },
  },
});
