import {
  harnessKinds,
  type HarnessInspection,
  type HarnessKind,
  type HarnessModelCatalog,
} from "@substrate/contracts/harness-runtime";

import type { AcpLaunch } from "../acp/api.ts";
import type { AgentDetection } from "../acp/detect/detect.ts";
import { installCatalog } from "../install/catalog.ts";
import { inspectHarness } from "../install/inspection.ts";
import type { Lifecycle } from "../native.ts";
import { Effect, Exit, Fiber, FiberSet, Record, Scope } from "effect";

const detectionFreshMs = 60_000;
const modelsFreshMs = 5 * 60_000;

interface Detection {
  checkedAt: number;
  task: Fiber.Fiber<AgentDetection>;
  inspection?: ReturnType<typeof inspectHarness>;
}

interface Catalog {
  harness: HarnessKind;
  expires: number;
  controller: AbortController;
  task: Fiber.Fiber<HarnessModelCatalog>;
}

/** Account-local snapshots. No polling: native work starts on demand or an explicit warm-up. */
export function createHarnessReadiness(options: {
  now(): number;
  detect(harness: HarnessKind): Lifecycle<AgentDetection>;
  discover(
    launch: AcpLaunch,
    directory: string,
    signal: AbortSignal,
  ): Lifecycle<HarnessModelCatalog>;
  latest(harness: HarnessKind): Lifecycle<string | undefined>;
  isBusy(harness: HarnessKind): boolean;
  isUpdating(harness: HarnessKind): boolean;
  onChange(harness: HarnessKind): void;
}) {
  const detections = new Map<HarnessKind, Detection>();
  const catalogs = new Map<string, Catalog>();
  const scope = Scope.makeUnsafe();
  // Invalidated probes still own the CLI until their native cleanup finishes.
  const probes = Effect.all(Record.map(installCatalog, () => FiberSet.make<unknown, never>())).pipe(
    Scope.provide(scope),
    Effect.runSync,
  );
  let disposed = false;

  function changed(harness: HarnessKind) {
    if (!disposed) options.onChange(harness);
  }

  const detection = Effect.fnUntraced(function* (harness: HarnessKind) {
    const previous = detections.get(harness);
    if (previous && options.now() - previous.checkedAt < detectionFreshMs) return previous.task;
    previous?.task.interruptUnsafe();
    const entry: Detection = {
      checkedAt: options.now(),
      task: yield* FiberSet.run(
        probes[harness],
        Effect.gen(function* () {
          const result = yield* options.detect(harness).pipe(
            Effect.catch(() =>
              Effect.succeed<AgentDetection>({
                harness,
                code: "broken",
                reason: "Detection failed.",
              }),
            ),
          );
          if (disposed || detections.get(harness) !== entry) return result;
          const base = inspectHarness(result);
          entry.checkedAt = options.now();
          entry.inspection = { ...base, checkedAt: entry.checkedAt };
          changed(harness);
          if (!base.available && !base.update) return result;
          yield* options.latest(harness).pipe(
            Effect.map((latest) => {
              if (latest === undefined || disposed || detections.get(harness) !== entry) return;
              const enriched = inspectHarness(result, latest);
              if (!enriched.update) return;
              entry.inspection = { ...enriched, checkedAt: entry.checkedAt };
              changed(harness);
            }),
            Effect.ignore,
            Effect.forkIn(scope, { startImmediately: true }),
          );
          return result;
        }),
        { startImmediately: false },
      ),
    };
    detections.set(harness, entry);
    return entry.task;
  });

  function invalidateModels(harness: HarnessKind) {
    for (const [key, entry] of catalogs) {
      if (entry.harness !== harness) continue;
      entry.controller.abort();
      catalogs.delete(key);
    }
  }

  function clearCache(harness: HarnessKind) {
    detections.get(harness)?.task.interruptUnsafe();
    detections.delete(harness);
    invalidateModels(harness);
  }

  function invalidate(harness: HarnessKind) {
    clearCache(harness);
    changed(harness);
  }

  return {
    invalidate,
    invalidateModels,
    stopProbes: Effect.fnUntraced(function* (harness: HarnessKind) {
      invalidate(harness);
      yield* FiberSet.awaitEmpty(probes[harness]);
    }),
    inspect: Effect.fnUntraced(function* (refresh = false): Effect.fn.Return<HarnessInspection[]> {
      if (disposed) return [];
      if (refresh) for (const harness of harnessKinds) clearCache(harness);
      for (const harness of harnessKinds)
        if (!options.isUpdating(harness)) yield* detection(harness);
      return harnessKinds.flatMap((harness) => {
        const entry = detections.get(harness)?.inspection;
        if (!entry) return [];
        const { update, ...snapshot } = entry;
        if (update) return [{ ...snapshot, update: { ...update, busy: options.isBusy(harness) } }];
        return [snapshot];
      });
    }),
    models: Effect.fnUntraced(function* (harness: HarnessKind, directory: string) {
      const unavailable: HarnessModelCatalog = { harness, status: "unavailable", models: [] };
      if (disposed || options.isUpdating(harness)) return unavailable;
      const result = (entry: Catalog) =>
        Fiber.await(entry.task).pipe(
          Effect.map((exit) => (Exit.isSuccess(exit) ? exit.value : unavailable)),
        );
      for (const [key, entry] of catalogs) {
        if (entry.expires > options.now()) continue;
        entry.controller.abort();
        catalogs.delete(key);
      }
      const key = `${harness}:${directory}`;
      const previous = catalogs.get(key);
      if (previous) return yield* result(previous);
      const entry: Catalog = {
        harness,
        expires: Infinity,
        controller: new AbortController(),
        task: yield* FiberSet.run(
          probes[harness],
          Effect.gen(function* () {
            if (catalogs.get(key) !== entry) return unavailable;
            const detected = yield* Fiber.await(yield* detection(harness));
            const launch = Exit.isSuccess(detected) ? detected.value.launch : undefined;
            if (!launch || entry.controller.signal.aborted) {
              entry.expires = options.now();
              return unavailable;
            }
            const catalog = yield* options
              .discover(launch, directory, entry.controller.signal)
              .pipe(Effect.catch(() => Effect.succeed(unavailable)));
            if (disposed || catalogs.get(key) !== entry) return unavailable;
            entry.expires = options.now() + (catalog.status === "unavailable" ? 0 : modelsFreshMs);
            return { ...catalog, checkedAt: options.now() };
          }),
          { startImmediately: false },
        ),
      };
      catalogs.set(key, entry);
      return yield* result(entry);
    }),
    dispose: Effect.fnUntraced(function* () {
      disposed = true;
      for (const entry of catalogs.values()) entry.controller.abort();
      catalogs.clear();
      detections.clear();
      yield* Scope.close(scope, Exit.void);
    }),
  };
}
