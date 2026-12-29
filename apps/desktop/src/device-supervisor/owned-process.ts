import type { LocalRuntime, OwnedDevice } from "./supervisor.ts";
import { Data, Effect, Schedule } from "effect";
import type { ChildProcess } from "node:child_process";

class DeviceStartupError extends Data.TaggedError("DeviceStartupError")<{ cause: unknown }> {}

export function superviseDeviceChild(
  child: Pick<ChildProcess, "kill" | "unref"> & {
    once(event: "exit" | "error", listener: () => void): void;
  },
  options: {
    discover(): Promise<LocalRuntime | null>;
    bootstrapToken: string;
    recordDetach?(runtime: LocalRuntime): Promise<void>;
    closePreview(): Promise<void>;
    request?: (url: string, init: RequestInit) => Promise<Pick<Response, "ok">>;
  },
): OwnedDevice {
  const startup = new AbortController();
  let alive = true;
  let running: LocalRuntime | undefined;
  let previewClosed: Promise<void> | undefined;
  const closePreview = () => (previewClosed ??= options.closePreview());
  const exited = new Promise<void>((resolve) => {
    const ended = () => {
      alive = false;
      startup.abort();
      void closePreview();
      resolve();
    };
    child.once("exit", ended);
    child.once("error", ended);
  });
  let stopping: Promise<void> | undefined;
  const stop = (deadlineMs = 4000) =>
    (stopping ??= (async () => {
      startup.abort();
      await closePreview();
      if (!alive) return;
      const deadline = setTimeout(() => child.kill("SIGKILL"), deadlineMs);
      try {
        if (running) {
          const response = await (options.request ?? fetch)(
            `${running.endpoint}/v1/local/shutdown`,
            {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(3000),
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token: options.bootstrapToken }),
            },
          ).catch(() => null);
          if (!response?.ok) child.kill();
        } else child.kill();
        await exited;
      } finally {
        clearTimeout(deadline);
      }
    })());
  const runtime = Effect.runPromise(
    Effect.tryPromise({
      try: async () => {
        if (!alive) throw new Error("Local device stopped during startup.");
        const runtime = await options.discover();
        if (!runtime) throw new Error("Local device is still starting.");
        if (runtime.bootstrapToken !== options.bootstrapToken)
          throw new Error("Local device discovery did not identify the spawned process.");
        return runtime;
      },
      catch: (cause) => new DeviceStartupError({ cause }),
    }).pipe(Effect.retry(Schedule.spaced("200 millis")), Effect.timeout("20 seconds")),
    { signal: startup.signal },
  )
    .then((runtime) => {
      running = runtime;
      return runtime;
    })
    .catch(async (error) => {
      await stop();
      throw error;
    });
  // A child may be stopped before the caller receives its ownership handle.
  void runtime.catch(() => {});
  return {
    runtime,
    stop,
    detach: async () => {
      try {
        const ready = await runtime;
        const response = await (options.request ?? fetch)(`${ready.endpoint}/v1/local/detach`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: options.bootstrapToken }),
        });
        if (!response.ok) throw new Error("Local device could not detach safely.");
        await options.recordDetach?.(ready);
        await closePreview();
        child.unref();
      } catch (error) {
        // An older or unreachable daemon must not retain a dead callback capability.
        await stop(1000);
        throw error;
      }
    },
    alive: () => alive,
  };
}
