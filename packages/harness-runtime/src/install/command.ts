import { stripAnsi } from "../acp/auth/terminal-login.ts";
import { HarnessError } from "../errors.ts";
import { launch, stopProcess } from "../process/process.ts";
import type { ResolvedCommand } from "./catalog.ts";
import { Effect } from "effect";

export const runUpdateCommand = Effect.fn("harness.runUpdateCommand")(function* (options: {
  command: ResolvedCommand;
  cwd: string;
  path: string;
  append(text: string): void;
  launch: typeof launch;
  stop: typeof stopProcess;
}) {
  const { command } = options;
  const child = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const process = options.launch(command.command, command.args, options.cwd, {
          PATH: options.path,
          ...command.env,
        });
        // Cancellation can remove the callback listeners before spawn reports an error.
        process.once("error", () => {});
        // A closed stdin may report EPIPE while the scoped process is stopping.
        process.stdin.on("error", () => {});
        return process;
      },
      catch: (cause) =>
        new HarnessError("process-spawn", "Cannot start the update command.", { cause }),
    }),
    (process) => Effect.promise(() => options.stop(process)),
  );
  return yield* Effect.callback<number | null, HarnessError>((resume) => {
    const decoders = [new TextDecoder(), new TextDecoder()];
    const forward = (index: number) => (chunk: Buffer) => {
      const text = stripAnsi(decoders[index]!.decode(chunk, { stream: true }));
      if (text) options.append(text);
    };
    const stdout = forward(0);
    const stderr = forward(1);
    const error = (cause: Error) =>
      resume(
        Effect.fail(
          new HarnessError("process-spawn", "Cannot start the update command.", { cause }),
        ),
      );
    const close = (code: number | null) => {
      for (const decoder of decoders) {
        const text = stripAnsi(decoder.decode());
        if (text) options.append(text);
      }
      resume(Effect.succeed(code));
    };
    child.stdout.on("data", stdout);
    child.stderr.on("data", stderr);
    child.once("error", error);
    child.once("close", close);
    child.stdin.end();
    return Effect.sync(() => {
      child.stdout.off("data", stdout);
      child.stderr.off("data", stderr);
      child.off("error", error);
      child.off("close", close);
    });
  });
});
