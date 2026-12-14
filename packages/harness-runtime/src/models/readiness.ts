import {
  harnessKinds,
  type HarnessInspection,
  type HarnessKind,
  type HarnessModelCatalog,
} from "@substrate/contracts/harness-runtime";

import type { AcpLaunch } from "../acp/api.ts";
import type { AgentDetection } from "../acp/detect/detect.ts";
import { inspectHarness } from "../install/inspection.ts";
import type { Lifecycle } from "../native.ts";
import { Effect, Exit, Fiber, Scope } from "effect";

const detectionFreshMs = 60_000;
const modelsFreshMs = 5 * 60_000;

interface Detection {
  checkedAt: number;
  task: Fiber.Fiber<AgentDetection>;
  inspection?: HarnessInspection;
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
    harness: HarnessKind,
    directory: string,
    signal: AbortSignal,
    launch: AcpLaunch,
  ): Lifecycle<HarnessModelCatalog>;
  latest(harness: HarnessKind): Lifecycle<string | undefined>;
  isBusy(harness: HarnessKind): boolean;
  isUpdating(harness: HarnessKind): boolean;
  onChange(harness: HarnessKind): void;
}) {
  const detections = new Map<HarnessKind, Detection>();
  const catalogs = new Map<string, Catalog>();
  const scope = Scope.makeUnsafe();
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
      task: yield* Effect.forkIn(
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
          const sources = {
            detect: () => Effect.succeed(result),
            latest: () => Effect.succeed(undefined),
            isBusy: (kind: HarnessKind) => options.isBusy(kind),
          };
          const base = yield* inspectHarness(harness, sources).pipe(Effect.orDie);
          if (disposed || detections.get(harness) !== entry) return result;
          entry.checkedAt = options.now();
          entry.inspection = { ...base, checkedAt: entry.checkedAt };
          changed(harness);
          yield* inspectHarness(harness, {
            ...sources,
            latest: (kind) => options.latest(kind),
          }).pipe(
            Effect.map((enriched) => {
              if (disposed || detections.get(harness) !== entry) return;
              entry.inspection = { ...enriched, checkedAt: entry.checkedAt };
              if (base.update?.latest !== enriched.update?.latest) changed(harness);
            }),
            Effect.ignore,
            Effect.forkIn(scope, { startImmediately: true }),
          );
          return result;
        }),
        scope,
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

  function invalidate(harness: HarnessKind) {
    detections.get(harness)?.task.interruptUnsafe();
    detections.delete(harness);
    invalidateModels(harness);
    changed(harness);
  }

  return {
    invalidate,
    invalidateModels,
    stopProbes: Effect.fnUntraced(function* (harness: HarnessKind) {
      const pending: Fiber.Fiber<unknown>[] = [];
      for (const entry of catalogs.values())
        if (entry.harness === harness) pending.push(entry.task);
      const native = detections.get(harness);
      if (native) pending.push(native.task);
      invalidate(harness);
      yield* Effect.forEach(pending, Fiber.await, { discard: true });
    }),
    inspect: Effect.fnUntraced(function* (refresh = false): Effect.fn.Return<HarnessInspection[]> {
      if (disposed) return [];
      if (refresh)
        for (const harness of harnessKinds) {
          detections.get(harness)?.task.interruptUnsafe();
          detections.delete(harness);
          invalidateModels(harness);
        }
      for (const harness of harnessKinds)
        if (!options.isUpdating(harness)) yield* detection(harness);
      return harnessKinds.flatMap((harness) => {
        const entry = detections.get(harness)?.inspection;
        if (!entry) return [];
        const snapshot = { ...entry };
        if (entry.update) snapshot.update = { ...entry.update, busy: options.isBusy(harness) };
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
      const key = JSON.stringify([harness, directory]);
      const previous = catalogs.get(key);
      if (previous) return yield* result(previous);
      const entry: Catalog = {
        harness,
        expires: Infinity,
        controller: new AbortController(),
        task: yield* Effect.forkIn(
          Effect.gen(function* () {
            if (catalogs.get(key) !== entry) return unavailable;
            const detected = yield* Fiber.await(yield* detection(harness));
            const launch = Exit.isSuccess(detected) ? detected.value.launch : undefined;
            if (!launch || entry.controller.signal.aborted) {
              entry.expires = options.now();
              return unavailable;
            }
            const catalog = yield* options
              .discover(harness, directory, entry.controller.signal, launch)
              .pipe(Effect.catch(() => Effect.succeed(unavailable)));
            if (disposed || catalogs.get(key) !== entry) return unavailable;
            entry.expires = options.now() + (catalog.status === "unavailable" ? 0 : modelsFreshMs);
            return { ...catalog, checkedAt: options.now() };
          }),
          scope,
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
