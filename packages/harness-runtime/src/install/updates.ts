import { harnessKinds, type HarnessKind } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { nativeCall, NativeLifecycleError } from "../native.ts";
import { installCatalog, type HarnessInstallSpec } from "./catalog.ts";
import { Cache, Effect, Exit } from "effect";

const { freshMs, retryMs, timeoutMs, responseMaxCharacters } = runtimeLimits.install;

/**
 * Checks each CLI's own release source. Cache lifetimes start at completion: six hours for
 * versions, thirty minutes for failures (unknown).
 */
export const createUpdateChecks = Effect.fn("harness.createUpdateChecks")(function* (
  options: {
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    signal?: AbortSignal;
  } = {},
) {
  const get = options.fetch ?? fetch;

  const check = Effect.fn("harness.checkUpdate")(
    function* (harness: HarnessKind) {
      const spec: HarnessInstallSpec = installCatalog[harness];
      const { url } = spec.latest;
      if (!url) return undefined;
      const signals = [AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])];
      const response = yield* nativeCall((signal) =>
        get(url, {
          signal: AbortSignal.any([...signals, signal]),
          redirect: "follow",
        }),
      );
      if (!response.ok) return undefined;
      const text = yield* nativeCall(() => response.text());
      return yield* Effect.try({
        try: () => spec.latest.parse(text.slice(0, responseMaxCharacters)),
        catch: (cause) => new NativeLifecycleError({ cause }),
      });
    },
    Effect.catch(() => Effect.succeed(undefined)),
  );

  const cache = yield* Cache.makeWith(check, {
    capacity: harnessKinds.length,
    timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value ? freshMs : retryMs),
  });
  return { latest: (harness: HarnessKind) => Cache.get(cache, harness) };
});

export type UpdateChecks = Effect.Success<ReturnType<typeof createUpdateChecks>>;
