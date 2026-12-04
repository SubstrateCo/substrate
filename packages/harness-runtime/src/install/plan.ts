import type {
  HarnessInstallAction,
  HarnessKind,
  HarnessMissingCode,
} from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import {
  resolveInstall,
  resolveUpdate,
  type InstallEnvironment,
  type ResolvedCommand,
} from "./catalog.ts";

/** A vendor install fixes these. A broken or too old CLI needs its own update instead. */
const installable = new Set<HarnessMissingCode>(["not-installed", "launcher-script"]);

/** The command an install or update of the harness runs now, or undefined when none applies. */
export async function plannedCommand(
  harness: HarnessKind,
  action: HarnessInstallAction,
  detection: AgentDetection,
  environment: InstallEnvironment,
): Promise<ResolvedCommand | undefined> {
  if (action === "update")
    return detection.cli ? resolveUpdate(harness, detection.cli.command) : undefined;
  if (detection.launch || !installable.has(detection.code)) return undefined;
  return resolveInstall(harness, environment);
}
