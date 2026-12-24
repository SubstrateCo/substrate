import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { nativeCall, NativeLifecycleError } from "../native.ts";
import { installCatalog, type HarnessInstallSpec } from "./catalog.ts";
import { Effect } from "effect";

const { freshMs, retryMs, timeoutMs, responseMaxCharacters } = runtimeLimits.install;

interface Entry {
  checkedAt: number;
  version?: string;
}

/**
 * Checks each CLI's own release source. Cache lifetimes start at completion: six hours for
 * versions, thirty minutes for failures (unknown).
 */
export function createUpdateChecks(
  options: {
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    now?: () => number;
    signal?: AbortSignal;
  } = {},
) {
  const get = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const entries = new Map<HarnessKind, Entry>();
  const pending = new Map<HarnessKind, Effect.Effect<string | undefined>>();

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

  return {
    latest: Effect.fnUntraced(function* (harness: HarnessKind) {
      const entry = entries.get(harness);
      if (entry && now() - entry.checkedAt < (entry.version ? freshMs : retryMs))
        return entry.version;
      const running = pending.get(harness);
      if (running) return yield* running;
      const started = yield* Effect.cached(
        check(harness).pipe(
          Effect.map((version) => {
            entries.set(harness, { checkedAt: now(), version });
            return version;
          }),
          Effect.ensuring(Effect.sync(() => pending.delete(harness))),
        ),
      );
      pending.set(harness, started);
      return yield* started;
    }),
  };
}

export type UpdateChecks = ReturnType<typeof createUpdateChecks>;
