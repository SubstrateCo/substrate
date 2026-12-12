import {
  harnessKinds,
  type HarnessInspection,
  type HarnessKind,
  type HarnessModelCatalog,
} from "@substrate/contracts/harness-runtime";

import type { AcpLaunch } from "../acp/api.ts";
import type { AgentDetection } from "../acp/detect/detect.ts";
import { inspectHarness } from "../install/inspection.ts";
import { closeFailures, nativeCall } from "../native.ts";
import { Effect, Exit, Scope } from "effect";

const detectionFreshMs = 60_000;
const modelsFreshMs = 5 * 60_000;

interface Detection {
  controller: AbortController;
  checkedAt: number;
  promise: Promise<AgentDetection>;
  inspection?: HarnessInspection;
}

interface Catalog {
  harness: HarnessKind;
  expires: number;
  controller: AbortController;
  promise: Promise<HarnessModelCatalog>;
}

/** Account-local snapshots. No polling: native work starts on demand or an explicit warm-up. */
export function createHarnessReadiness(options: {
  now(): number;
  detect(harness: HarnessKind, signal: AbortSignal): Promise<AgentDetection>;
  discover(
    harness: HarnessKind,
    directory: string,
    signal: AbortSignal,
    launch: AcpLaunch,
  ): Promise<HarnessModelCatalog>;
  latest(harness: HarnessKind): Promise<string | undefined>;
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

  function detection(harness: HarnessKind): Promise<AgentDetection> {
    const previous = detections.get(harness);
    if (previous && options.now() - previous.checkedAt < detectionFreshMs) return previous.promise;
    previous?.controller.abort();
    const entry: Detection = {
      controller: new AbortController(),
      checkedAt: options.now(),
      promise: Effect.runPromise(
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          const result = yield* nativeCall(() =>
            options.detect(harness, entry.controller.signal),
          ).pipe(
            Effect.catch(() =>
              Effect.succeed<AgentDetection>({
                harness,
                code: "broken",
                reason: "Detection failed.",
              }),
            ),
          );
          const sources = {
            detect: async () => result,
            latest: async () => undefined,
            isBusy: (kind: HarnessKind) => options.isBusy(kind),
          };
          const base = yield* Effect.promise(() => inspectHarness(harness, sources));
          if (disposed || detections.get(harness) !== entry) return result;
          entry.checkedAt = options.now();
          entry.inspection = { ...base, checkedAt: entry.checkedAt };
          changed(harness);
          yield* nativeCall(() =>
            inspectHarness(harness, { ...sources, latest: (kind) => options.latest(kind) }),
          ).pipe(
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
      ),
    };
    detections.set(harness, entry);
    return entry.promise;
  }

  function invalidateModels(harness: HarnessKind) {
    for (const [key, entry] of catalogs) {
      if (entry.harness !== harness) continue;
      entry.controller.abort();
      catalogs.delete(key);
    }
  }

  function invalidate(harness: HarnessKind) {
    detections.get(harness)?.controller.abort();
    detections.delete(harness);
    invalidateModels(harness);
    changed(harness);
  }

  return {
    invalidate,
    invalidateModels,
    async stopProbes(harness: HarnessKind) {
      const pending: Promise<unknown>[] = [];
      for (const entry of catalogs.values())
        if (entry.harness === harness) pending.push(entry.promise);
      const native = detections.get(harness);
      if (native) pending.push(native.promise);
      invalidate(harness);
      await Effect.runPromise(closeFailures(pending.map((promise) => () => promise)));
    },
    inspect(refresh = false): HarnessInspection[] {
      if (disposed) return [];
      if (refresh)
        for (const harness of harnessKinds) {
          detections.get(harness)?.controller.abort();
          detections.delete(harness);
          invalidateModels(harness);
        }
      for (const harness of harnessKinds) if (!options.isUpdating(harness)) void detection(harness);
      return harnessKinds.flatMap((harness) => {
        const entry = detections.get(harness)?.inspection;
        if (!entry) return [];
        const snapshot = { ...entry };
        if (entry.update) snapshot.update = { ...entry.update, busy: options.isBusy(harness) };
        return [snapshot];
      });
    },
    models(harness: HarnessKind, directory: string): Promise<HarnessModelCatalog> {
      const unavailable: HarnessModelCatalog = { harness, status: "unavailable", models: [] };
      if (disposed || options.isUpdating(harness)) return Promise.resolve(unavailable);
      for (const [key, entry] of catalogs) {
        if (entry.expires > options.now()) continue;
        entry.controller.abort();
        catalogs.delete(key);
      }
      const key = JSON.stringify([harness, directory]);
      const previous = catalogs.get(key);
      if (previous) return previous.promise;
      const entry: Catalog = {
        harness,
        expires: Infinity,
        controller: new AbortController(),
        promise: Effect.runPromise(
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (catalogs.get(key) !== entry) return unavailable;
            const { launch } = yield* Effect.promise(() => detection(harness));
            if (!launch || entry.controller.signal.aborted) {
              entry.expires = options.now();
              return unavailable;
            }
            const catalog = yield* nativeCall(() =>
              options.discover(harness, directory, entry.controller.signal, launch),
            ).pipe(Effect.catch(() => Effect.succeed(unavailable)));
            if (disposed || catalogs.get(key) !== entry) return unavailable;
            entry.expires = options.now() + (catalog.status === "unavailable" ? 0 : modelsFreshMs);
            return { ...catalog, checkedAt: options.now() };
          }),
        ),
      };
      catalogs.set(key, entry);
      return entry.promise;
    },
    dispose() {
      disposed = true;
      for (const entry of catalogs.values()) entry.controller.abort();
      for (const entry of detections.values()) entry.controller.abort();
      catalogs.clear();
      detections.clear();
      return Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}
