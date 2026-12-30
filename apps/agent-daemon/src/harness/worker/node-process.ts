import { fork, type ForkOptions, type Serializable } from "node:child_process";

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
    return Object.assign(child, { postMessage: (message: Serializable) => child.send(message) });
  },
};
