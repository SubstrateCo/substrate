/** One FIFO per pane. A started read must settle before the socket releases its lease. */
export function createReadQueue(isOpen: () => boolean) {
  let tail = Promise.resolve();
  return <A>(operation: "read" | "hold" | "release", run: () => Promise<A> | void) => {
    const done = tail.then(async () => {
      if (operation !== "release" && !isOpen()) {
        if (operation === "read") throw new Error("Workspace closed");
        return;
      }
      await run();
    });
    // Report failures to the caller, but always let the next operation run.
    tail = done.catch(() => {});
    return done;
  };
}
