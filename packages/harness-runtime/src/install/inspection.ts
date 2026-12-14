import type { HarnessInspection, HarnessKind } from "@substrate/contracts/harness-runtime";

import { compareVersions, type AgentDetection } from "../acp/detect/detect.ts";
import type { Lifecycle } from "../native.ts";
import { installCatalog, resolveUpdate } from "./catalog.ts";
import { Effect } from "effect";

export interface InspectionSources {
  detect(harness: HarnessKind): Effect.Effect<AgentDetection>;
  latest(harness: HarnessKind): Lifecycle<string | undefined>;
  isBusy(harness: HarnessKind): boolean;
}

/**
 * What the device has of the harness, and what Substrate can do about it: offer the CLI's own
 * update when it is older than its latest release or than Substrate needs. A missing CLI is
 * installed by the owner, from the vendor's guide.
 */
export const inspectHarness = Effect.fnUntraced(function* (
  harness: HarnessKind,
  sources: InspectionSources,
) {
  const detection = yield* sources.detect(harness);
  const result: HarnessInspection = {
    harness,
    available: Boolean(detection.launch),
    docsUrl: installCatalog[harness].docsUrl,
  };
  if (detection.cli) result.version = detection.cli.version;
  if (!detection.launch) result.missing = { code: detection.code, message: detection.reason };
  const required = !detection.launch && detection.code === "below-minimum";
  if (!detection.cli || (!detection.launch && !required)) return result;
  const latest = yield* sources.latest(harness);
  const newer = latest !== undefined && compareVersions(latest, detection.cli.version) > 0;
  if (!required && !newer) return result;
  const update: NonNullable<HarnessInspection["update"]> = {
    command: resolveUpdate(harness, detection.cli.command).display,
    required,
    busy: sources.isBusy(harness),
  };
  if (latest !== undefined) update.latest = latest;
  result.update = update;
  return result;
});
