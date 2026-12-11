import type { NativeProcess } from "../process/process.ts";
import { runUpdateCommand } from "./command.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

test("cancelling an update tolerates late spawn and stdin errors during process cleanup", async () => {
  const child: Pick<NativeProcess, "stdin" | "stdout" | "stderr"> & EventEmitter = Object.assign(
    new EventEmitter(),
    {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    },
  );
  const listening = Promise.withResolvers<void>();
  const stopping = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  child.stdin.once("finish", listening.resolve);
  const fiber = Effect.runFork(
    Effect.scoped(
      runUpdateCommand({
        command: { command: "fake", args: [], display: "fake update" },
        cwd: ".",
        path: "",
        append: () => {},
        launch: () => {
          // SAFETY: this fake supplies the streams and process events used by runUpdateCommand.
          return child as NativeProcess;
        },
        stop: () =>
          Effect.promise(async () => {
            stopping.resolve();
            await release.promise;
          }),
      }),
    ),
  );
  await listening.promise;
  const interrupted = Effect.runPromise(Fiber.interrupt(fiber));
  try {
    await stopping.promise;
    expect(() => child.emit("error", new Error("late spawn failure"))).not.toThrow();
    expect(() =>
      child.stdin.emit("error", Object.assign(new Error("closed stdin"), { code: "EPIPE" })),
    ).not.toThrow();
  } finally {
    release.resolve();
    await interrupted;
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
});
