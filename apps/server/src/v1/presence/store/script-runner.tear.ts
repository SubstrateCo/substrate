import { createPresenceScriptRunner } from "./script-runner";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = "read" | "flush" | "outage" | "loadFailure";

function open() {
  let loaded = false;
  let loads = 0;
  let attempts = 0;
  let failure: Action | undefined;
  const unavailable = new Error("Connection closed");
  const run = createPresenceScriptRunner(async (command, args) => {
    if (command === "SCRIPT") {
      loads++;
      if (failure === "loadFailure") throw unavailable;
      loaded = true;
      return "a".repeat(40);
    }
    attempts++;
    if (failure === "outage") throw unavailable;
    if (!loaded) throw new Error("NOSCRIPT");
    return args[1]!;
  });
  let cached = false;
  return {
    get cached() {
      return cached;
    },
    async step(action: Action) {
      loads = attempts = 0;
      failure = action;
      if (action === "flush" || action === "loadFailure") loaded = false;
      const reload = cached && !loaded;
      const expectedLoads = loaded ? 0 : 1;
      const expectedAttempts = Number(reload) + Number(action !== "loadFailure");
      cached = action !== "loadFailure";
      const result = await run(["read"]).catch((error: unknown) => error);
      const expected = action === "outage" || action === "loadFailure" ? unavailable : "read";
      return result === expected && loads === expectedLoads && attempts === expectedAttempts;
    },
  };
}

const runner = host({
  open,
  close() {},
  observe: (state: ReturnType<typeof open>) => state.cached,
  act: (state: ReturnType<typeof open>, action: Action) => state.step(action),
});

export default test<Action, undefined, { runner: typeof runner }>({
  id: "presence-script-recovery",
  hosts: { runner },
  maxSteps: 12,
  choices: () => [
    choice<Action>("read"),
    choice<Action>("flush"),
    choice<Action>("outage"),
    choice<Action>("loadFailure"),
  ],
  act(w, action) {
    w.hosts.runner.send(action);
  },
  reply(_w, _sent, result) {
    assert(result === true, "Only a missing script may replay a command, with one shared load");
  },
});
