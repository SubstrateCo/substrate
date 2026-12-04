import type { HarnessInspection, HarnessKind } from "@substrate/contracts/harness-runtime";

import { compareVersions, type AgentDetection } from "../acp/detect/detect.ts";
import { installCatalog, type InstallEnvironment } from "./catalog.ts";
import { plannedCommand } from "./plan.ts";

export interface InspectionSources {
  detect(harness: HarnessKind): Promise<AgentDetection>;
  latest(harness: HarnessKind): Promise<string | undefined>;
  isBusy(harness: HarnessKind): boolean;
  environment(): Promise<InstallEnvironment>;
}

/**
 * What the device has of the harness, and what Substrate can do about it: install a missing
 * CLI, or offer an update when the CLI is older than its latest release or than Substrate needs.
 */
export async function inspectHarness(
  harness: HarnessKind,
  sources: InspectionSources,
): Promise<HarnessInspection> {
  const [detection, environment] = await Promise.all([
    sources.detect(harness),
    sources.environment(),
  ]);
  const result: HarnessInspection = {
    harness,
    available: Boolean(detection.launch),
    docsUrl: installCatalog[harness].docsUrl,
  };
  if (detection.cli) result.version = detection.cli.version;
  if (!detection.launch) {
    result.missing = { code: detection.code, message: detection.reason };
    const install = await plannedCommand(harness, "install", detection, environment);
    if (install) result.install = { command: install.display };
  }
  const required = !detection.launch && detection.code === "below-minimum";
  if (!detection.cli || (!detection.launch && !required)) return result;
  const latest = await sources.latest(harness);
  const newer = latest !== undefined && compareVersions(latest, detection.cli.version) > 0;
  if (!required && !newer) return result;
  const command = await plannedCommand(harness, "update", detection, environment);
  if (!command) return result;
  const update: NonNullable<HarnessInspection["update"]> = {
    command: command.display,
    required,
    busy: sources.isBusy(harness),
  };
  if (latest !== undefined) update.latest = latest;
  result.update = update;
  return result;
}
