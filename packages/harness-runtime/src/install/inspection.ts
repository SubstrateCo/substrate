import type { HarnessInspection } from "@substrate/contracts/harness-runtime";

import { compareVersions, type AgentDetection } from "../acp/detect/detect.ts";
import { installCatalog, resolveUpdate } from "./catalog.ts";

type CliInspection = Omit<HarnessInspection, "update"> & {
  update?: Omit<NonNullable<HarnessInspection["update"]>, "busy">;
};

/**
 * What the device has of the harness, and what Substrate can do about it: offer the CLI's own
 * update when it is older than its latest release or than Substrate needs. A missing CLI is
 * installed by the owner, from the vendor's guide.
 */
export function inspectHarness(detection: AgentDetection, latest?: string) {
  const { harness } = detection;
  const result: CliInspection = {
    harness,
    available: Boolean(detection.launch),
    docsUrl: installCatalog[harness].docsUrl,
  };
  if (detection.cli) result.version = detection.cli.version;
  if (!detection.launch) result.missing = { code: detection.code, message: detection.reason };
  const required = !detection.launch && detection.code === "below-minimum";
  if (!detection.cli || (!detection.launch && !required)) return result;
  const newer = latest !== undefined && compareVersions(latest, detection.cli.version) > 0;
  if (!required && !newer) return result;
  result.update = {
    command: resolveUpdate(harness, detection.cli.command).display,
    required,
  };
  if (latest !== undefined) result.update.latest = latest;
  return result;
}
