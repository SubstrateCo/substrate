import { runExperiment } from "./controller.ts";
import { ExperimentStore } from "./store.ts";
import { fakeGrade } from "./test-support.ts";

// A real process exit tests the durable boundary without running an evaluation or Docker.
if (import.meta.main) {
  const store = new ExperimentStore(process.argv[2]!);
  await runExperiment({
    store,
    label: "restart",
    fingerprint: "source",
    outputRoot: process.argv[3]!,
    cleanupInterruptedTrial: async () => {},
    worker: async ({ scenario }) => {
      if (scenario === "crash") process.exit(17);
      return fakeGrade(scenario, false);
    },
  });
}
