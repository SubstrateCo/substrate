import { processUsage, type ProcessUsage } from "@substrate/contracts/agent-daemon";

import { fork, type ChildProcess, type ForkOptions, type Serializable } from "node:child_process";

let sequence = 0;

// Bypass harness requests: sampling must neither refresh the idle timer nor stop a slow worker.
function sample(child: ChildProcess) {
  const sampleId = ++sequence;
  return new Promise<ProcessUsage | undefined>((resolve) => {
    const timer = setTimeout(finish, 400);
    function finish(metrics?: ProcessUsage) {
      clearTimeout(timer);
      child.off("message", reply);
      child.off("exit", onExit);
      resolve(metrics);
    }
    function onExit() {
      finish();
    }
    function reply(message: { sampleId?: number; metrics?: unknown }) {
      if (message.sampleId !== sampleId) return;
      const metrics = processUsage.safeParse(message.metrics).data;
      finish(metrics?.pid === child.pid ? metrics : undefined);
    }
    child.on("message", reply);
    child.once("exit", onExit);
    try {
      child.send({ sampleId }, (error) => {
        if (error) finish();
      });
    } catch {
      finish();
    }
  });
}

export const nodeProcess = {
  fork(entry: string, args: string[], options: ForkOptions) {
    const child = fork(entry, args, {
      ...options,
      execArgv: [],
      serialization: "advanced",
      env: { ...options.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    child.on("error", () => {
      if (child.pid) child.kill();
      else child.emit("exit", 1);
    });
    return Object.assign(child, {
      postMessage: (message: Serializable) => child.send(message),
      sample: () => sample(child),
    });
  },
};
